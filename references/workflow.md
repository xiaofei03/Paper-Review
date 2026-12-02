# 本地任务协议

命令示例在 skill 根目录运行。需要 Python 3（含 SQLite）和 Node.js。RUN 是每次任务独立的临时目录。每次成功操作打印下一轮名称，自动继续处理该轮；用户无需确认。仅审某章节时以该章节为范围建清单。下表的轮次是内部顺序，HTML 仍使用原六页。

## 初始化

按 initialization.md 对照实际文件整理 UTF-8 JSON，执行 `python3 scripts/workflow.py RUN init inventory.json`。初始化即检查指纹、有序 ID 和引用段落归属。清单字段如下。

|字段|内容|
|---|---|
|title、scope、date、accuracy|报告题名、明确的文件及纳排范围、审计日期、初始化逐章核清范围及数量的依据|
|documents|数组，每项 id、path（绝对路径）、sha256；Word 与同版渲染件均登记|
|paragraphs、objects、pages|三个独立数组，每项 id、document（文件 ID）、location。按阅读顺序列每个段落、交叉引用对象或实际页，不合并多个段落或页。编号对象包括呼出与目标。不可查看但可定位的页仍入清单，视觉轮写 limit|
|citations|每项 id、document、paragraph、location、original（与报告一致）、workId；并引逐篇拆分，独立文献按 workId 去重|
|references|每项 id、document、location、reference（可见书目原文）；document 同时作报告的简明稿件名|
|emptyReasons|某一对象数组为空时以其字段名为键填写实际原因。局部缺失时在 scope 逐文件注明范围，无法渲染须注明哪些页未查|

localOnly 是可选布尔值，仅在用户明确限定本地补引时设为 true。各清单内部 ID 唯一。录入前对照原稿核对解析遗漏、页数和图表，指纹不能证明解析已完整。冻结后发现漏收原始对象或出现新稿，建立新任务，保留旧库供按指纹和原文定位复核。

## 分批保存与准确性验收

`python3 scripts/workflow.py RUN status` 列出每轮实际状态、已处理和未处理 ID。每批用 `python3 scripts/workflow.py RUN save 轮名 batch.json`。示意：

```json
{"records":{"p12":{"note":"方法段两句均描述作者自己的抽样步骤，未借用量表。","claims":[]}}}
```

records 的键必须来自本轮清单。相同 ID 的新记录替换旧记录；extra 是整组替换。每个对象须有 note 描述实查内容与依据。材料不足加 limit，列明影响范围及缺少何种依据；在跨阶段复核时保留未决事项。仅在对照原文完成本轮独立准确性核验后追加批次 `{"records":{},"accuracy":"实际回查的对象、证据及结果"}`。之后若修改记录，重新核验。运行 `python3 scripts/workflow.py RUN accept 轮名`；空清单也需给验收依据。程序逐 ID 对账，按原稿顺序组装，调用原 HTML 数据校验（含本地全文指纹），失败留在本轮。状态为“存在明确限制”只表示已逐项交代可核边界。

