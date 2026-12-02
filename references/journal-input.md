# 复核数据与决策

默认 HTML 输入在下述字段上扩展 report 与 works；详见[本地全文与报告输入](literature-analysis.md)。工作表说明适用于 Excel 导出。

保留原有四个数组及字段。新审计在每条引文增加 audit 对象；期刊以 journalId 对应顶层 journals[].id。重复引用共享期刊记录，各自填写 audit、原文、supported 和 locator。新建工作簿保留原五张表；期刊记录附在末尾，既不进入分类计数，也不改变饼图。非期刊用 nonJournalReason 代替 journalId。仅迁移显示时，已审旧行可用 journalId 关联新核评级并保存原 audit 证据。旧式 journalRating 与无评级输入保留原 judgment；缺失信息不补造。旧 Excel 内曾被评级覆盖的判断需回读证据及人工确认记录，再按现行标准复审。

- audit.workId 为 DOI 或经核实的题名、作者、年份组合；version 标明印刷年、线上日期和实际阅读版本，身份核实来源放入 locator。authenticity 为 已核实／待核实／错误，match 为 直接支持／部分支持／不支持／证据不足，style 为 合规／错误／待核实。已明确为作者推论或限定条件已写清的，只评来源实际承担的前提。
- integrity 为 已核查／待核实／严重风险；integrityEvidence 记录核查依据。严重风险另填 riskEvidence 与 riskUse（当作有效证据／专门讨论事件／影响待核）。R 仅指已确认有风险的对象。
- use 写明理论、方法、测量或实证等实际用途；exemption 填 E 的具体理由，无豁免时省略；ageAdvice 记录保留、可更新或豁免及理由。经典地位不可代替具体原文证据。confirmation 保留人工决定、理由与日期，无人工决定时留空。
- judgment 必须与逐处证据一致。若根据现有输入推导的结论与已录结论冲突，导出前会报错，回查后另存，不自动覆盖。期刊等级、质量和年份均不参与此判定。确定错误优先处理并同时保留尚待解决的真实性或材料疑点。
- 证据不足时在 revision 指明获取原文、核对身份／版本／诚信或补证据；确认部分或全部不支持时按原规则补证据、更改表达、替换或删除。指定替代时填写 replacement 的 work（作者年份及题名）、publication（DOI 或出版页）、locator、phrase、claim、conditions、method、screening 和 fullTextVerified（布尔真）。脚本检查必填信息；实际阅读并核实证据由审阅者完成。
- 每条 journals 记录包含 id、title、identifiers（分别标明 ISSN/eISSN）、publisher、identityEvidence（DOI、出版者或 ISSN 登记来源及匹配时间段）、history（原刊名、沿革或未解决的问题）、quality（A/B/C/U/未赋级）、qualityReason（解释及可选质量建议）与 ratings。不同体系不做换算。
- ratings 一行一个体系、版次、时期及学科。system、edition、period（当前或历史）、source（官方 URL；目录文件及行号另存 evidence）、checked（实际核查日期）、status、evidence 必填。版次不可得时具体说明。value 保持原等级／索引，category 记录各学科，同年跨类逐行列。sourceType 为 官方／出版社注明指标来源／第三方。已核实另填 match（实际匹配 ISSN 或核准刊名及排歧过程）。未收录必须是完整官方目录，并明确 complete、identifiersChecked、historyChecked 均为 true。已确认的收录或未收录均须发布机构官方链接。学校认定独立记录，不写入 ratings。第三方只作线索，状态采用待核查等。登录受阻记录访问受限，不填写猜测等级；同版冲突记录双方来源。
- 实际可运行输入见 ../examples/demo.json；其中所有身份、等级与引文均为合成数据。

有可读的完整目录时，可调用 scripts/journal-audit.mjs 的 identifyJournal(identity, directory) 在单一版次内定位候选。identity 提供 title、issns，可另给已核与当前时期相符的 confirmedTitles。沿革未解时标 historyUnresolved；只有独立排歧的证据可填 titleEvidence。directory 各行含 title、issns。函数返回身份匹配状态；评级证据仍须核来源和时间，目录内未命中不能单独确认未收录。

### 引用复核显示字段

每条记录填写 location、original、source（作者及年份）、core（不带作者前缀的针对本处的研究内容）、judgment 和 evidence。通过项用 evidence.support、locator 及可选 optimization。修改项用 issue、locator、action 及可选 wording。人工复核用 reason、checked、missing、path。locator 填已核实版本、页段或表列、原文短摘及必要范围。确定替换须同时提供 audit.replacement 全文核证记录。后台 audit、journalRating、journals、原判断及复审理由完整保存，不逐项复制到 F 列。旧 finding、supported、locator、revision 可复用，但先去除总体判断和主题复述；旧人工复核必须补齐四项事实。仅因评级或年限挂起的行回查后重判，不由导出器自动放行。
