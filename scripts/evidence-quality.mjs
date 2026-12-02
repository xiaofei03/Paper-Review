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
// Reject stock phrases as complete answers, while allowing them inside specific explanations.
const stock = /^(?:(?:作者|本研究|研究|文献|论文)?(?:采用回归分析|使用企业数据|结果显著|存在局限|采用实证分析|有显著影响|已核查|已核实|无问题|无异议|一致|见正文|待补充|内容略|未说明|不适用|略|无)|TODO|TBD|N\/A|checked|no issues)$/iu;
function substantive(text, label){
 if(typeof text !== 'string' || !text.trim() ||
    text.trim().split(/[。；，、：:;,.!！\n]+/u).filter(Boolean).every(part=>stock.test(part.trim())))
  throw Error('缺少实质内容：'+label);
}
function anchor(text){
 substantive(text,'原文定位');
 if(/^(?:(?:本地)?(?:PDF)?\s*)?(?:第?[\d\s、,，–—至-]+页?|(?:pp?\.?|pages?)\s*[\d–-]+)[。.]?$/iu.test(text.trim()) || /^(?:第?\d+页[，,、：:\s]*)?(?:见)?(?:正文|原文|全文|该文献|论文)(?:中)?[。.]?$/u.test(text.trim()) || keywordLocator(text))
  throw Error('需要原文内容对应的章节、表列、公式或段落线索');
}
function studyEvidence(work, preliminary){
 const needed=['design','result'];
 if(['实证','实验'].includes(work.studyType)) needed.push('sample','measurement');
 if(!Array.isArray(work.studyEvidence)) throw Error('缺少研究证据记录');
 for(const [i,item] of work.studyEvidence.entries()){
  if(item.finding && work.studyEvidence.slice(0,i).some(other=>other.role!==item.role && other.finding===item.finding && other.locator===item.locator))
   throw Error('不同证据项目重复登记相同发现与定位');
 }
 for(const role of needed){
  const items=work.studyEvidence.filter(item=>item.role===role);
  if(!items.length) throw Error('缺少研究证据：'+role);
  for(const item of items){
   if(item.unavailable){
    if(item.finding || item.locator) throw Error('未核信息不能同时登记为已核发现');
    substantive(item.unavailable,'原文未披露的项目与原因');
    anchor(item.checked);
   }else{
    substantive(item.finding,'研究证据 '+role);
    anchor(item.locator);
   }
  }
 }
 if(!work.studyEvidence.some(item=>item.role==='design'&&item.finding) ||
    !work.studyEvidence.some(item=>item.role==='result'&&item.finding))
  throw Error('尚不能说明研究如何开展及实际产出，不能认定完成全文精读');
 if(!preliminary){
  const review=work.dossierReview;
  if(review?.decision!=='通过'||!['独立上下文','独立轮次'].includes(review.mode)||
     !Array.isArray(review.checks)||!review.checks.length) throw Error('缺独立文献理解复审');
  substantive(review.executor,'复读任务执行者');
  for(const check of review.checks){anchor(check.locator);substantive(check.finding,'复读原文后的理解与核查');}
 }
}
const dimensionKinds=['比较轴','证据性质','变量测量','研究对象','结果变量','成立条件','机制','其他'];
// Only flag contradictions between explicitly recorded, non-overlapping categories.
// Comparisons expressed in free text still require the blind source reader.
const conceptGroups=[
 ['程度','时间','事件','组间差异'],['理论命题','实证结果','描述性结果','相关关系','因果效应']
];
function incompatibleCategory(dimension){
 return conceptGroups.some(group=>group.includes(dimension.claim)&&group.includes(dimension.source)&&
   dimension.claim!==dimension.source);
}
export function checkComparison(match){
 if(match.support==='暂时无法核实') return;
 const c=match.comparison;
 if(!c || !Array.isArray(c.dimensions) || !c.dimensions.length) throw Error('缺论断与研究的实质比较');
 for(const name of ['sourceRelation','scope','reason']) substantive(c[name],name);
 for(const d of c.dimensions){
  if(!dimensionKinds.includes(d.aspect)||!['一致','不影响','实质差异'].includes(d.impact)) throw Error('未知对照维度或差异');
  for(const name of ['claim','source','explanation']) substantive(d[name],d.aspect+' '+name);
  if(d.impact==='一致'&&incompatibleCategory(d)) throw Error('所记录的具体比较类别不同，需说明差异');
  if(d.impact==='实质差异'&&['直接支持','理论支持','间接支持'].includes(match.support)) throw Error('实质差异与支持类型冲突');
 }
 anchor(match.locator);
 substantive(match.evidence,'原文具体证据');
}
export function checkDossier(w,{preliminary=false}={}){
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
 studyEvidence(w,preliminary);
 for(const [i,s] of w.sections.entries()){
  substantive(s.text,s.heading);
  anchor(s.locator);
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
  checkComparison(m);
  if(row.judgment==='引用规范'&&support.indexOf(m.support)>=3) throw Error('未充分支持的分句不能判引用规范');
  if(work.status!=='已充分阅读'&&m.support!=='暂时无法核实') throw Error('未完成精读不能作出内容匹配判断');
 }
 const rr=row.reverseReview;
 if(!rr || !['引用规范','需要修改','人工复核'].includes(rr.decision)) throw Error('缺少独立反审结论');
 if(typeof rr.disputed!=='boolean'||!['独立上下文','独立轮次'].includes(rr.mode)||!Array.isArray(rr.assessments)||!rr.assessments.length)
  throw Error('缺反审时独立形成的原文匹配记录');
 substantive(rr.executor,'反审执行者');
 for(const a of rr.assessments){
  substantive(a.claim,'独立反审所读分句');substantive(a.evidence,'独立反审原文依据');
  if(!support.includes(a.support)) throw Error('独立反审支持类型无效');
  if(a.support==='暂时无法核实') substantive(a.locator,'受限资料线索'); else anchor(a.locator);
 }
 const disagreement=rr.disputed||rr.assessments.length!==matches.length||
   rr.assessments.some((a,i)=>a.support!==matches[i]?.support);
 substantive(rr.challenge,'反审所质疑的具体论断');substantive(rr.reason,'反审依据');
 if(disagreement || rr.decision!==row.judgment || row.resolution){
  const res=row.resolution;
  if(res?.decision!==row.judgment) throw Error('存在分歧，须记录回到原文后的处置');
  anchor(res.locator);substantive(res.evidence,'分歧复对证据');substantive(res.reason,'分歧处理理由');
 }
 if(Object.values(row.evidence??{}).some(text=>echoes(row.core,text)))throw Error('核查证据机械重复核心内容');
 if(work.sections.some(s=>[row.core,...Object.values(row.evidence??{})].some(v=>echoes(s.text,v))))throw Error('文献详解复制了引文记录');
}
