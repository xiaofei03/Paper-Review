---
name: paper-review
description: 对全文或指定章节进行论文复核，逐次核实引文与原文、逐条核对书目，依 APA 归属原则审查补引，并检查格式、版面和书写错误。基于本地 PDF 全文解读独立文献，按稿件顺序交付交互式 HTML，独立记录期刊身份与多体系评级。
---

# 论文复核（Paper Review）

只读审阅用户指定的稿件版本和范围。可使用已有证据索引定位原文，最终以亲自核对的全文为据。遵循当前项目的检索、授权下载、引注体例和临时文件规则。未指定体例时先识别稿件采用的体例；体例不明时，仅报告可确定的问题。默认交付单文件《论文综合复核报告.html》，仅在用户明确指定时导出 Excel 或其他格式。保留原稿和 Zotero 域。

文献实质分析仅限本地已核验并充分阅读的 PDF。已有引用缺件时标记限制。补引优先查本地；除非用户限定本地，可从外部学术来源发现候选。正式推荐须合法取得全文、充分阅读并核实其支持范围。用户要求从头评估时，建立新的工作目录，直接从原稿及本地证据开始。

## 串行执行

新复核使用 [运行与恢复约定](references/workflow.md) 及 `scripts/workflow.py`。在项目临时目录保存本轮清单、批次底稿和状态。每次只加载当前阶段规则，按 status 返回的轮次继续。单个阶段可分批保存，全部对象核对且通过准确性与覆盖检查后自动进入下一轮。保留证据限制，向用户统一交付最终报告。

| 阶段 | 当前任务 | 执行规则 |
|---|---|---|
| 0 | 固定稿件范围、版本与原稿索引 | [初始化](references/initialization.md) |
| 1 | 身份核验、独立精读、详解及理解复审、分句拆解、逐项匹配、初判、独立反审、实质验收 | [精读、分工与反审](references/evidence-matching.md)、[引用复核](references/citation-review.md)、[全文门槛](references/literature-analysis.md)、[数据约定](references/journal-input.md) |
| 2 | 每条书目及双向匹配 | [引文格式](references/reference-format.md) |
| 3 | 逐段扫描至独立遗漏复查，共五轮 | [文献补引](references/citation-supplement.md) |
| 4 | 逐句语言至逐页视觉，共五轮 | [文稿校审](references/manuscript-review.md) |
| 5 | 全局验收、跨模块对账与评级 | [质量控制](references/quality-control.md)、[期刊评级](references/journal-audit.md) |
| 6 | 生成预览、核验六页、交付 | [交付验收](references/quality-control.md) |

恢复用同一工作目录；检查源文件指纹及未处理 ID。只在当前轮验收通过后继续，不向用户逐关请求确认。若限制使工作中断，保存当前批次并报告待办；概览仅列模块与数量，列表页直接展示筛选和记录。缺件、版本差异及核查理由在对应文献详解或引文记录中展示。正文位置统一写作“实际章节名 · 段 N”，每节从 1 重新计数；图表引文用表号、数据行或表注定位。历史数据只走显式的历史重导入口。仅在明确要求时使用 [Excel 导出规范](references/excel-export.md)。
