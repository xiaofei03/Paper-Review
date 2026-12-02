import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,writeFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from '../scripts/generate-report.mjs';
const base=fileURLToPath(new URL('../examples/',import.meta.url));
const source=JSON.parse(await readFile(join(base,'report.json')));
const corruptions={
 '字段齐全但全是套话': d=>d.works[0].sections.forEach((x,i)=>x.text=['采用回归分析','使用企业数据','结果显著','存在局限'][i%4]),
 '同一发现冒充变量、方法和结果':d=>{const fields=d.works[0].studyEvidence;for(const item of fields)Object.assign(item,{finding:fields[0].finding,locator:fields[0].locator});},
 '页码配见正文仍无实质锚点':d=>d.works[0].studyEvidence[0].locator='第2页，见正文',
 '研究设计没有原文依据': d=>d.works[0].studyEvidence.find(x=>x.role==='design').locator='第2页',
 '把时间比较填成程度直接支持': d=>Object.assign(d.citations[0].claimMatches[0].comparison.dimensions[0],{aspect:'比较轴',claim:'程度',source:'时间',impact:'一致'}),
 '将理论命题冒充实证':d=>Object.assign(d.citations[0].claimMatches[0].comparison.dimensions[0],{aspect:'证据性质',claim:'实证结果',source:'理论命题',impact:'一致'}),
 '批量设置为规范会与原文缺件、证据差异矛盾':d=>d.citations.forEach(r=>{r.judgment=r.reverseReview.decision='引用规范';r.claimMatches[0].support='直接支持'}),
 '虚填反审':d=>Object.assign(d.citations[0].reverseReview,{challenge:'已核查',reason:'无问题'}),
 '把引用说明拼起来当成详解':d=>d.works[0].sections[0].text=d.citations[0].core+'。'+d.citations[1].core,
 '删版本号以关闭严格校验':d=>delete d.reviewVersion,
 '旧版协议伪作正式报告':d=>d.reviewVersion=2,
 '缺理解复审证据':d=>d.works[0].dossierReview.checks=[],
 '用含糊缺失说明替代核查':d=>d.works[0].studyEvidence[0]={role:'sample',unavailable:'不适用',checked:'见正文'}
};
for(const [label,change] of Object.entries(corruptions))test(label,async()=>{
 const d=structuredClone(source);change(d);await assert.rejects(build(d,base));
});
test('未知项目附查阅依据，保留诚实限制',async()=>{
 const d=structuredClone(source);
 d.works[0].studyEvidence[0]={role:'sample',unavailable:'本文未报告读者的招募地区。',checked:'第 3 页 Methods 中的分组说明'};
 assert.equal((await build(d,base)).mode,'formal');
});
test('Excel 正式入口先于导出拒绝无版本数组',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'review-xlsx-'));const input=join(dir,'old.json');
 await writeFile(input,JSON.stringify({citations:[],references:[]}));
 const child=spawnSync(process.execPath,[fileURLToPath(new URL('../scripts/export.mjs',import.meta.url)),input,join(dir,'old.xlsx')],{encoding:'utf8'});
 assert.notEqual(child.status,0);assert.match(child.stderr,/正式复核必须/);
});
test('缺审核记录或缺反审原始记录时正式生成器拒绝',async()=>{
 for(const change of [r=>delete r.audit,r=>delete r.reverseReview.assessments]){
  const d=structuredClone(source);change(d.citations[0]);await assert.rejects(build(d,base));
 }
});
test('确实支持的两条可以全部规范',async()=>{
 const d=structuredClone(source);
 d.citations=[d.citations[0],d.citations[2]];d.works=d.works.slice(0,2);
 assert.deepEqual((await build(d,base)).tables[0].map(r=>r[4]),['引用规范','引用规范']);
});
