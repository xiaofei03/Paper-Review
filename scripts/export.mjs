import { journalIndex, reviewRow, ratingRows } from "./journal-audit.mjs";
import { readFile, mkdtemp, link, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const library = require.resolve("@oai/artifact-tool");
const { Workbook, SpreadsheetFile } = await import(pathToFileURL(library));
const [input, output] = process.argv.slice(2);
if (!input || !output?.toLowerCase().endsWith(".xlsx")) {
  throw new Error("Usage: node export.mjs rows.json result.xlsx");
}
const payload = JSON.parse(await readFile(input, "utf8"));
const citations = payload?.citations;
const references = payload?.references;
if (!Array.isArray(citations) || !Array.isArray(references)) {
  throw new Error("请在输入 JSON 中提供 citations 和 references 数组；references 须按顺序包含原稿全部书目。");
}

const journals = journalIndex(payload.journals);
const rows = citations.map(row => reviewRow(row, journals));
if (rows.some(row => row.source?.trim() === "此处缺引")) {
  throw new Error("请按补引门槛复查旧缺引记录，移出 citations，合格项填入 suggestions。");
}
const workbook = Workbook.create();
const summary = workbook.worksheets.add("复核概览");
const sheet = workbook.worksheets.add("引用复核");
const referenceSheet = workbook.worksheets.add("参考文献格式复核");
const values = [["序号", "引文位置", "论文原文", "引文主题概括", "规范性判断", "规范证据/修改建议"]];
const categories = ["引用规范", "需要修改", "人工复核"];
const actions = /^(增加引用|删除引用|替换引用|更改表达|补证据)[。：:，\s]+\S/u;
const widths = [60, 220, 445, 265, 118, 575];
function linesNeeded(value, width) {
  // Reserve space for word wrapping and differences in Excel font metrics.
  const capacity = (width - 16) * 0.86;
  return String(value).split("\n").reduce((lines, paragraph) => {
    let used = 0, count = 1;
    for (const token of paragraph.match(/[a-zA-Z0-9]+|./gu) || []) {
      const size = Array.from(token).reduce((sum, c) => sum + (c.codePointAt(0) > 255 ? 16 : 8.8), 0);
      if (used && used + size > capacity) { count++; used = 0; }
      used += size;
      while (used > capacity) { count++; used -= capacity; }
    }
    return lines + count;
  }, 0);
}
function center(range) {
  range.format.horizontalAlignment = "center";
  range.format.verticalAlignment = "center";
  range.format.wrapText = true;
  range.format.font.size = 11;
}
function heading(range) {
  range.format.fill = "#244659";
  range.format.font.color = "#FFFFFF";
  range.format.font.bold = true;
  range.format.rowHeight = 34;
}
for (const [i, row] of rows.entries()) {
  const {location, original, topic, source, finding, supported, revision, locator} = row;
  const judgment = row.judgment;
  if (/^(References|参考文献)[｜|]/iu.test(location)) throw new Error("请将书目条目填入 references 数组。");
  const fields = [location, original, topic, source, finding, supported, revision, locator];
  if (!fields.every(v => typeof v === "string" && v.trim())
      || !categories.includes(judgment)
      || (judgment === "需要修改" && !actions.test(revision))
      || (judgment === "人工复核" && !/^(获取原文|核对年限|核对身份|核对版本|核对诚信|补证据)[。：:，\s]+\S/u.test(revision))) {
    throw new Error(`第 ${i + 1} 条的定位、四项证据或修改行动不完整`);
  }
  let detail = judgment === "引用规范"
    ? ["文献说了什么｜" + finding, "是否支持原文｜支持。" + supported, "引用证据检索｜" + locator].join("\n")
    : ["文献说了什么｜" + finding, "是否支持原文｜" + supported + "\n处理建议｜" + revision, "复核依据｜" + locator].join("\n");
  if (judgment === "人工复核" && revision.startsWith("核对年限")) {
    if (typeof row.replacement !== "string" || !row.replacement.trim()) {
      throw new Error(`第 ${i + 1} 条须填写近五年文献替换结论及依据`);
    }
    detail = ["原引用是否规范｜" + supported + " " + locator,
      "是否建议以近五年文献替换｜" + row.replacement.trim()].join("\n");
  }
  if (row.journalRating) {
    const r = row.journalRating;
    detail += "\n旧版 AJG 记录｜" + [r.edition,r.grade,r.evidence].filter(Boolean).join("｜");
  }
  if (row.audit) {
    const a = row.audit;
    detail += "\n文献｜" + [a.workId,a.version,a.use].join("｜")
      + "\n真实性与匹配｜" + [a.authenticity,a.match,a.style,a.integrity,a.integrityEvidence,a.riskEvidence,a.riskUse].filter(Boolean).join("｜")
      + "\n期刊｜" + (a.journalId || a.nonJournalReason)
      + "\n时效性｜" + a.ageAdvice + (a.exemption ? "\nE 豁免｜"+a.exemption : "")
      + "\n最终建议｜" + (judgment==="引用规范" ? "保留" : revision)
      + "\n人工确认｜" + (a.confirmation || "未确认");
    if (a.replacement) detail += "\n替代依据｜"+Object.values(a.replacement).filter(v=>typeof v==="string").join("｜");
  }
  values.push([i + 1, location, original, topic, row.judgment, source + "\n" + detail]);
}
const used = sheet.getRangeByIndexes(0, 0, values.length, widths.length);
used.values = values;
center(used);
used.format.borders = { preset: "all", style: "thin", color: "#C9D5DC" };
if (rows.length) sheet.getRangeByIndexes(1,5,rows.length,1).format.horizontalAlignment = "left";
widths.forEach((w, j) => { sheet.getRangeByIndexes(0,j,values.length,1).format.columnWidthPx = w; });
heading(sheet.getRange("A1:F1"));
const fills = ["#DCEFE3", "#FCE3C9", "#DDE8F9"];
for (let i = 1; i < values.length; i++) {
  const count = Math.max(...values[i].map((v, j) => linesNeeded(v, widths[j])));
  sheet.getRangeByIndexes(i,0,1,widths.length).format.rowHeight = Math.max(42, count * 17 + 14);
  sheet.getRangeByIndexes(i,4,1,1).format.fill = fills[categories.indexOf(values[i][4])];
}
if (rows.length) {
  const judgments = sheet.getRange(`E2:E${values.length}`);
  judgments.dataValidation = { rule: { type: "list", values: categories } };
  categories.forEach((category, i) => judgments.conditionalFormats.add("cellIs", {
    operator: "equal", formula: `"${category}"`, format: { fill: fills[i] }
  }));
}
sheet.freezePanes.freezeRows(1);
const referenceValues = [["序号", "参考文献", "规范性判断", "修改建议"]];
const referenceCategories = ["格式规范", "需要修改", "人工复核"];
const documentCounts = new Map();
const referenceWidths = [135, 680, 150, 420];
for (const [i, record] of references.entries()) {
  const {reference, judgment, revision} = record;
  if (typeof reference !== "string" || !reference.trim()
      || !referenceCategories.includes(judgment)
      || typeof revision !== "string" || !revision.trim()
      || ((judgment === "格式规范") !== (revision.trim() === "无"))) {
    throw new Error(`参考文献第 ${i + 1} 条须含完整书目、有效判断以及对应的修改建议。`);
  }
  const doc = record.document?.trim();
  if (references.some(entry => entry.document) && !doc) throw new Error("请为每条书目指定来源稿件 document。");
  const number = (documentCounts.get(doc) ?? 0) + 1;
  documentCounts.set(doc, number);
  referenceValues.push([doc ? `${doc}·书目 ${number}` : i + 1, reference, judgment, revision.trim()]);
}
const refArea = referenceSheet.getRangeByIndexes(0, 0, referenceValues.length, 4);
refArea.values = referenceValues;
center(refArea);
refArea.format.borders = { preset: "all", style: "thin", color: "#C9D5DC" };
referenceWidths.forEach((width, j) => {
  referenceSheet.getRangeByIndexes(0, j, referenceValues.length, 1).format.columnWidthPx = width;
});
if (references.length) {
  for (const j of [1, 3]) {
    referenceSheet.getRangeByIndexes(1, j, references.length, 1).format.horizontalAlignment = "left";
  }
}
heading(referenceSheet.getRange("A1:D1"));
for (let i = 1; i < referenceValues.length; i++) {
  const cells = referenceValues[i];
  const lines = Math.max(...cells.map((value, j) => linesNeeded(value, referenceWidths[j])));
  referenceSheet.getRangeByIndexes(i, 0, 1, 4).format.rowHeight = Math.max(42, lines * 17 + 14);
  referenceSheet.getRangeByIndexes(i, 2, 1, 1).format.fill = fills[referenceCategories.indexOf(cells[2])];
}
referenceSheet.freezePanes.freezeRows(1);
const issueCategories = ["英文语法","拼写与笔误","术语一致性","数字与统计符号","学术书写规范","图表及交叉引用","页面排版"];
function addReviewSheet(name, records, headers, keys, columnWidths) {
  if (!Array.isArray(records)) throw new Error(name + " 的输入必须是数组。");
  const target = workbook.worksheets.add(name);
  const data = [["序号", ...headers]];
  for (const [i, record] of records.entries()) {
    const cells = keys.map(key => record[key]);
    if (!cells.every(v => typeof v === "string" && v.trim())) throw new Error(name + " 第" + (i + 1) + "条字段不完整。");
    if (keys.includes("category") && !issueCategories.includes(record.category)) throw new Error("未知问题类别：" + record.category);
    if (keys.includes("category") && !/^P[12][\s：:，、。（(]+\S/u.test(record.basis.trim())) {
      throw new Error(name + " 第" + (i + 1) + "条须在判定依据开头注明 P1 或 P2，并给出依据。");
    }
    data.push([i + 1, ...cells]);
  }
  const range = target.getRangeByIndexes(0,0,data.length,columnWidths.length);
  range.values = data;
  center(range);
  range.format.borders = {preset:"all", style:"thin", color:"#C9D5DC"};
  columnWidths.forEach((w,j) => { target.getRangeByIndexes(0,j,data.length,1).format.columnWidthPx=w; });
  heading(target.getRangeByIndexes(0,0,1,columnWidths.length));
  if (records.length) {
    target.getRangeByIndexes(1,1,records.length,keys.length).format.horizontalAlignment="left";
    if (keys.includes("category")) target.getRange("C2:C"+data.length).dataValidation={rule:{type:"list",values:issueCategories}};
    for (let i=1;i<data.length;i++) {
      const lines = Math.max(...data[i].map((v,j)=>linesNeeded(v,columnWidths[j])));
      target.getRangeByIndexes(i,0,1,columnWidths.length).format.rowHeight=Math.max(42,lines*17+14);
    }
  }
  target.freezePanes.freezeRows(1);
}
const suggestions = payload.suggestions ?? [];
if (!Array.isArray(suggestions)) throw new Error("建议补引的输入必须是数组。");
for (const [index, row] of suggestions.entries()) {
  if (!/^P[12](?:$|[\s：:，、。（(])/u.test(row?.basis ?? "")) {
    throw new Error(`建议补引第 ${index + 1} 条须复查分句，并以 P1 或 P2 开始补引理由；P3 不入表。`);
  }
}
addReviewSheet("建议补引", suggestions, ["稿件位置","论文原文","补引理由","推荐文献","引用证据及建议"],
  ["location","original","basis","recommendation","evidence"], [60,220,390,350,410,575]);
addReviewSheet("格式排版与书写复核", payload.issues ?? [], ["稿件位置","问题类别","论文原文","问题及判定依据","建议修正"],
  ["location","category","observed","basis","correction"], [60,220,170,360,460,370]);
if (journals.size) addReviewSheet("期刊评级库", ratingRows(journals),
  ["期刊 ID 与身份","身份来源与沿革","体系、版本与时期","状态、等级及学科","来源、匹配与日期","内部质量与建议"],
  ["journal","identity","system","result","evidence","quality"],[60,310,380,220,220,480,330]);
function addOverview({title, labels, records, sheetName, judgmentColumn, startColumn, columns}) {
  const [label, count, share] = columns;
  const titleArea = summary.getRange(`${label}1:${share}1`);
  titleArea.merge();
  titleArea.values = [[title]];
  heading(titleArea);
  const area = summary.getRange(`${label}2:${share}6`);
  area.values = [["规范性判断","条数","占比"], ...labels.map(value => [value,null,null]), ["合计",null,null]];
  center(area);
  area.format.borders = {preset:"all",style:"thin",color:"#C9D5DC"};
  area.format.rowHeight = 30;
  [180,110,115].forEach((width,j) => { summary.getRangeByIndexes(0,startColumn+j,6,1).format.columnWidthPx = width; });
  heading(summary.getRange(`${label}2:${share}2`));
  const source = `'${sheetName}'!$${judgmentColumn}$2:$${judgmentColumn}$${Math.max(2,records.length+1)}`;
  for (let row=3; row<=5; row++) {
    summary.getRange(`${count}${row}`).formulas = [[`=COUNTIF(${source},${label}${row})`]];
    summary.getRange(`${share}${row}`).formulas = [[`=IFERROR(${count}${row}/$${count}$6,0)`]];
  }
  for (const col of [count,share]) summary.getRange(`${col}6`).formulas = [[`=SUM(${col}3:${col}5)`]];
  summary.getRange(`${share}3:${share}6`).setNumberFormat("0.0%");
  summary.getRange(`${label}6:${share}6`).format.font.bold = true;
  const chart = summary.charts.add("pie",summary.getRange(`${label}2:${count}5`));
  chart.title = title;
  chart.setPosition(`${label}8`,`${share}23`);
  const series = chart.series.items[0];
  series.categories = labels;
  series.values = labels.map(value => records.filter(record => record.judgment===value).length);
  series.categoryFormula = `'复核概览'!$${label}$3:$${label}$5`;
  series.formula = `'复核概览'!$${count}$3:$${count}$5`;
  chart.hasLegend = true;
  chart.legend.position = "bottom";
}
addOverview({title:"引用复核概览",labels:categories,records:rows,sheetName:"引用复核",judgmentColumn:"E",startColumn:0,columns:["A","B","C"]});
addOverview({title:"参考文献复核概览",labels:referenceCategories,records:references,sheetName:"参考文献格式复核",judgmentColumn:"C",startColumn:4,columns:["E","F","G"]});
summary.getRange("D1").format.columnWidthPx = 24;

const note = summary.getRange("A7:G7");
note.merge();
note.values = [[`已有引文 ${rows.length} 次；参考文献 ${references.length} 条。`]];
center(note);
note.format.rowHeight = 30;
workbook.recalculate();
const file = await SpreadsheetFile.exportXlsx(workbook);
const staging = await mkdtemp(join(dirname(output), ".citation-audit-"));
try {
  const staged = join(staging, "audit.xlsx");
  await file.save(staged);
  await link(staged, output);
} finally {
  await rm(staging, { recursive: true, force: true });
}
