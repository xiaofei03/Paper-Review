// Project a reviewed citation onto the six visible cells; keep the input as the evidence ledger.
export const citationHeaders = ["序号", "引用位置", "论文原文", "引文核心内容", "规范性判断", "核查证据与处理建议"];

function journalSummary(row, journals) {
  if (row.audit?.nonJournalReason || row.journalRating?.grade === "不适用") return "不适用（非期刊来源）";
  const id = row.audit?.journalId ?? row.journalId;
  const journal = journals.get(id);
  if (id && !journal) throw Error("未知期刊 ID：" + id);
  if (!journal) return "未核实";
  return [...new Set(journal.ratings.map(r => {
    const scope = [...new Set([r.system, r.edition, r.period, r.category].filter(Boolean))].filter((part,i,all)=>!all.some((other,j)=>j!==i&&other.startsWith(part+" "))).join(" ");
    const status = r.status === "已核实" ? r.value :
      (["官方目录未收录", "不适用"].includes(r.status) ? r.status : "未核实");
    return scope + " " + status;
  }))].join("；");
}

export function citationCells(row, number, journals) {
  function required(value, name) {
    if (typeof value !== "string" || !value.trim()) throw Error("引用复核第 " + number + " 条缺少" + name);
    return value.trim();
  }
  const {location, original, source, judgment} = row;
  for (const [name, value] of Object.entries({location, original, source})) required(value, name);
  if (/^(References|参考文献)[｜|]/iu.test(location)) throw Error("书目条目应填入 references");
  const core = required(row.core ?? row.finding ?? row.topic, "引文核心内容");
  const lines = [];
  const add = (label, value) => lines.push(label + "｜" + required(value, label));
  // Older records can reuse their verified fields. Missing distinctions require a reviewer.
  const e = row.evidence ?? {};
  switch (judgment) {
    case "引用规范":
      if ((e.support ?? row.supported)?.trim() === core) throw Error("第 " + number + " 条支持依据重复核心内容，请定位被支持的分句");
      add("支持依据", e.support ?? row.supported);
      add("原文证据", e.locator ?? row.locator);
      add("期刊评价", journalSummary(row, journals));
      if (e.optimization && !row.audit?.exemption) add("优化建议（非强制）", e.optimization);
      break;
    case "需要修改":
      add("具体问题", e.issue ?? row.supported);
      add("原文证据", e.locator ?? row.locator);
      add("处理方案", e.action ?? row.revision);
      if (e.wording) add("推荐写法", e.wording);
      add("期刊评价", journalSummary(row, journals));
      break;
    case "人工复核":
      add("复核原因", e.reason);
      add("已核查内容", e.checked);
      add("待确认内容", e.missing);
      add("复核路径", e.path);
      break;
    default:
      throw Error("引用复核第 " + number + " 条判断无效：" + judgment);
  }
  return [number, location, original, source + "\n" + core, judgment, lines.join("\n")];
}
