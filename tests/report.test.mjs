import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {build,generate} from '../scripts/generate-report.mjs';
const base=fileURLToPath(new URL('../examples/',import.meta.url));
const source=JSON.parse(await readFile(join(base,'report.json')));
test('逐处判断、独立详解和六页数量',async()=>{
 const m=await build(source,base);
 assert.equal(m.titles.length+1,6);assert.equal(m.tables[0][0][6],m.tables[0][1][6]);
 assert.notEqual(m.tables[0][0][4],m.tables[0][1][4]);assert.equal(m.works.length,3);
 assert.equal(m.works[2].sections.length,0);
});
for(const [title,change] of Object.entries({
 '缺件附带解读':d=>d.works[2].sections=d.works[0].sections,
 '缺件仍写核心内容':d=>d.citations.at(-1).core='据摘要推测',
 '未读完就判通过':d=>Object.assign(d.works[0],{status:'待充分阅读',sections:[],reason:'未读结果'}),
 '指纹不一致':d=>d.works[0].sha256='0',
 '本地文件不存在':d=>d.works[0].pdf='does-not-exist.pdf',
 '重复文献':d=>d.works.push(d.works[0]),
 '孤立引用':d=>d.citations.at(-1).workId='unknown',
 '补引推荐缺本地证据':d=>Object.assign(d.suggestions[0],{recommendation:'缺件示例',workIds:['demo:missing']})
}))test(title,async()=>{const d=structuredClone(source);change(d);await assert.rejects(build(d,base));});
test('安全嵌入及空清单',async()=>{
 const d=structuredClone(source);
 for(const k of ['works','references','citations','journals','issues','suggestions'])d[k]=[];
 d.report.title='</script><script>throw Error(1)</script> $&';
 const dir=await mkdtemp(join(tmpdir(),'review-test-'));const input=join(dir,'in.json'),out=join(dir,'out.html');
 await writeFile(input,JSON.stringify(d));await generate(input,out);
 const html=await readFile(out,'utf8');assert.ok(!html.includes(d.report.title));
 const m=JSON.parse(html.match(/id="data" type="application\/json">([\s\S]*?)<\/script>/)[1]);
 assert.equal(m.report.title,d.report.title);assert.deepEqual(m.tables.map(t=>t.length),[0,0,0,0,0]);
});

for(const [label,mutate] of Object.entries({
 '稿件位置伪装成研究模块': d=>d.works[0].sections[0].heading='主稿 · Introduction · ¶8 · 第1句',
 '关键词代替全文定位': d=>d.works[0].sections.forEach(s=>s.locator='本地 PDF 第 2 页，可检索 “product innovation”'),
 '无效研究类型绕过门槛': d=>d.works[0].studyType='新类型',
 '未说明研究方法': d=>d.works[0].sections=d.works[0].sections.filter(s=>s.kind!=='method'),
 '核查依据复制带前缀的核心内容': d=>d.citations[0].evidence.support='对应本处原句的依据：'+d.citations[0].core,
 '伪称局部阅读为精读': d=>d.works[0].readCoverage='已核与所引论断有关的理论、方法或结果段；PDF 共26页。',
 '论断仅部分支持仍判规范': d=>d.citations[0].claimMatches[0].support='部分支持',
 '缺反向审查': d=>delete d.citations[0].reverseReview,
 '推荐仅有全文没有匹配论断': d=>Object.assign(d.suggestions[0],{recommendation:'Lin',workIds:[d.works[0].workId]}),
}))test(label,async()=>{const d=structuredClone(source);mutate(d);await assert.rejects(build(d,base))});
test('理论支持合理保留及旧记录显式标识',async()=>{
 const d=structuredClone(source);d.citations[0].claimMatches[0].support=d.citations[0].reverseReview.assessments[0].support='理论支持';
 assert.equal((await build(d,base)).tables[0][0][4],'引用规范');
 delete d.reviewVersion;delete d.citations[0].claimMatches;
 await assert.rejects(build(d,base),/正式复核/);
 assert.equal((await build(d,base,{historical:true})).mode,'historical');
});
