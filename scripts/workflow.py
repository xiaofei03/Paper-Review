"""Serial review runner. All paths in the inventory and PDF records are absolute."""
import hashlib
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile

SCRIPT = Path(__file__).resolve().parent
ROUNDS = [
    (1, "identity", "works"), (1, "read", "works"), (1, "dossier", "works"),
    (1, "understanding", "works"), (1, "decompose", "citations"), (1, "evidence", "citations"), (1, "citation", "citations"),
    (1, "reverse", "citations"), (1, "academic", "citations"), (2, "format", "references"), (2, "match", "citations"),
    (3, "scan", "paragraphs"), (3, "decide", "claims"), (3, "search", "gaps"),
    (3, "verify", "gaps"), (3, "rescan", "paragraphs"),
    (4, "language", "paragraphs"), (4, "meaning", "paragraphs"),
    (4, "terms", "paragraphs"), (4, "structure", "objects"), (4, "visual", "pages"),
    (5, "global", "checks"), (6, "preview", None), (6, "deliver", None)]
LABELS = dict(zip((r[1] for r in ROUNDS), ["原文身份", "全文精读", "独立详解", "文献理解复审", "论断拆解", "证据匹配", "初步判断", "反向复审", "学术验收", "逐条书目", "双向匹配", "逐段扫描", "必要性判断", "针对性检索", "全文核证", "遗漏复查", "基础语言", "学术表达", "全文一致性", "交叉引用", "逐页视觉", "全局核验", "生成预览", "核验交付"]))
CHECKS = ["coverage", "evidence", "conflicts", "ratings", "counts"]
TITLES = ["引用复核", "引文格式", "文献补引", "文稿校审", "期刊评级"]
DECISIONS = ["必须补引", "建议补引", "已有支持", "无需补引", "先调整表述"]


def require(condition, message):
    if not condition:
        raise ValueError(message)


def words(value):
    return isinstance(value, str) and bool(value.strip())


