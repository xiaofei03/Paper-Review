// Human-adjudicated evidence, read against the local editions cited in docs/.
// These tests verify the decision gate after semantic matching, not semantic inference.
import test from 'node:test';
import assert from 'node:assert/strict';
import {checkClaimReview} from '../scripts/evidence-quality.mjs';

const cases = [
 ['Song 的二元分组与事件时间', 'The risk rises as the disclosure–capability gap widens.',
  '研究比较二元组别及其公告前后收益，未估计随差距增大的斜率。','§3.2，式 1，第 6 页表 2','部分支持'],
 ['Elhajjar 与 Itani 的概念框架', 'The authors propose that misleading claims may expose firms to penalties.',
  '作者讨论误导被发现后可能招致的监管反应，将其作为概念性后果。','第 7 页监管反应段；第 16 页结论','理论支持'],
 ['Song 的机制解释', 'Customer distrust was shown to cause lower sales.',
  '信任在理论讨论中出现，销售回归未直接测量顾客信任或识别这条路径。','§2、式 2、第 6 页表 3','不支持'],
 ['Babina 的企业创新研究', 'Investment in AI can contribute to product innovation.',
  '以 AI 人才投入变化检验商标、产品专利及产品组合变化，两套估计方向一致。','第 16 页表 6、第 17 页表 7','直接支持'],
 ['Basnet 的沟通渠道', 'Firms can communicate AI plans to investors through annual filings.',
  '研究区分业务描述中的行动计划及概略提及，比较其后估值变化。','第 4 页 §3.1，表 5、6','直接支持'],
 ['Elsayed 的印象管理研究', 'Firms frame AI activities in annual reports to present a technological image.',
  '定性编码比较年报主动与防御策略，支持对披露沟通功能的解释。','第 6 页表 2，第 7–11 页 §§4.1–4.2','直接支持'],
 ['Liu 与 Li 的银行借款测量', 'AI washing raises every form of external finance.',
  '因变量为银行借款增量除以期初资产，未测权益、债券及商业信用。','第 3 页表 1，第 5 页表 3','部分支持'],
];
const aspects=[
 ['比较轴','程度','组间差异'],['证据性质','理论命题','理论命题'],['机制','信任导致销售下滑','销售增长的组间差异'],
 ['结果变量','产品创新','商标及产品专利'],['研究对象','投资者获得公司计划信息','公开年报及其市场估值'],
 ['研究对象','公司对外传播技术形象','年报中的形象管理叙事'],['结果变量','全部外部融资渠道','新增银行借款比率']
];
for(const [i,[name,claim,evidence,locator,support]] of cases.entries()){
 test(name,()=>{
  const limited=['部分支持','不支持'].includes(support);
  const judgment=limited?'需要修改':'引用规范';
  const [aspect,asserted,observed]=aspects[i];
  const comparison={sourceRelation:evidence,scope:observed,reason:evidence,dimensions:[{aspect,claim:asserted,source:observed,impact:limited?'实质差异':'一致',explanation:evidence}]};
  const row={judgment,claimMatches:[{claim,evidence,locator,support,comparison}],
    reverseReview:{executor:"校准案例复核者",mode:"独立轮次",disputed:false,assessments:[{claim,evidence,locator,support}],decision:judgment,challenge:claim,reason:evidence}};
  const work={status:'已充分阅读',sections:[]};
  assert.doesNotThrow(()=>checkClaimReview(row,work));
  if(limited) assert.throws(()=>checkClaimReview({...row,judgment:'引用规范',
   reverseReview:{...row.reverseReview,decision:'引用规范'}},work),/未充分支持/);
 });
}
