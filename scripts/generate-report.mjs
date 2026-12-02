import {checkDossier,checkClaimReview,checkComparison} from './evidence-quality.mjs';
import {readFile,writeFile} from 'node:fs/promises';
import {dirname,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {citationCells,citationHeaders} from './citation-display.mjs';
import {reviewRow,journalIndex,ratingRows} from './journal-audit.mjs';

const titles=['引用复核','引文格式','文献补引','文稿校审','期刊评级'];
const headers=[[...citationHeaders,'文献研究详解'],['序号','参考文献','规范性判断','修改建议'],
 ['序号','稿件位置','论文原文','补引理由','推荐文献','引用证据及建议'],
 ['序号','稿件位置','问题类别','论文原文','问题及判定依据','建议修正'],
 ['序号','期刊 ID 与身份','身份来源与沿革','体系、版本与时期','状态、等级及学科','来源、匹配与日期','内部质量与建议']];
function string(value,label){
 if(typeof value!=='string'||!value.trim()) throw Error('缺少 '+label);
 return value;
}
function key(value){
 const id=string(value,'workId').trim().replace(/^https?:\/\/(?:dx\.)?doi\.org\/|^doi:\s*/i,'');
 return id.startsWith('10.')?id.toLowerCase():id;
}
export async function validateWork(item,base,{strict=true,preliminary=false}={}){
  const id=key(item.workId);
  const {title,status,sections=[],reason='',url=''}=item;
  string(title,'文献题名');
  if(!['已充分阅读','缺本地全文','全文不可用','待充分阅读'].includes(status)) throw Error('无效全文状态 '+id);
  if(!Array.isArray(sections)) throw Error('研究详解须为数组');
  if(status==='已充分阅读'||status==='待充分阅读'){
   const bytes=await readFile(resolve(base,string(item.pdf,'本地 PDF')));
   if(!bytes.subarray(0,1024).includes('%PDF-')||!bytes.subarray(-2048).includes('%%EOF')||
      createHash('sha256').update(bytes).digest('hex')!==item.sha256) throw Error('PDF 文件或指纹不匹配 '+id);
  }
  if(status==='已充分阅读'){
   for(const n of ['version','identity','readCoverage']) string(item[n],n);
   if(!sections.length) throw Error('缺少带定位的研究详解');
   for(const s of sections) for(const n of ['heading','text','locator']) string(s[n],n);
  }else{
   string(reason,'待核原因');if(sections.length) throw Error('缺全文或未充分阅读时禁止撰写研究详解');
  }
  if(url&&!/^https?:\/\//i.test(url)) throw Error('无效文献链接');
  if(strict) checkDossier(item,{preliminary});
  return {id,title,status,reason,url,limitations:item.limitations??[],readingStatus:item.readingStatus,availability:item.availability,studyType:item.studyType,version:item.version,readCoverage:item.readCoverage,identity:item.identity,sections};
}
export function reportMode(data,{historical=false}={}){
 if(historical && [undefined,1,2].includes(data.reviewVersion)) return 'historical';
 if(!historical && data.reviewVersion===3) return 'formal';
 throw Error(historical?'历史重导仅接收旧版结构化数据':'正式复核必须使用 reviewVersion 3，旧数据请显式使用 --historical');
}
export async function build(data,base,options={}){
 const mode=reportMode(data,options);
 const strict=mode==='formal';
 for(const name of ['citations','references','suggestions','issues','journals','works'])
  if(!Array.isArray(data[name])) throw Error('缺少数组 '+name);
 const report=data.report;
 for(const name of ['title','scope','date']) string(report?.[name],name);
 const oldTitles=['引用复核','参考文献格式复核','建议补引','格式排版与书写复核','期刊评级库'];
 const coverage=titles.map((title,i)=>string(report.coverage?.[title]??report.coverage?.[oldTitles[i]],title+'检查范围与完成状态'));
 const journals=journalIndex(data.journals), works=new Map();
 const candidates=data.candidateWorks??[];
 if(!Array.isArray(candidates)) throw Error('candidateWorks 必须为数组');
 for(const item of [...data.works,...candidates]){
  const work=await validateWork(item,base,{strict});
  if(works.has(work.id)) throw Error('重复文献 '+work.id);
  works.set(work.id,work);
 }
 const citedIds=new Set(data.works.map(w=>key(w.workId)));
 function requireRead(id){
  if(works.get(key(id))?.status!=='已充分阅读') throw Error('推荐来源缺已充分阅读的本地 PDF');
 }
 for(const row of data.suggestions){
  if(row.recommendation!=='暂无合适文献'){
   if(!Array.isArray(row.workIds)||!row.workIds.length) throw Error('补引推荐须关联本地全文');
   row.workIds.forEach(requireRead);
   if(strict){
    const matches=row.sourceMatches;
    const ids=new Set(row.workIds.map(key));
    if(!Array.isArray(matches)||ids.size!==row.workIds.length||matches.length!==ids.size) throw Error('每篇推荐须有论断与证据匹配');
    for(const m of matches){
     if(!ids.delete(key(m.workId))||!['直接支持','理论支持','间接支持'].includes(m.support))throw Error('推荐来源与论断匹配不一致');
     for(const n of ['claim','evidence','locator'])string(m[n],n);
     checkComparison(m);
    }
   }
  }
 }
 const used=new Set(), docCounts=new Map();
 const citations=data.citations.map((row,i)=>{
  const id=key(row.audit?.workId??row.workId), work=works.get(id);
  if(!work||!citedIds.has(id)) throw Error('引文未关联文献 '+id);
  if(work.status!=='已充分阅读'){
   if(row.judgment==='引用规范'||(row.judgment==='需要修改'&&row.audit?.style!=='错误'&&row.audit?.authenticity!=='错误')) throw Error('缺全文证据不能作内容判定 '+id);
   if(row.core!=='暂无法核实') throw Error('未充分阅读时核心内容须填暂无法核实');
  }
  if(strict){
   if(row.workId && row.audit?.workId && key(row.workId)!==id) throw Error('审核与正文引用来源冲突');
   if(!row.audit?.workId) throw Error('正式引用缺原始审核依据');
   checkClaimReview(row,work);
  }
  if(row.audit?.replacement) requireRead(row.audit.replacement.workId);
  used.add(id);
  return [...citationCells(reviewRow(row,journals),i+1,journals),id];
 });
 if(used.size!==citedIds.size) throw Error('存在未关联的文献记录');
 const refs=data.references.map(r=>{
  const doc=string(r.document,'稿件名');docCounts.set(doc,(docCounts.get(doc)||0)+1);
  if(!['格式规范','需要修改','人工复核'].includes(r.judgment)||((r.judgment==='格式规范')!==(r.revision==='无'))) throw Error('书目判断或建议无效');
  return [doc+' · '+docCounts.get(doc),string(r.reference,'书目'),r.judgment,string(r.revision,'建议')];
 });
 function rows(items,fields){return items.map((r,i)=>[i+1,...fields.map(f=>string(r[f],f))]);}
 for(const r of [...data.suggestions,...data.issues]) if(!/^P[12]\b/u.test(r.basis)) throw Error('仅输出 P1/P2');
 const categories=['英文语法','拼写与笔误','术语一致性','数字与统计符号','学术书写规范','图表及交叉引用','页面排版'];
 for(const issue of data.issues) if(!categories.includes(issue.category)) throw Error('未知问题类别 '+issue.category);
 const tables=[citations,refs,rows(data.suggestions,['location','original','basis','recommendation','evidence']),
 rows(data.issues,['location','category','observed','basis','correction']),rows(ratingRows(journals),['journal','identity','system','result','evidence','quality'])];
 const ratingSources = [...new Map([...journals.values()].flatMap(j => j.ratings)
  .filter(r => r.sourceType === "官方" && /^https?:\/\//i.test(r.source))
  .map(r => [JSON.stringify([r.system,r.edition,r.source]), {system:r.system,edition:r.edition,url:r.source}])).values()];
 return {ratingSources,reviewVersion:data.reviewVersion??1,mode,claimReviews:data.citations.map(r=>({matches:r.claimMatches,reverse:r.reverseReview,resolution:r.resolution})),report:{...report,coverage:Object.fromEntries(titles.map((title,i)=>[title,coverage[i]]))},titles,headers,coverage,tables,works:[...works.values()].filter(w=>citedIds.has(w.id)),audit:data.citations.map(r=>r.audit??null)};
}
export async function generate(input,output,options={}){
 const model=await build(JSON.parse(await readFile(input,'utf8')),dirname(resolve(input)),options);
 const template=await readFile(new URL('../assets/review_template.html',import.meta.url),'utf8');
 const token='__REVIEW_JSON__';
 if(template.split(token).length!==2) throw Error('模板数据入口异常');
 const json=JSON.stringify(model).replaceAll('<','\\u003c');
 await writeFile(output,template.replace(token,()=>json),{flag:'wx'});
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const args=process.argv.slice(2);
 const historical=args[0]==='--historical';
 if(historical) args.shift();
 if(!args[0]||args.length>2) throw Error('用法：node generate-report.mjs [--historical] rows.json [输出.html]');
 await generate(args[0],args[1]||(historical?'历史复核记录.html':'论文综合复核报告.html'),{historical});
}
