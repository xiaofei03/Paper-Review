// Ratings are publication-level evidence. Neither they nor age are inputs to contentJudgment.
function required(value, field) {
  if (typeof value !== 'string' || !value.trim()) throw Error('缺少 ' + field);
}
function choice(value, values, field) {
  if (!values.includes(value)) throw Error('无效的 ' + field + '：' + value);
}
export function journalIndex(records = []) {
  const index = new Map();
  for (const j of records) {
    for (const k of ['id','title','identityEvidence','identifiers','history','publisher','qualityReason']) required(j[k],k);
    if (index.has(j.id)) throw Error('重复期刊 ID：' + j.id);
    choice(j.quality,['A','B','C','U','未赋级'],'期刊质量');
    if (!Array.isArray(j.ratings) || !j.ratings.length) throw Error('缺少评级核查状态');
    const seen = new Map();
    for (const r of j.ratings) {
      choice(r.status,['已核实','官方目录未收录','不适用','访问受限','身份待确认','待核查','来源冲突'],'评级状态');
      for (const k of ['system','source','checked','edition','period','evidence']) required(r[k],k);
      if (/学校|校内|学院内部|学位项目|university internal/i.test(r.system)) throw Error('学校认定应独立记录');
      if (['已核实','官方目录未收录'].includes(r.status) && !/^https?:\/\//i.test(r.source)) throw Error('缺少官方来源 URL');
      if (r.status === '已核实') {
        required(r.value,'实际等级或收录'); required(r.match,'身份匹配依据');
        if (r.sourceType !== '官方') throw Error('第三方记录须保留待核状态');
        const scope = JSON.stringify([r.system,r.edition,r.period,r.category || '']);
        if (seen.has(scope) && seen.get(scope)!==r.value) throw Error('同体系同版同学科记录冲突，请保留双方来源并标记来源冲突');
        seen.set(scope,r.value);
        if (/JCR|SJR|CiteScore/i.test(r.system)) required(r.category,'指标学科');
      }
      if (r.status === '官方目录未收录' && !(r.sourceType==='官方' && r.complete===true && r.identifiersChecked===true && r.historyChecked===true)) throw Error('未收录缺完整官方目录、标识或沿革核查');
    }
    const verified=j.ratings.filter(r=>r.status==='已核实');
    if (['A','B','C'].includes(j.quality) && !verified.length) throw Error('质量标签缺已核实的正面依据');
    if (j.quality==='C' && verified.every(r=>r.system==='AJG' && r.value==='1')) throw Error('单一 AJG 1 不足以判 C');
    if (j.ratings.some(r=>r.status==='来源冲突') && !['U','未赋级'].includes(j.quality)) throw Error('未解决的评级冲突须标 U 或未赋级');
    index.set(j.id,j);
  }
  return index;
}
export function contentJudgment(a) {
  choice(a.authenticity,['已核实','待核实','错误'],'真实性');
  choice(a.match,['直接支持','部分支持','不支持','证据不足'],'匹配性');
  choice(a.style,['合规','错误','待核实'],'引注体例');
  choice(a.integrity,['已核查','待核实','严重风险'],'诚信核查');
  if (a.integrity==='严重风险') {
    required(a.riskEvidence,'风险依据');
    choice(a.riskUse,['当作有效证据','专门讨论事件','影响待核'],'风险用途');
  }
  if (a.authenticity==='错误' || a.style==='错误' || ['不支持','部分支持'].includes(a.match) || (a.integrity==='严重风险' && a.riskUse==='当作有效证据')) return '需要修改';
  if (a.authenticity==='待核实' || a.match==='证据不足' || a.style==='待核实' || a.integrity==='待核实' || (a.integrity==='严重风险' && a.riskUse==='影响待核')) return '人工复核';
  return '引用规范';
}
export function reviewRow(row, journals) {
  const a=row.audit;
  if (!a) {
    const legacy = row.journalRating;
    if (legacy) {
      choice(legacy.grade,['1','2','3','4','4*','未收录','待核实','不适用'],'旧版 AJG 等级');
      if (legacy.grade!=='不适用') required(legacy.evidence,'旧版 AJG 证据');
      if (!['不适用','待核实'].includes(legacy.grade)) required(legacy.edition,'旧版 AJG 版次');
    }
    return row;
  }
  for (const key of ['workId','version','use','ageAdvice','integrityEvidence']) required(a[key],key);
  if (a.journalId && !journals.has(a.journalId)) throw Error('未知期刊 ID：'+a.journalId);
  if (!a.journalId) required(a.nonJournalReason,'非期刊说明');
  if (a.exemption) required(a.exemption,'E 豁免依据');
  if (a.replacement) {
    for (const k of ['work','publication','locator','phrase','claim','conditions','method','screening']) required(a.replacement[k],k);
    if (a.replacement.fullTextVerified!==true) throw Error('替代文献缺少已核对的全文');
  }
  if ((row.evidence?.action ?? row.revision)?.startsWith('替换引用') && !a.replacement) throw Error('确定替换须提供证据，未找到时写补证据或收窄表述');
  const judgment=contentJudgment(a);
  if (row.judgment!==judgment) throw Error('引用判定与证据不一致，请核对人工记录：'+row.location);
  return row;
}
export function ratingRows(index) {
  return [...index.values()].flatMap(j=>j.ratings.map(r=>({
    journal:[...new Set([j.id,j.title,j.identifiers,j.publisher])].join('｜'),identity:[j.identityEvidence,j.history].join('｜'),
    system:[...new Set([r.system,r.edition,r.period])].join('｜'),result:[r.status,r.status === '已核实' ? r.value : null,r.category].filter(Boolean).join('｜'),
    evidence:[r.sourceType,r.source,r.match,r.evidence,r.checked].filter(Boolean).join('｜'),
    quality:j.quality+'｜'+j.qualityReason
  })));
}

// Candidate lookup within one edition of a directory, never across editions.
// Collector must establish applicable title dates before supplying historical names.
export function identifyJournal(identity, directory) {
  const cleanId = s => s.replace(/[\s-]/g,'').toUpperCase();
  const cleanTitle = s => s.normalize('NFKC').toLowerCase().replace(/&/g,' and ').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
  const identifiers = new Set((identity.issns ?? []).map(cleanId).filter(s=>/^\d{7}[\dX]$/.test(s)));
  const titles = new Set([identity.title,...(identity.confirmedTitles ?? [])].filter(Boolean).map(cleanTitle));
  const byId = directory.filter(r=>(r.issns ?? []).some(s=>identifiers.has(cleanId(s))));
  const byTitle = directory.filter(r=>titles.has(cleanTitle(r.title)));
  if (byId.length===1 && !identity.historyUnresolved && (!byTitle.length || byTitle.includes(byId[0]))) {
    return {status:'已核实',method:'ISSN/eISSN',record:byId[0]};
  }
  if (!byId.length && byTitle.length===1 && !identity.historyUnresolved && identity.titleEvidence &&
      !(identifiers.size && byTitle[0].issns?.length)) {
    return {status:'已核实',method:'经独立排歧的正式刊名',record:byTitle[0]};
  }
  return {status:byId.length || byTitle.length || identity.historyUnresolved ? '身份待确认' : '待核查'};
}