|轮次|records 每项除 note、可选 limit 外的内容|
|---|---|
|identity|按冻结清单的独立 workId 记录 title、availability；有本地 PDF 时提交绝对 pdf 路径与 sha256。|
|read|逐篇独立登记 readingStatus、passages（每项 locator、finding），缺件或未读全记 limit。精读者仅接收文件与身份。|
|dossier|work 为独立研究详解，来源和阅读状态须与前两轮一致；work.studyEvidence 按文献类型分别记录样本、测量、设计及发现的证据；详解中不预填 dossierReview。|
|understanding|独立理解复审员读取原 PDF 与详解，以 dossierReview.checks 逐项记录 locator、finding。decision 填“通过”或“退回精读”；缺件等已明示限制填“受限”与 limit。发现实质缺漏时先提交退回意见；脚本回到 read，仅退回文献须重读，其余 ID 保留已验收底稿。重读记录加 revisit.locator、revisit.finding 回应具体问题。|
|decompose|按每次出现记录 claims 字符串数组；从原稿上下文拆分本来源实际承担的子论断。|
|evidence|每条记录的 claimMatches 数组按 claims 原序逐项填写 claim、evidence、locator、support 及实际适用的 comparison 维度，见 v3 示例。|
|citation|row 记录初判；extra.journals 记录身份目录，必要时 extra.candidateWorks 登记替换文献。|
|reverse|各行 reverseReview 含 challenge、decision、reason，assessments 记录独立分句的 claim、support、evidence、locator，disputed 是是否存在应显式裁决的实质疑点。复审先独立核原稿、文献与反例，再比较初判；mode 填实际使用的独立上下文或独立轮次。|
|academic|各行 workCheck、claimCheck 分别记录详解和逐项匹配的学术回查，row 为最终行，gaps 数组列待补证的 claim、need。部分支持等缺证项若未转补引，disposition 解释删引、收窄、组内覆盖或缺件待核的去向。原始初判和独立反审分别冻结。出现判定、支持类型或实质疑点分歧时，回到 PDF 后另存 resolution.locator、evidence、reason、decision 及本轮最终 claimMatches；即使重新开轮且现在标签相同，已登记的分歧仍须处理。若局限仍待解决，记录具体范围。阶段 3 的 scan 用 sourceCitation 与 claim 承接各缺口，同时独立扫描其余全文。|
|format|row 为既有 references 行，links 枚举对应的引用出现 ID|
|match|每次引用的 links 枚举对应书目 ID。两个方向分别对原文检查；未匹配项保留空数组，note 记录缺项或歧义与处理|
|scan|每段 claims 列全部候选，各含全局唯一 id、location、original（完整原句）；在 note 中区分同句各待证分句，或在各候选加 claim 字段|
|decide|以每个论断 ID 为键，decision 取必须补引、建议补引、已有支持、无需补引、先调整表述|
|search|逐缺口写 query、实际检索范围及候选 candidates，每项含 id（与 workId 同一标识）、title、source（数据库和可追溯检索记录）、origin（本地／外部）、screening（待核全文／本地全文待核证／排除）。无匹配且未限定本地时允许查出版社、学术数据库或引文追溯。确无结果写空数组，不能检索写 limit。|
|verify|逐缺口写核证记录及既有 suggestions 行 row。与 scan 的原句、位置相同。正式推荐关联已读 workIds，另在 row.sourceMatches 按篇记录 workId、实际支持的 claim、evidence、locator、support（直接支持、理论支持或间接支持），证据层级须与改写后的论断相符。正式推荐须出自本缺口的检索清单，外部发现另记 acquisition[workId]（合法取得本地已核全文的来源）。仅有摘要的候选留在 search；保留缺口及限制。额外来源放 extra.candidateWorks（已有来源直接关联）。先调整表述且无最终建议可省略 row。缺证据时写 limit|
|rescan|从原稿再读每段，记录遗漏检查及 newClaims 数组；发现新项必须退回 scan，不得清空新项直接通过|
|language、meaning、terms、structure、visual|分别按段、段、段、编号对象、实际页记录；每项 issues 数组列既有报告问题行，附 paragraph 作为稿件顺序锚点。无确认问题填空数组。terms 的 note 或 extra 保存术语索引。异常须注明原稿／渲染页定位|
|global|固定 ID 为 coverage、evidence、conflicts、ratings、counts，分别记录与原稿、阶段底稿及来源的核验；extra.journals 是最终完整期刊目录，确无期刊时显式传空数组|

已有字段和完整样例见 [报告输入](literature-analysis.md)、[样例](../examples/report.json)。各轮分母取自冻结清单或前轮筛选结果。概览中的模块入口仅列名称与数量，受限原因在对应文献详解中展示。

## 恢复、回查与交付

每次保存和推进均在 SQLite 事务中执行。状态、各轮成果、验收依据、限制、退回前的历史共存于 RUN/workflow.sqlite。中断前可执行 `interrupt 当前轮 "原因"`（下列命令也使用同一脚本及 RUN 前缀）。意外退出从最近成功的 save 恢复。用 status 看待办，inspect 可导出完整工作底稿。若验收失败，补 save 后再 accept；新证据影响早期结果时执行 `reopen 轮名 "原因"`，从该轮开始依次重验，后续旧结果保留在 history，仅在复核后重用。

阶段 5 通过后运行 `preview`，生成 RUN/preview.html。按 [交付验收](quality-control.md) 在浏览器打开实际文件，核对六页、覆盖记录、图表、筛选与详解。通过后运行 `deliver "/绝对路径/论文综合复核报告.html" "实际界面核验记录"`。最终文件与已核预览按字节一致，已存在的目标受保护。若中断，仅交代已完成、限制和待办，不能将预览报为完整交付。脚本可核验数据关系及文件，证据充分性和页面视觉仍需审阅者亲查。

旧版数据库可用 inspect 导出原底稿。对旧目录执行 upgrade 会在 history.legacy 保留完整旧记录，并从相同版本原稿的 identity 轮开始重新验收。新任务直接 init。

## 执行独立角色

当 read、understanding、decompose、reverse 成为当前轮时，主调度运行 `packet 轮名 [ID ...]`，按需拆分批次。使用宿主的子任务工具启动实际任务（Codex 使用 spawn_agent，fork_turns=none）。把包及通用审阅规则交给执行者，明确只访问指定原稿／PDF／规则，不读历史输出、测试参考答案或任务数据库。保存子任务返回的原始结果及真实任务标识。decompose 的审核员可在此独立上下文继续 evidence 和 citation；reverse 必须另外启动。原文缺失据实记限制。精读包仅含身份与 PDF；理解复审包另含独立详解；引用审核包含稿件与详解；学术反审包只有原稿、原句、原文身份及路径。理解复审退回时，重读包包含相应的原文核对要求。

四个角色各行均记录 mode、executor。使用子任务时写“独立上下文”及宿主实际返回的子任务 ID。宿主无该能力时执行分隔轮次，写“独立轮次”及实际轮次名称。脚本检查标识与包范围，实际模型执行、原文精读、宿主访问权限及工具日志由主调度核实。不能仅运行 packet 后填写独立子任务标识。

补引 search 轮在本地无合适候选且未限定本地时，如外部也无命中，externalSearch 登记实际检索途径及结果；连接、授权或数据库限制写入 limit。
