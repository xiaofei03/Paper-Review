// Structural contradictions and copying can be detected here. The reviewer checks meaning against the PDF.
const normalized = text => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
export function echoes(a,b){
 if(typeof a!=='string'||typeof b!=='string') return false;
 const [short,long]=[normalized(a),normalized(b)].sort((x,y)=>x.length-y.length);
 if(!short) return false;
 if(short===long) return true;
 if(short.length<16) return false;
 if(long.includes(short)) return true;
 const grams=new Set(Array.from({length:short.length-3},(_,i)=>short.slice(i,i+4)));
 const longer=new Set(Array.from({length:long.length-3},(_,i)=>long.slice(i,i+4)));
 return short.length/long.length>0.75 && [...grams].filter(g=>longer.has(g)).length/grams.size>=0.86;
}
const depths={
 '完整本地PDF':['已完成全文精读','已阅读相关章节','存在阅读限制'],
 '部分正文':['仅获取部分正文','存在阅读限制'], '仅摘要':['仅获取摘要'],
 '无可靠原文':['尚未获取可靠原文'], '不可读':['存在阅读限制']
};
function keywordLocator(value){
 return /(?:可检索|关键词|搜索词)\s*[:：“"]?\s*[^。，；]{1,65}[”"]?$/u.test(value)
  && !/(?:表\s*[A-Z]?\d|图\s*[A-Z]?\d|公式\s*\d|Table\s+\d|Figure\s+\d|Equation\s+\d)/iu.test(value);
}
export function checkDossier(w){
 if(!Object.hasOwn(depths,w.availability)||!depths[w.availability].includes(w.readingStatus))
  throw Error('全文可得性与阅读进度不一致');
 const full=w.readingStatus==='已完成全文精读';
 if(full!==(w.status==='已充分阅读')||(w.availability==='完整本地PDF')!==['已充分阅读','待充分阅读'].includes(w.status))
  throw Error('阅读状态与原文条件冲突');
 if(!full) return;
 const types=['实证','实验','案例','综述','理论','方法说明','研究报告','政策文件','新闻'];
 if(!types.includes(w.studyType)) throw Error('缺少或无法识别的研究类型');
 if(/(?:仅|只|已核与所引论断有关的).{0,10}(?:相关段落|引文段落|理论、方法或结果段)/u.test(w.readCoverage))throw Error('局部阅读与全文精读状态冲突');
 if(w.sections.every(s=>keywordLocator(s.locator)))throw Error('详情仅以关键词定位，缺少方法与发现的证据锚点');
 const required=['question','method','findings','boundary'];
 if(['实证','实验','案例','综述','理论'].includes(w.studyType)) required.push('analysis','theory','material');
 const kinds=w.sections.map(s=>s.kind);
 if(required.some(k=>!kinds.includes(k))) throw Error('独立详解缺少适用的分析模块');
 for(const [i,s] of w.sections.entries()){
  if(/(?:主稿|补充材料|稿件).{0,55}(?:¶|第\s*\d+\s*[段句])|¶\s*\d+/u.test(s.heading))throw Error('稿件位置不能充当独立研究模块');
  if(!s.kind?.trim()||/^(原文|全文|见原文|关键词|摘要)$/u.test(s.locator.trim()))throw Error('缺少具体的原文定位');
  if(w.sections.slice(0,i).some(other=>echoes(other.text,s.text)))throw Error('不同研究模块重复使用相同分析');
 }
}
export function checkClaimReview(row,work){
 const matches=row.claimMatches;
 if(!Array.isArray(matches)||!matches.length) throw Error('缺少逐论断证据匹配');
 const support=['直接支持','理论支持','间接支持','部分支持','不支持','与原文矛盾','暂时无法核实'];
 for(const m of matches){
  if(![m.claim,m.evidence,m.locator].every(v=>typeof v==='string'&&v.trim())||!support.includes(m.support))
   throw Error('论断证据匹配不完整');
  if(row.judgment==='引用规范'&&support.indexOf(m.support)>=3) throw Error('未充分支持的分句不能判引用规范');
  if(work.status!=='已充分阅读'&&m.support!=='暂时无法核实') throw Error('未完成精读不能作出内容匹配判断');
 }
 const rr=row.reverseReview;
 if(!rr?.challenge?.trim()||!rr.reason?.trim()||rr.decision!==row.judgment)throw Error('缺少与最终判断对应的反向审查');
 if(Object.values(row.evidence??{}).some(text=>echoes(row.core,text)))throw Error('核查证据机械重复核心内容');
 if(work.sections.some(s=>[row.core,...Object.values(row.evidence??{})].some(v=>echoes(s.text,v))))throw Error('文献详解复制了引文记录');
}
