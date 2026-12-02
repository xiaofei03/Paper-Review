"""Integration tests drive the same persisted CLI used by a review."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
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
        self.call("accept", "citation", ok=False)
        self.assertIn("需要补查", self.call("status"))
        self.call("save", "citation", self.file({"records":{"0":{"note":"草稿"}}}))
        self.call("interrupt", "citation", "测试恢复")
        self.assertIn("因执行中断", self.call("status"))
        self.assertEqual(json.loads(self.call("inspect"))["draft"]["records"]["0"]["note"], "草稿")
        self.call("preview", ok=False)

    def test_reject_unknown_ids_and_stale_input(self):
        self.call("save", "citation", self.file({"records":{"outside":{"note":"越界"}}}), ok=False)
        changed = self.root / "changed.json"
        changed.write_bytes(self.source.read_bytes())
        self.m["documents"][0]["path"] = str(changed)
        self.runner[-1] = self.root / "another"
        self.call("init", self.file(self.m))
        changed.write_text("changed")
        self.call("save", "citation", self.file({"records":{}}), ok=False)
        self.assertEqual(json.loads(self.call("inspect"))["draft"], {})

    def test_delivery(self):
        d = self.data
        for w in d["works"]:
            if "pdf" in w:
                w["pdf"] = str(self.source.parent / w["pdf"])
        self.accept("citation", {str(i):dict(row=r) for i,r in enumerate(d["citations"])},
                    journals=d["journals"], works=d["works"])
        self.accept("format", {str(i):dict(row=dict(r, document=self.doc), links=["0"] if i==0 else [])
                               for i,r in enumerate(d["references"])})
        match = {str(i):dict(links=["0"] if i==0 else []) for i in range(len(d["citations"]))}
        self.accept("match", match)
        self.call("reopen", "match", "核对多稿件")
        self.accept("match", match)
        self.assertTrue(json.loads(self.call("inspect"))["history"])
        row = d["suggestions"][0]
        self.accept("scan", {"p":dict(claims=[dict(id="q",location=row["location"],original=row["original"])])})
        self.accept("decide", {"q":dict(decision="必须补引")})
        self.accept("search", {"q":dict(query="delayed recall")})
        self.accept("verify", {"q":dict(row=row, limit="本地证据不足")})
        self.call("save", "rescan", self.file(dict(records={"p":{"note":"发现遗漏", "newClaims":["q2"]}}, accuracy="核对")))
        self.call("accept", "rescan", ok=False)
        self.assertIn("需要补查", self.call("status"))
        self.call("save", "rescan", self.file(dict(records={"p":{"note":"清空", "newClaims":[]}}, accuracy="核对")))
        self.call("accept", "rescan", ok=False)
        self.call("reopen", "scan", "复查发现 q2")
        self.accept("scan", {"p":dict(claims=[dict(id=k,location=row["location"],original=row["original"]) for k in ["q","q2"]])})
        self.accept("decide", {"q":dict(decision="必须补引"), "q2":dict(decision="已有支持")})
        self.accept("search", {"q":dict(query="delayed recall")})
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
