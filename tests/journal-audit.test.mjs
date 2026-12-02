import {test} from 'node:test';
import assert from 'node:assert/strict';
import {journalIndex,reviewRow,ratingRows} from '../scripts/journal-audit.mjs';
const check={system:'AJG',edition:'模拟版',period:'当前',source:'https://example.org/demo-directory',checked:'2026-12-01',evidence:'模拟核查记录',status:'待核查'};
function journal(title,ratings=[check],extra={}) {
  return {id:title,title,identifiers:'模拟 ISSN',publisher:'模拟出版社',identityEvidence:'模拟出版登记',history:'已按发表时刊名检查',quality:'U',qualityReason:'证据有限',ratings,...extra};
}
function row(id, use='实证', audit={},judgment='引用规范') {
  return {judgment,revision:judgment==='需要修改'?'更改表达，限定主张。':'保留。',audit:{workId:'模拟文献',version:'已核实刊版',authenticity:'已核实',match:'直接支持',style:'合规',integrity:'已核查',integrityEvidence:'模拟刊版声明',journalId:id,use,ageAdvice:'保留',...audit}};
}
const verified=(system,value)=>({...check,system,value,status:'已核实',sourceType:'官方',match:'模拟 ISSN 精确匹配'});
function evaluate(j,r){return reviewRow(r,journalIndex([j]));}
test('1 Duchek：合并沿革与原始理论',()=>{
 const j=journal('Business Research',[{...check,status:'身份待确认'}],{history:'查原刊和合并记录；后继刊评级不继承'});
 const r=evaluate(j,row(j.id,'理论',{exemption:'本处引用原始理论框架'}));
 assert.equal(r.judgment,'引用规范');assert.match(ratingRows(journalIndex([j]))[0].identity,/后继刊/);
});
test('2 Frendy：AJG 1 单独不足以判 C',()=>{
 const j=journal('Meditari Accountancy Research',[verified('AJG','1'),{...check,system:'ABDC'}]);
 assert.equal(evaluate(j,row(j.id)).judgment,'引用规范');assert.throws(()=>journalIndex([{...j,quality:'C'}]),/不足/);
});
test('3 Koch & Denner：沿革和索引待核',()=>{
 const j=journal('Journal of Sustainable Business',[{...check,system:'WoS',status:'身份待确认'}]);
 assert.equal(evaluate(j,row(j.id)).judgment,'引用规范');assert.equal(j.quality,'U');
});
test('4 MacKinnon：一般中介方法与非线性分句分开',()=>{
 const j=journal('Psychological Methods');const method={exemption:'用于原始路径检验',ageAdvice:'豁免'};
 assert.equal(evaluate(j,row(j.id,'方法',method)).judgment,'引用规范');
 assert.equal(evaluate(j,row(j.id,'方法',{...method,match:'部分支持'},'需要修改')).judgment,'需要修改');
});
test('5 Cameron；Rosenbaum & Rubin：刊版与工作稿',()=>{
 for(const id of ['Cameron 2011','Rosenbaum & Rubin 1983']){
 const j=journal(id);const r=row(id,'方法',{exemption:'实际采用的原始估计方法'});assert.equal(evaluate(j,r).judgment,'引用规范');
 r.audit.version='只有工作稿，正式刊版待核';r.audit.authenticity='待核实';r.judgment='人工复核';assert.equal(evaluate(j,r).judgment,'人工复核');}
});
test('6 Yao；An & Wu：保留实际采用的词典和算法',()=>{
 for(const id of ['Yao 2024','An & Wu 2025']){const j=journal(id);
 const r=evaluate(j,row(id,'原始测量',{exemption:'实际采用的中文原始方法'}));assert.equal(r.judgment,'引用规范');assert.equal(r.audit.replacement,undefined);}
});
test('7 官方访问受限不能确认未收录',()=>{
 const j=journal('demo',[{...check,status:'访问受限'}]);assert.equal(evaluate(j,row(j.id)).judgment,'引用规范');
 assert.match(ratingRows(journalIndex([j]))[0].result,/访问受限/);
 assert.throws(()=>journalIndex([journal('demo',[{...check,status:'官方目录未收录'}])]),/完整官方目录/);
});
test('8 顶刊不支持分句；替换须有直接全文证据',()=>{
 const j=journal('demo',[verified('AJG','4*')]);const r=row(j.id,'实证',{match:'不支持'},'需要修改');
 assert.equal(evaluate(j,r).judgment,'需要修改');r.revision='替换引用：某论文';assert.throws(()=>evaluate(j,r),/替换/);
 r.audit.replacement={work:'备选'};assert.throws(()=>evaluate(j,r),/缺少/);
});
test('9 两个体系保留各自等级',()=>{
 const j=journal('demo',[verified('AJG','1'),verified('ABDC','A')]);assert.deepEqual(ratingRows(journalIndex([j])).map(r=>r.result),['已核实｜1','已核实｜A']);
 assert.equal(evaluate(j,row(j.id)).judgment,'引用规范');
});
test('10 共享期刊记录，逐句判定',()=>{
 const j=journal('demo');const map=journalIndex([j]);
 const rows=[row(j.id),row(j.id,'实证',{match:'不支持'},'需要修改')];
 assert.deepEqual(rows.map(r=>reviewRow(r,map).judgment),['引用规范','需要修改']);assert.equal(map.size,1);
});
test('兼容旧记录；拒绝内容矛盾；撤稿用途单独判断',()=>{
 for (const grade of ['1','未收录','待核实'])assert.equal(reviewRow({judgment:'引用规范',journalRating:{grade,evidence:'历史记录',edition:'模拟版'}},new Map()).judgment,'引用规范');
 const j=journal('demo');assert.throws(()=>evaluate(j,row(j.id,'实证',{authenticity:'待核实'})),/不一致/);
 for (const [riskUse,expected] of [['当作有效证据','需要修改'],['专门讨论事件','引用规范'],['影响待核','人工复核']])
 assert.equal(evaluate(j,row(j.id,'实证',{integrity:'严重风险',riskEvidence:'模拟撤稿通知',riskUse},expected)).judgment,expected);
});
test('同版冲突、多个学科、第三方和官方缺录',()=>{
 const r=verified('JCR','Q1');r.category='甲';const other={...r,value:'Q3',category:'乙'};
 assert.equal(ratingRows(journalIndex([journal('demo',[r,other])])).length,2);
 assert.throws(()=>journalIndex([journal('demo',[r,{...other,category:'甲'}])]),/冲突/);
 assert.throws(()=>journalIndex([journal('demo',[{...r,sourceType:'第三方'}])]),/第三方/);
 const absent={...check,sourceType:'官方',complete:true,identifiersChecked:true,historyChecked:true,status:'官方目录未收录'};
 assert.equal(evaluate(journal('demo',[absent]),row('demo')).judgment,'引用规范');
});
test('身份检索：ISSN 优先、同名冲突与沿革待核',async()=>{
 const {identifyJournal}=await import('../scripts/journal-audit.mjs');
 const dir=[{title:'Former Journal',issns:['1234-567X']},{title:'Successor',issns:['1234-5688']}];
 assert.equal(identifyJournal({title:'Former Journal',issns:['1234567x']},dir).record,dir[0]);
 assert.equal(identifyJournal({title:'Successor',issns:['1234-567X']},dir).status,'身份待确认');
 assert.equal(identifyJournal({title:'Former Journal',issns:['1234-567X'],historyUnresolved:true},dir).status,'身份待确认');
 assert.equal(identifyJournal({title:'Former',issns:[]},dir).status,'待核查');
 assert.equal(identifyJournal({title:'Former Journal',titleEvidence:'同刊独立登记记录'},dir).record,dir[0]);
});
test('国际评级分别验证来源、类别和受限状态',()=>{
 const official=verified('Scopus CiteScore','Q2');
 const index=r=>journalIndex([journal('demo',[r])]);
 assert.throws(()=>index(official),/学科/);
 assert.throws(()=>index({...official,category:'Finance',sourceType:'出版社注明指标来源'}),/第三方/);
 assert.throws(()=>index({...official,category:'Finance',source:'个人目录.xlsx'}),/URL/);
 assert.throws(()=>index({...check,system:'学校期刊分级'}),/独立/);
 assert.equal(ratingRows(index({...check,status:'访问受限',value:'Q1'}))[0].result,'访问受限');
});
