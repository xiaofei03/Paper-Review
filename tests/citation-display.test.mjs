import test from "node:test";
import assert from "node:assert/strict";
import { citationCells, citationHeaders } from "../scripts/citation-display.mjs";

const base = { location:"Methods, §2", original:"We use a published measure.", source:"Park (1990)", core:"介绍原始量表的计分方法。", judgment:"引用规范" };
const evidence = { support:"承担该测量方法的出处。", locator:"模拟 PDF 第 2 页 Scoring，原句 “one point per item”。" };
const journals = new Map([["J", {ratings:[
  {system:"AJG",edition:"2024",status:"已核实",value:"2"},
  {system:"ABDC",edition:"2025",status:"访问受限",source:"https://example.org"}
]}]]);
const render = r => citationCells({...base, ...r}, 1, journals);

test("六列、并引分工和独立评级", () => {
  const cells=render({audit:{journalId:"J"}, evidence});
  assert.equal(citationHeaders.length,6);
  assert.deepEqual(cells.slice(3,5),["Park (1990)\n介绍原始量表的计分方法。","引用规范"]);
  assert.match(cells[5],/AJG 2024 2；ABDC 2025 访问受限/);
  assert.doesNotMatch(cells[5],/Park|介绍原始量表|引用规范|无需修改|example.org/);
});
test("可选优化只在适用时显示", () => {
  const e={...evidence,optimization:"可比较更新的应用研究。"};
  assert.match(render({evidence:e})[5],/优化建议（非强制）/);
  assert.doesNotMatch(render({audit:{exemption:"实际采用该方法"},evidence:e})[5],/优化建议/);
});
test("修改项提供证据和行动，按需提供英文句", () => {
  const e={issue:"用速度解释准确率。",locator:evidence.locator,action:"删除引用。"};
  assert.doesNotMatch(render({judgment:"需要修改",evidence:e})[5],/推荐写法|支持依据/);
  assert.match(render({judgment:"需要修改",evidence:{...e,wording:"We measured speed."}})[5],/推荐写法｜We measured speed/);
});
test("人工复核必须具体记录四项材料，不套用通过项", () => {
  const e={reason:"表 3 缺页。",checked:"核过方法与样本。",missing:"分组回归结果。",path:"查模拟刊版表 3。"};
  const detail=render({judgment:"人工复核",evidence:e})[5];
  assert.deepEqual(detail.split("\n").map(line=>line.split("｜")[0]),["复核原因","已核查内容","待确认内容","复核路径"]);
  assert.throws(()=>render({judgment:"人工复核",evidence:{...e,missing:""}}),/待确认内容/);
});
