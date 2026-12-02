"""Integration tests drive the same persisted CLI used by a review."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import sqlite3
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]


class Workflow(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.runner = [sys.executable, ROOT / "scripts/workflow.py", self.root]
        self.source = ROOT / "examples/report.json"
        self.data = json.loads(self.source.read_text())
        self.doc = self.data["references"][0]["document"]
        self.m = dict(title="分阶段教学测试", date="2026-12-02", scope="教学材料", accuracy="核对演示行",
                      documents=[dict(id=self.doc, path=str(self.source), sha256=hashlib.sha256(self.source.read_bytes()).hexdigest())],
                      paragraphs=[self.item("p")], objects=[self.item("o")], pages=[self.item("page")],
                      citations=[], references=[])
        for n, row in enumerate(self.data["citations"]):
            self.m["citations"].append(dict(self.item(str(n)), paragraph="p", original=row["original"],
                                            location=row["location"], workId=row.get("audit", {}).get("workId") or row["workId"]))
        for n, row in enumerate(self.data["references"]):
            self.m["references"].append(dict(self.item(str(n)), reference=row["reference"]))
        self.call("init", self.file(self.m))

    def item(self, key):
        return dict(id=key, document=self.doc, location=key)

    def file(self, data):
        f = self.root / "batch.json"
        f.write_text(json.dumps(data))
        return f

    def call(self, *args, ok=True):
        p = subprocess.run(self.runner + list(args), text=True, capture_output=True)
        self.assertEqual(p.returncode == 0, ok, (args, p.stdout, p.stderr))
        return p.stdout

    def accept(self, name, records, **extra):
        for r in records.values():
            r.setdefault("note", "fixture 核验定位")
        self.call("save", name, self.file(dict(records=records, extra=extra, accuracy="逐项核对 fixture")))
        self.call("accept", name)

    def test_recovery(self):
        self.call("accept", "scan", ok=False)
        self.call("accept", "identity", ok=False)
        self.assertIn("需要补查", self.call("status"))
        self.call("save", "identity", self.file({"records":{self.m["citations"][0]["workId"]:{"note":"草稿"}}}))
        self.call("interrupt", "identity", "测试恢复")
        self.assertIn("因执行中断", self.call("status"))
        self.assertEqual(json.loads(self.call("inspect"))["draft"]["records"][self.m["citations"][0]["workId"]]["note"], "草稿")
        self.call("preview", ok=False)

    def test_reject_unknown_ids_and_stale_input(self):
        self.call("save", "identity", self.file({"records":{"outside":{"note":"越界"}}}), ok=False)
        changed = self.root / "changed.json"
        changed.write_bytes(self.source.read_bytes())
        self.m["documents"][0]["path"] = str(changed)
        self.runner[-1] = self.root / "another"
        self.call("init", self.file(self.m))
        changed.write_text("changed")
        self.call("save", "identity", self.file({"records":{}}), ok=False)
        self.assertEqual(json.loads(self.call("inspect"))["draft"], {})

    def test_upgrade(self):
        db = self.root / "workflow.sqlite"
        with sqlite3.connect(db) as conn:
            old = json.loads(conn.execute("select data from checkpoint").fetchone()[0])
            old["version"] = 2
            old["cursor"] = 1
            old["done"] = dict(citation=dict(status="验收通过"))
            conn.execute("update checkpoint set data=?", (json.dumps(old),))
        self.call("accept", "identity", ok=False)
        self.call("upgrade")
        upgraded = json.loads(self.call("inspect"))
        self.assertEqual(upgraded["cursor"], 0)
        self.assertEqual(upgraded["history"][0]["legacy"], old)

    def test_delivery(self):
        d = self.data
        for w in d["works"]:
            if "pdf" in w:
                w["pdf"] = str(self.source.parent / w["pdf"])
        self.accept("identity", {w["workId"]:{f:w[f] for f in ["title","availability","pdf","sha256"] if f in w}
                                 for w in d["works"]})
        self.assertEqual(set(json.loads(self.call("packet","read"))), {"round","identities"})
        readings = {w["workId"]:dict(readingStatus=w["readingStatus"], executor="教学精读轮", mode="独立轮次", **(
            dict(passages=[dict(locator=t["locator"],finding=t["text"]) for t in w["sections"]])
            if w.get("sections") else dict(limit=w["reason"]))) for w in d["works"]}
        self.accept("read", readings)
        dossiers = {w["workId"]:dict(work={k:v for k,v in w.items() if k!="dossierReview"}) for w in d["works"]}
        self.accept("dossier", dossiers)
        reviewed = {}
        for w in d["works"]:
            if w["status"] == "已充分阅读":
                reviewed[w["workId"]] = dict(dossierReview=w["dossierReview"], mode="独立轮次", executor="教学复读轮")
            else:
                reviewed[w["workId"]] = dict(dossierReview={"decision":"受限"}, limit=w["reason"],
                                             mode="独立轮次", executor="教学可得性复核")
        packet = json.loads(self.call("packet","understanding"))
        self.assertNotIn("citations", packet)
        key = d["works"][0]["workId"]
        rejected = {**reviewed, key: {**reviewed[key], "dossierReview":{
                    **reviewed[key]["dossierReview"], "decision":"退回精读"}}}
        self.accept("understanding", rejected)
        pending = json.loads(self.call("status"))["rounds"]
        self.assertEqual(next(t for t in pending if t["name"]=="read")["pending"], [key])
        readings[key]["revisit"] = {"finding":"复读任务分组材料，核对标题版本和定位用时",
                                    "locator":"第 3 页 Methods 任务说明，第 4 页表 2"}
        self.accept("read", {key:readings[key]})
        self.accept("dossier", {key:dossiers[key]})
        self.accept("understanding", {key:reviewed[key]})
        self.accept("decompose", {str(i):dict(executor="分句轮", mode="独立轮次", claims=[v["claim"] for v in r["claimMatches"]])
                    for i,r in enumerate(d["citations"])})
        self.accept("evidence", {str(i):dict(claimMatches=r["claimMatches"]) for i,r in enumerate(d["citations"])})
        self.accept("citation", {str(i):dict(row=r) for i,r in enumerate(d["citations"])}, journals=d["journals"])
        blind = json.loads(self.call("packet","reverse","0"))
        self.assertNotIn("dossiers", blind)
        self.assertEqual([c["id"] for c in blind["citations"]], ["0"])
        self.assertNotIn("judgment", json.dumps(blind))
        reverse = {str(i):dict(reverseReview=dict(r["reverseReview"], assessments=r["claimMatches"],disputed=i==0),
                                   mode="独立轮次", executor="独立反审轮") for i,r in enumerate(d["citations"])}
        self.accept("reverse", reverse)
        row = d["suggestions"][0]
        final_rows = {str(i):dict(row=r, workCheck="教学研究设计已核", claimCheck="核过证据边界", gaps=[dict(claim="延迟回忆证据", need="延迟测量")] if i == 0 else [], disposition="缺件留待人工核实，错配建议收窄原句")
                    for i,r in enumerate(d["citations"])}
        self.call("save","academic",self.file(dict(records={k:dict(r,note="回查") for k,r in final_rows.items()},
                                                 accuracy="核查原稿")))
        self.call("accept","academic",ok=False)
        final_rows["0"].update(resolution=dict(decision=d["citations"][0]["judgment"],
                              locator="PDF 第四页表2、定位任务结果段", evidence="标题组记录更短的定位用时",
                              reason="稿件仅比较定位耗时，与该表所测结果及比较范围一致"),
                              claimMatches=d["citations"][0]["claimMatches"])
        self.accept("academic", final_rows)
        self.accept("format", {str(i):dict(row=dict(r, document=self.doc), links=["0"] if i==0 else [])
                               for i,r in enumerate(d["references"])})
        match = {str(i):dict(links=["0"] if i==0 else []) for i in range(len(d["citations"]))}
        self.accept("match", match)
        self.call("reopen", "match", "核对多稿件")
        self.accept("match", match)
        self.assertTrue(json.loads(self.call("inspect"))["history"])
        row = d["suggestions"][0]
        self.call("save","scan",self.file(dict(records={"p":dict(note="丢失转交项",claims=[])},accuracy="核对")))
        self.call("accept","scan",ok=False)
        self.accept("scan", {"p":dict(claims=[dict(id="q",sourceCitation="0",claim="延迟回忆证据",location=row["location"],original=row["original"])])})
        self.accept("decide", {"q":dict(decision="必须补引")})
        search = {"q":dict(query="delayed recall", candidates=[dict(id="outside", title="教学检索命中",
                   source="出版社元数据测试夹具", origin="外部", screening="待核全文")])}
        self.accept("search", search)
        bad = dict(row, workIds=["outside"], recommendation="教学检索命中")
        self.call("save","verify",self.file(dict(records={"q":dict(row=bad,note="仅有摘要")},accuracy="已筛选")))
        self.call("accept","verify",ok=False)
        self.accept("verify", {"q":dict(row=row, limit="仅有外部题录，全文待核")})
        self.call("save", "rescan", self.file(dict(records={"p":{"note":"发现遗漏", "newClaims":["q2"]}}, accuracy="核对")))
        self.call("accept", "rescan", ok=False)
        self.assertIn("需要补查", self.call("status"))
        self.call("save", "rescan", self.file(dict(records={"p":{"note":"清空", "newClaims":[]}}, accuracy="核对")))
        self.call("accept", "rescan", ok=False)
        self.call("reopen", "scan", "复查发现 q2")
        self.accept("scan", {"p":dict(claims=[dict(id=k,location=row["location"],original=row["original"], **(dict(sourceCitation="0",claim="延迟回忆证据") if k=="q" else {})) for k in ["q","q2"]])})
        self.accept("decide", {"q":dict(decision="必须补引"), "q2":dict(decision="已有支持")})
        self.accept("search", {"q":dict(query="delayed recall", externalSearch="教学数据库题名及摘要检索，无直接测量延迟回忆的合格来源")})
        self.accept("verify", {"q":dict(row=row, limit="本地证据不足")})
        self.accept("rescan", {"p":dict(newClaims=[])})
        for name in ["language","meaning","terms"]:
            self.accept(name, {"p":dict(issues=[])})
        self.accept("structure", {"o":dict(issues=[])})
        self.accept("visual", {"page":dict(issues=[dict(d["issues"][0], paragraph="p")])})
        self.accept("global", {k:{} for k in ["coverage","evidence","conflicts","ratings","counts"]}, journals=d["journals"])
        self.call("preview")
        dest = self.root / "verified.html"
        self.call("deliver",dest,"教学数据结构验收")
        self.assertEqual(dest.read_bytes(), (self.root / "preview.html").read_bytes())
        self.assertIn("逐段扫描 已登记 1/1", dest.read_text())
        self.assertIn("本地证据不足", dest.read_text())
        if os.environ.get("REVIEW_TEST_HTML"):
            Path(os.environ["REVIEW_TEST_HTML"]).write_bytes(dest.read_bytes())


if __name__ == "__main__":
    unittest.main()