def digest(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def index(rows):
    require(isinstance(rows, list), "清单须为有序数组")
    result = {r["id"]: r for r in rows}
    require(len(result) == len(rows) and all(map(words, result)), "重复或空 ID")
    return result


def inventory(m):
    for key in ["title", "scope", "date", "accuracy"]:
        require(words(m[key]), key)
    require(type(m.get("localOnly", False)) is bool, "localOnly 须为布尔值")
    docs = index(m["documents"])
    require(docs and m["paragraphs"], "缺少文件或段落")
    for doc in docs.values():
        require(Path(doc["path"]).is_absolute() and digest(doc["path"]) == doc["sha256"],
                "稿件已变化或指纹错误：" + doc["id"])
    for key in ["paragraphs", "citations", "references", "objects", "pages"]:
        rows = index(m[key])
        if not rows:
            require(words(m["emptyReasons"][key]), "说明空清单：" + key)
        for r in rows.values():
            require(r["document"] in docs and words(r["location"]), "缺少稿件或位置")
    paragraphs = index(m["paragraphs"])
    for c in m["citations"]:
        require(paragraphs[c["paragraph"]]["document"] == c["document"]
                and words(c["workId"]) and words(c["original"]), "引用索引不完整")
    for r in m["references"]:
        require(words(r["reference"]), "缺少书目原文")


def expected(s, group):
    if group == "works":
        return list(dict.fromkeys(c["workId"] for c in s["inventory"]["citations"]))
    if group == "checks":
        return CHECKS
    if group == "claims":
        return list(index([c for row in s["done"]["scan"]["records"].values()
                           for c in row["claims"]]))
    if group == "gaps":
        return [k for k, r in s["done"]["decide"]["records"].items()
                if r["decision"] in [DECISIONS[0], DECISIONS[1], DECISIONS[4]]]
    return list(index(s["inventory"][group])) if group else []


ROLE_ROUNDS = {"read", "understanding", "decompose", "reverse"}


def execution(record):
    mode = record["mode"]
    require(mode in ["独立上下文", "独立轮次"], "记录实际执行方式")
    require(words(record.get("executor")), "记录实际子任务 ID 或独立轮次名称")
    return mode, record["executor"]


def specific(text):
    return words(text) and text.strip().strip("。.!！") not in {
        "已核查", "已复核", "无问题", "一致", "同意", "正确", "通过", "见正文", "见原文", "结果显著"}


def review_conflict(s, key):
    initial = s["done"]["citation"]["records"][key]["row"]["judgment"]
    review = s["done"]["reverse"]["records"][key]["reverseReview"]
    initial_support = [x["support"] for x in s["done"]["evidence"]["records"][key]["claimMatches"]]
    independent_support = [x["support"] for x in review["assessments"]]
    return initial != review["decision"] or initial_support != independent_support or review["disputed"]


def studies(s):
    results = []
    reviews = s["done"].get("understanding", {}).get("records", {})
    for key, record in s["done"].get("dossier", {}).get("records", {}).items():
        work = record["work"].copy()
        work.pop("dossierReview", None)
        if key in reviews:
            work["dossierReview"] = {**reviews[key]["dossierReview"], "mode": reviews[key]["mode"],
                                     "executor": reviews[key]["executor"]}
        limits = (s["done"].get(stage, {}).get("records", {}).get(key, {}).get("limit")
                  for stage in ("identity", "read", "dossier", "understanding"))
        work["limitations"] = list(dict.fromkeys(note for note in limits if note and note != work.get("reason")))
        results.append(work)
    return results


def validate(s, name, records):
    m = s["inventory"]
    citations = index(m["citations"])
    references = index(m["references"])
    paragraphs = index(m["paragraphs"])
    claims = {c["id"]: c for p in s["done"].get("scan", {}).get("records", {}).values()
              for c in p["claims"]}
    for k, r in records.items():
        require(words(r.get("note")), k + " 缺少核查依据")
        if name in ROLE_ROUNDS:
            mode, executor = execution(r)
            predecessor = {"understanding": ("read", k), "reverse": ("decompose", k)}.get(name)
            if predecessor and mode == "独立上下文":
                prior = s["done"][predecessor[0]]["records"][predecessor[1]]
                require(executor != prior["executor"], "独立复审须使用不同执行上下文")
        if "limit" in r:
            require(words(r["limit"]), "限制须说明对象和原因")
        if name == "identity":
            require(words(r["title"]) and words(r["availability"]), "须核对题名、可用材料")
            if r["availability"] == "完整本地PDF":
                require(words(r.get("pdf")), "完整本地 PDF 必须提供路径")
            if r.get("pdf"):
                require(Path(r["pdf"]).is_absolute() and digest(r["pdf"]) == r["sha256"], "PDF 指纹不匹配")
        if name == "read":
            if k in s.get("rereadRequired", {}):
                revisit = r.get("revisit", {})
                require(specific(revisit.get("finding")) and specific(revisit.get("locator")),
                        "退回的文献须回应复审意见并登记原文重读位置与发现")
            require(words(r["readingStatus"]), "缺阅读状态")
            if not r.get("limit"):
                require(r.get("passages") and all(words(t.get("locator")) and words(t.get("finding"))
                        for t in r["passages"]), "精读缺原文定位与观察")
        if name == "dossier":
            w = r["work"]
            require("dossierReview" not in w, "独立复审结论不能由精读员预填")
            identity = s["done"]["identity"]["records"][k]
            reading = s["done"]["read"]["records"][k]
            require(w["workId"] == k and all(w.get(f) == identity.get(f) for f in
                    ["title","availability","pdf","sha256"]) and w["readingStatus"] == reading["readingStatus"],
                    "精读与文献身份记录不一致")
            if w["status"] == "已充分阅读":
                require(reading.get("passages") and not reading.get("limit"), "充分阅读缺少完整精读记录")
        if name == "understanding":
            w = s["done"]["dossier"]["records"][k]["work"]
            review = r["dossierReview"]
            if w["status"] == "已充分阅读":
                require(review["decision"] in ["通过", "退回精读"], "须按原文逐篇复审")
                require(isinstance(review["checks"], list) and review["checks"] and
                        all(words(t["locator"]) and words(t["finding"]) for t in review["checks"]),
                        "缺少理解复审的原文回查")
            else:
                require(review["decision"] == "受限" and words(r.get("limit")), "精读未完成时说明受限范围")
        if name == "decompose":
            require(isinstance(r["claims"], list) and r["claims"] and all(map(words, r["claims"]))
                    and len(set(r["claims"])) == len(r["claims"]), "缺少独立子论断")
        if name == "evidence":
            subclaims = s["done"]["decompose"]["records"][k]["claims"]
            require([v["claim"] for v in r["claimMatches"]] == subclaims and all(
                    all(words(v[f]) for f in ["support","evidence","locator"]) for v in r["claimMatches"]),
                    "子论断与证据未逐项对账")
        if name == "reverse":

            review = r["reverseReview"]
            require(all(words(review[f]) for f in ["challenge","decision","reason"]), "缺少反方解释、决定或证据")
            require(type(review["disputed"]) is bool and isinstance(review["assessments"], list)
                    and review["assessments"] and all(all(words(a.get(f)) for f in
                    ("claim","support","evidence","locator")) for a in review["assessments"]),
                    "反审员须独立登记分句、支持程度与原文依据")
        if name == "academic":
            final = r["row"]["judgment"]
            if k in s.get("disputes", {}) or review_conflict(s, k) or final != s["done"]["reverse"]["records"][k]["reverseReview"]["decision"]:
                resolution = r.get("resolution", {})
                require(resolution.get("decision") == final and all(specific(resolution.get(f)) for f in
                        ["locator","evidence","reason"]), "存在分歧，须重新核查原文并记录裁决依据")
                final_matches = r.get("claimMatches", [])
                initial_claims = s["done"]["decompose"]["records"][k]["claims"]
                require([item["claim"] for item in final_matches] == initial_claims,
                        "分歧裁决须按初始分句清单逐项登记最终匹配；如需重新拆分应退回 decompose")
                require(resolution["reason"] != resolution["evidence"], "说明原文证据如何解决分歧")
            elif "claimMatches" in r:
                require(r["claimMatches"] == s["done"]["evidence"]["records"][k]["claimMatches"],
                        "实质改判须留存分歧及原文复查记录")
            require(words(r["workCheck"]) and words(r["claimCheck"]), "分别记录研究详解与引用判断的实质回查")
            if not r["gaps"] and any(v["support"] in ["部分支持", "不支持", "与原文矛盾", "暂时无法核实"]
                                     for v in s["done"]["evidence"]["records"][k]["claimMatches"]):
                require(words(r.get("disposition")), "说明删引、收窄、组内分工或缺件处置，为何无需转补引")
            require(isinstance(r["gaps"], list) and all(words(g.get("claim")) and words(g.get("need")) for g in r["gaps"]),
                    "记录待补证的子论断和证据类型")
        if name in ["academic","citation"]:
            c = citations[k]
            row = r["row"]
            require(row["location"] == c["location"] and row["original"] == c["original"]
                    and row.get("audit", {}).get("workId", row.get("workId")) == c["workId"],
                    "引文位置、身份或原句错配：" + k)
        if name == "format":
            ref = references[k]
            require(all(r["row"][f] == ref[f] for f in ["document", "reference"]), "书目错配")
        if name in ["format", "match"]:
            other = citations if name == "format" else references
            links = r["links"]
            require(isinstance(links, list) and len(set(links)) == len(links)
                    and set(links) <= other.keys(), "无效双向链接")
        if name == "scan":
            needs = [(cid,g["claim"]) for cid, a in s["done"]["academic"]["records"].items()
                     if citations[cid]["paragraph"] == k for g in a["gaps"]]
            carried = [(c["sourceCitation"], c["claim"]) for c in r["claims"] if c.get("sourceCitation")]
            require(set(needs) <= set(carried), "引用复核发现的证据缺口未进入逐段扫描")
            for c in index(r["claims"]).values():
                require(words(c["original"]) and words(c["location"]), "候选论断缺原句或定位")
        if name == "decide":
            require(r["decision"] in DECISIONS, "未知补引判断")
        if name == "search":
            require(words(r.get("query")) or words(r.get("limit")), "缺针对性检索式或限制")
            found = index(r.get("candidates", []))
            local_match = any(c.get("origin") == "本地" and c.get("screening") == "本地全文待核证"
                              for c in found.values())
            if not m.get("localOnly") and not local_match and not any(c.get("origin") == "外部" for c in found.values()):
                require(words(r.get("externalSearch")) or words(r.get("limit")),
                        "本地无合适全文时，记录外部检索途径与结果，或实际检索限制")
            for candidate in found.values():
                require(words(candidate.get("title")) and words(candidate.get("source")) and
                        candidate.get("origin") in ["本地", "外部"] and candidate.get("screening") in
                        ["待核全文", "本地全文待核证", "排除"], "登记候选身份、发现来源和待核状态")
                require(not m.get("localOnly") or candidate["origin"] == "本地", "用户限定本地检索")
        if name == "verify":
            decision = s["done"]["decide"]["records"][k]["decision"]
            if decision != DECISIONS[4] or r.get("row"):
                row = r["row"]
                if decision != DECISIONS[4]:
                    require(row["basis"].startswith("P1 " if decision == DECISIONS[0] else "P2 "), "补引优先级冲突")
                claim = claims[k]
                if row["recommendation"] != "暂无合适文献":
                    candidates = index(s["done"]["search"]["records"][k].get("candidates", []))
                    require(row.get("workIds") and all(w in candidates and candidates[w]["screening"] != "排除" for w in row["workIds"]),
                            "正式推荐须关联本缺口发现的候选")
                    for wid in row["workIds"]:
                        if candidates[wid]["origin"] == "外部":
                            require(words(r.get("acquisition", {}).get(wid)), "外部推荐须记录合法全文来源")
                if row["recommendation"] == "暂无合适文献":
                    require(words(r.get("limit")), "缺合适证据时须记录限制")
                require(all(row[f] == claim[f] for f in ["location", "original"]), "推荐与原论断错配")
        if name == "rescan":
            require(r["newClaims"] == [], "发现新论断，请 reopen scan 并补查")
        if name in ["language", "meaning", "terms", "structure", "visual"]:
            require(isinstance(r["issues"], list), "缺校审结果数组")
            for issue in r["issues"]:
                require(issue["paragraph"] in paragraphs, "校审问题缺少段落归属")


def model(s):
    done, m = s["done"], s["inventory"]
    def records(name):
        return list(done.get(name, {}).get("records", {}).values())
    def extra(name, key):
        return done.get(name, {}).get("extra", {}).get(key, [])
    coverage = {}
    for stage, title in enumerate(TITLES, 1):
        notes = []
        for n, name, group in ROUNDS:
            if n != stage or name not in done:
                continue
            rr = done[name]["records"]
            limited = [k + " " + r["limit"] for k, r in rr.items() if r.get("limit")]
            notes.append(f"{LABELS[name]} 已登记 {len(rr)}/{len(expected(s, group))}" +
                         ("，受限：" + "；".join(limited) if limited else ""))
        coverage[title] = "；".join(notes) or "未开始"
    works = studies(s)
    citation_rows = []
    for k, record in done.get("academic", {}).get("records", {}).items():
        reverse = done["reverse"]["records"][k]
        row = dict(record["row"], claimMatches=record.get("claimMatches", done["evidence"]["records"][k]["claimMatches"]),
                   reverseReview={**reverse["reverseReview"], "mode": reverse["mode"], "executor": reverse["executor"]})
        row.pop("resolution", None)
        if "resolution" in record:
            row["resolution"] = record["resolution"]
        citation_rows.append(row)
    candidates = extra("citation", "candidateWorks") + extra("verify", "candidateWorks")
    for w in works + candidates:
        if w.get("pdf"):
            require(Path(w["pdf"]).is_absolute(), "阶段底稿使用绝对 PDF 路径")
        if w["status"] != "已充分阅读":
            coverage[TITLES[0]] += "；" + w["title"] + "：" + w["status"] + "，" + w["reason"]
    issues = [i for name in ["language", "meaning", "terms", "structure", "visual"]
              for r in records(name) for i in r["issues"]]
    order = {p["id"]: n for n, p in enumerate(m["paragraphs"])}
    issues.sort(key=lambda i: order[i["paragraph"]])
    require(len({(i["location"], i["observed"], i["category"], i["basis"]) for i in issues}) == len(issues), "重复校审记录")
    scope = m["scope"] + "。初始化已核对 " + str(len(m["documents"])) + " 份文件。"
    for k, why in m.get("emptyReasons", {}).items():
        if not m[k]:
            scope += f" {k}：{why}。"
    return dict(reviewVersion=3, report=dict(title=m["title"], date=m["date"], scope=scope, coverage=coverage),
                works=works, candidateWorks=candidates, citations=citation_rows,
                references=[r["row"] for r in records("format")],
                suggestions=[r["row"] for r in records("verify") if r.get("row")], issues=issues,
                journals=extra("global" if "global" in done else "citation", "journals"))


def check_comparisons(records, folder):
    # Validate the evidence ledger before exposing it to the initial adjudicator.
    command = "import {checkComparison} from " + json.dumps((SCRIPT / "evidence-quality.mjs").as_uri())
    command += ";import fs from 'node:fs';for(const m of JSON.parse(fs.readFileSync(0,'utf8'))) checkComparison(m)"
    matches = [m for r in records.values() for m in r["claimMatches"]]
    subprocess.run(["node", "--input-type=module", "-e", command], input=json.dumps(matches),
                   text=True, cwd=folder, check=True)


def check_dossiers(works, folder, preliminary=False):
    command = "import {validateWork} from " + json.dumps((SCRIPT / "generate-report.mjs").as_uri())
    command += ";import fs from 'node:fs';for(const w of JSON.parse(fs.readFileSync(0,'utf8'))) await validateWork(w,process.cwd(),{strict:true,preliminary:" + json.dumps(preliminary) + "})"
    subprocess.run(["node", "--input-type=module", "-e", command], text=True, cwd=folder,
                   input=json.dumps(works), check=True)


def check_model(data, folder):
    command = "import {build} from " + json.dumps((SCRIPT / "generate-report.mjs").as_uri())
    command += ";import fs from 'node:fs';await build(JSON.parse(fs.readFileSync(0,'utf8')),process.cwd())"
    subprocess.run(["node", "--input-type=module", "-e", command], input=json.dumps(data),
                   text=True, cwd=folder, check=True)


def summary(s):
    m = s["inventory"]
    report = [{"stage": 0, "name": "初始化", "status": "验收通过", "accuracy": m["accuracy"]}]
    for i, (stage, name, group) in enumerate(ROUNDS):
        item = s["done"].get(name, {})
        status = item.get("status", s["status"] if i == s["cursor"] else "未开始")
        line = dict(stage=stage, name=name, status=status)
        if group and i <= s["cursor"]:
            keys = expected(s, group)
            seen = item.get("records", s["draft"].get("records", {}) if i == s["cursor"] else {})
            line.update(processed=list(seen), pending=[k for k in keys if k not in seen])
        report.append(line)
    return report


def run(s, action, args, folder):
    if action == "init":
        require(not s, "已有任务，请恢复或另建目录")
        m = json.loads(Path(args[0]).read_text())
        inventory(m)
        return dict(version=3, inventory=m, cursor=0, status="执行中", draft={}, done={}, history=[])
    require(s, "请先初始化")
    if s.get("version") != 3:
        if action == "inspect":
            print(json.dumps(s, ensure_ascii=False, indent=2))
            return s
        require(action == "upgrade", "旧任务可 inspect；用 upgrade 保留历史并从原文身份重验")
        inventory(s["inventory"])
        return dict(version=3, inventory=s["inventory"], cursor=0, status="执行中",
                    draft={}, done={}, history=[dict(legacy=s)])
    if action == "status":
        print(json.dumps({"rounds": summary(s), "reason": s.get("reason", "")}, ensure_ascii=False, indent=2))
        return s
    if action == "inspect":
        print(json.dumps(s, ensure_ascii=False, indent=2))
        return s
    inventory(s["inventory"])
    s.pop("reason", None)
    pos = s["cursor"]
    if action == "reopen":
        target = [r[1] for r in ROUNDS].index(args[0])
        require(target <= pos and words(args[1]), "只能回到当前或已验收轮次，须给理由")
        if s.get("carry"):
            s.pop("carry")
        if s.get("missed"):
            require(target <= [r[1] for r in ROUNDS].index("scan"), "遗漏论断须从 scan 重验")
        removed = {n: s["done"].pop(n) for _, n, _ in ROUNDS[target:] if n in s["done"]}
        s["history"].append(dict(reason=args[1], removed=removed, draft=s["draft"], cursor=pos))
        s.update(cursor=target, draft=dict(removed.get(args[0], {})), status="需要补查")
        s["draft"].pop("accuracy", None)
        return s
    require(pos < len(ROUNDS), "任务已交付")
    stage, name, group = ROUNDS[pos]
    if action in ["preview", "deliver"]:
        require(action == name, "当前轮次：" + name)
    else:
        require(args and args[0] == name, "当前轮次：" + name)
    if action == "packet":
        require(name in ROLE_ROUNDS, "该轮没有独立任务包")
        allowed = expected(s, group)
        ids = args[1:] or allowed
        require(set(ids) <= set(allowed), "任务包包含未知对象")
        scoped = [c for c in s["inventory"]["citations"] if c["id"] in ids]
        work_ids = ids if group == "works" else list(dict.fromkeys(c["workId"] for c in scoped))
        identity_fields = ["title", "availability", "pdf", "sha256"]
        identities = {k: {f: r[f] for f in identity_fields if f in r}
                      for k, r in s["done"]["identity"]["records"].items() if k in work_ids}
        payload = {"round": name, "identities": identities}
        if name == "read" and s.get("rereadRequired"):
            payload["revisit"] = {k: v for k, v in s["rereadRequired"].items() if k in work_ids}
        if name in ["understanding", "decompose"]:
            payload["dossiers"] = {k: r["work"] for k, r in s["done"]["dossier"]["records"].items()
                                   if k in work_ids}
        if name in ["decompose", "reverse"]:
            doc_ids = {c["document"] for c in scoped}
            payload["documents"] = [{key: doc[key] for key in ("id","path","sha256")}
                                    for doc in s["inventory"]["documents"] if doc["id"] in doc_ids]
            payload["citations"] = [{key: c[key] for key in
                ("id","document","paragraph","location","original","workId")} for c in scoped]
        print(json.dumps(payload, ensure_ascii=False, indent=2))
        return s
    if action == "interrupt":
        require(words(args[1]), "请说明中断原因")
        s.update(status="因执行中断尚未完成", reason=args[1])
    elif action == "save":
        require(group, "当前轮次无需批次数据")
        batch = json.loads(Path(args[1]).read_text())
        draft = s["draft"]
        keys = expected(s, group)
        require(isinstance(batch["records"], dict) and batch["records"].keys() <= set(keys), "越界或未知对象")
        if name == "rescan":
            for paragraph, record in batch["records"].items():
                for claim in record.get("newClaims", []):
                    require(words(claim), "新候选须填写稳定论断 ID")
                    ids = s.setdefault("missed", {}).setdefault(paragraph, [])
                    if claim not in ids:
                        ids.append(claim)
        draft.setdefault("records", {}).update(batch["records"])
        if "extra" in batch:
            draft["extra"] = batch["extra"]
        if "accuracy" in batch:
            require(words(batch["accuracy"]), "记录准确性核查依据")
            draft["accuracy"] = batch["accuracy"]
        elif batch["records"] or "extra" in batch:
            draft.pop("accuracy", None)
        s["status"] = "待验收" if set(draft["records"]) == set(keys) and draft.get("accuracy") else "执行中"
    elif action == "accept":
        require(group, "请使用 preview 或 deliver")
        keys = expected(s, group)
        d = s["draft"]
        require(set(d.get("records", {})) == set(keys) and words(d.get("accuracy")), "覆盖不全或缺少准确性核查记录")
        d["records"] = {k: d["records"][k] for k in keys}
        validate(s, name, d["records"])
        s["done"][name] = d
        if name == "read":
            s.pop("rereadRequired", None)
        if name == "evidence":
            check_comparisons(d["records"], folder)
        if name == "dossier":
            check_dossiers(studies(s), folder, preliminary=True)
        if name == "understanding":
            rejected = [k for k, r in d["records"].items() if r["dossierReview"]["decision"] == "退回精读"]
            if rejected:
                # Reuse accepted work for other IDs. Keep the rejected evidence and critique
                # in history, and require fresh reading, dossier and verification for these IDs.
                stages = ["read", "dossier", "understanding"]
                removed = {n: s["done"].pop(n) for n in stages}
                s["history"].append(dict(reason="文献理解复审退回", rejected=rejected, removed=removed))
                s["rereadRequired"] = {k: d["records"][k]["dossierReview"]["checks"] for k in rejected}
                s["carry"] = {n: {"records": {k: v for k, v in removed[n]["records"].items()
                                              if k not in rejected}} for n in stages}
                s.update(cursor=next(i for i, t in enumerate(ROUNDS) if t[1] == "read"),
                         draft=s["carry"].pop("read"), status="需要补查")
                return s
            check_dossiers(studies(s), folder)
        if name == "reverse":
            for key in keys:
                if review_conflict(s, key):
                    prior = s["done"]["citation"]["records"][key]["row"]["judgment"]
                    s.setdefault("disputes", {}).setdefault(key, []).append(
                        dict(initial=prior, independent=d["records"][key]["reverseReview"]))
        if name == "global":
            require("journals" in d.get("extra", {}), "须显式核清期刊目录")
        if name == "scan":
            expected(s, "claims")
            for paragraph, missing in s.get("missed", {}).items():
                require(set(missing) <= index(d["records"][paragraph]["claims"]).keys(), "遗漏论断尚未补入对应段落")
            s.pop("missed", None)
        if name == "rescan":
            require(not s.get("missed"), "已发现遗漏，须 reopen scan 逐项重验")
        if name == "match":
            forward = {(c, r) for c, record in d["records"].items() for r in record["links"]}
            reverse = {(c, r) for r, record in s["done"]["format"]["records"].items() for c in record["links"]}
            require(forward == reverse, "两个方向的书目匹配不一致")
        if name in ["academic", "format", "verify", "language", "meaning", "terms", "structure", "visual", "global"]:
            check_model(model(s), folder)
        limited = any(r.get("limit") for r in d["records"].values())
        if name == "dossier":
            limited |= any(r["work"]["status"] != "已充分阅读" for r in d["records"].values())
        d["status"] = "存在明确限制" if limited else "验收通过"
        next_name = ROUNDS[pos + 1][1]
        s.update(cursor=pos + 1, draft=s.get("carry", {}).pop(next_name, {}), status="执行中")
    elif action == "preview" and name == action:
        data = model(s)
        with tempfile.TemporaryDirectory(dir=folder) as temp:
            src, out = Path(temp, "rows.json"), Path(temp, "preview.html")
            src.write_text(json.dumps(data, ensure_ascii=False))
            subprocess.run(["node", SCRIPT / "generate-report.mjs", src, out], check=True)
            os.replace(out, folder / "preview.html")
        s["done"][name] = dict(status="验收通过", sha256=digest(folder / "preview.html"))
        s.update(cursor=pos + 1, draft={})
    elif action == "deliver" and name == action:
        require(words(args[1]), "缺少界面验证记录")
        preview = folder / "preview.html"
        require(digest(preview) == s["done"]["preview"]["sha256"], "预览已变化")
        check_model(model(s), folder)
        target = Path(args[0]).resolve()
        with target.open("xb") as f:
            f.write(preview.read_bytes())
        s["done"][name] = dict(status="验收通过", path=str(target), accuracy=args[1])
        s.update(cursor=pos + 1, status="验收通过")
    else:
        raise ValueError("操作与阶段不符")
    return s


def main():
    folder, action, *args = sys.argv[1:]
    folder = Path(folder).resolve()
    if action == "init":
        folder.mkdir(parents=True, exist_ok=True)
    db = folder / "workflow.sqlite"
    require(action == "init" or db.exists(), "未找到任务数据库")
    with sqlite3.connect(db) as conn:
        conn.execute("CREATE TABLE IF NOT EXISTS checkpoint (id INTEGER PRIMARY KEY, data TEXT)")
        conn.execute("BEGIN IMMEDIATE")
        row = conn.execute("SELECT data FROM checkpoint WHERE id=1").fetchone()
        original = json.loads(row[0]) if row else {}
        try:
            state = run(json.loads(row[0]) if row else {}, action, args, folder)
        except (ValueError, KeyError, TypeError, OSError, IndexError, subprocess.CalledProcessError) as err:
            if original and original["cursor"] < len(ROUNDS) and action == "accept" and args[:1] == [ROUNDS[original["cursor"]][1]]:
                original.update(status="需要补查", reason=str(err))
                conn.execute("UPDATE checkpoint SET data=? WHERE id=1", (json.dumps(original),))
                conn.commit()
            raise
        if action not in ["status", "inspect", "packet"]:
            conn.execute("INSERT OR REPLACE INTO checkpoint VALUES (1,?)", (json.dumps(state, ensure_ascii=False),))
            print(ROUNDS[state["cursor"]][1] if state["cursor"] < len(ROUNDS) else "已交付")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, KeyError, IndexError, TypeError, OSError, sqlite3.Error, subprocess.CalledProcessError) as error:
        sys.exit(str(error))
