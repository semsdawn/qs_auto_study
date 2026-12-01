# 文档索引

这个仓库装着一个青书学堂（`*.qingshuxuetang.com`）的用户脚本，代码在 `src/`，
构建产物是 `dist/qingshu-chalk.user.js`，装进 ScriptCat / Tampermonkey 就能用。

文档分两代，**只看第一代就够了**：

| 代 | 位置 | 描述对象 | 状态 |
| --- | --- | --- | --- |
| 现行 | [`userscript/`](userscript/README.md) | `src/` → `dist/qingshu-chalk.user.js`（青书学习面板 · Chalk） | 跟随代码更新 |
| 历史 | [`archive/ui/`](archive/ui/01-style-system.md) · [`archive/logic/`](archive/logic/01-bootstrap-and-auth.md) · [`archive/impl/`](archive/impl/01-function-index.md) · [`panel-ui-report.md`](archive/panel-ui-report.md) | 旧版单文件脚本 `before_super_study_user.js` | 冻结，只作演进记录 |

---

## 1. 现行文档 · userscript

| # | 文档 | 内容 |
| --- | --- | --- |
| 00 | [README](userscript/README.md) | 能力清单、文件树、数据流、对外接口总表、分册索引 |
| 01 | [课程上下文](userscript/01-course-context.md) | 页面判定、URL 参数、`teachplanCourseId` 藏在哪、DOM 契约、返回结构 |
| 02 | [成绩读取](userscript/02-score-reading.md) | `CourseScore` 接口、HTML 结构、解析规则、一致性校验 |
| 03 | [面板与验证](userscript/03-panel-and-verify.md) | Shadow DOM 三态、层级避让、事件委托、验证清单 |
| 04 | [开始学习判定](userscript/04-plan-decision.md) | 优先级、登录分补给规则、计划数据结构 |
| 05 | [课件执行器](userscript/05-courseware-driver.md) | 页面模型、状态结构、推进决策、暂停锁、时间参数 |
| 06 | [3 小时浸泡报告](userscript/06-soak-3h-report.md) | 181 分钟连续运行的真实采样 |
| 07 | [换课打卡与回环](userscript/07-switch-punch-wrap-test.md) | 中段起跑、打卡链路、末尾回环 |
| 08–09 | [资料阶段逻辑](userscript/08-ebook-phase-logic.md) · [实现与实测](userscript/09-ebook-implementation.md) | 阶段迁移、记账链路、段时长预算 |
| 10–11 | [作业阶段逻辑](userscript/10-quiz-phase-logic.md) · [实现与实测](userscript/11-quiz-implementation.md) | 答案来源、自动作答、交卷与防清分 |
| 12–13 | [后台存活](userscript/12-background-playback.md) · [资料后台](userscript/13-network-material-background.md) | 标签页冻结为什么会掐播放 / 掐记账，怎么挡 |
| 14 | [状态牌与通知](userscript/14-hud-status-panel.md) | HUD 三段课程表、ETA 算法、跨页通知 |
| 15 | [跳过与倍速](userscript/15-courseware-skip-speed.md) | 进度从哪读、两轮制、`playbackRate` 伪装 |
| 16 | [学习记录不消失](userscript/16-record-keepalive.md) | 记账看护、补账入口、卡死升级 |
| 17 | [防睡](userscript/17-keep-awake.md) | Web Lock 为什么能挡页面冻结、唤醒锁只管屏幕 |
| 18 | [无视频章节与 ETA](userscript/18-no-video-and-eta.md) | 文字章节为什么让轮次失控、标记与过滤、按分钟折算 |
| 19 | [满分立刻换段](userscript/19-phase-switch.md) | `goAfterStudy` 统一出口、残页处理 |
| 20 | [打卡要走课程学习页](userscript/20-punch-tab.md) | `tabType=score` vs `tabType=home` 对照实验 |
| 21 | [收工后刷分](userscript/21-finish-refresh.md) | 牌子 100 / 面板 79 的错位 |
| 22 | [成绩总览](userscript/22-course-overview.md) | 一次读全学期课程、只看平时分、分段条、收起 3→6、开始学习 |
| 23 | [平台风控静默](userscript/23-frozen-account.md) | `FrozenAccount` 现象、复盘、请求预算、硬边界 |

## 2. 历史文档 · archive/

`archive/`（约 4 千行）是把**旧版单文件脚本** `before_super_study_user.js` 按 UI / 逻辑 / 实现三层拆开的逐行拆解：

| 卷 | 位置 | 内容 |
| --- | --- | --- |
| UI | [`archive/ui/`](archive/ui/01-style-system.md) | 样式系统、面板骨架、课程卡渲染、反馈层、交互契约 |
| 逻辑 | [`archive/logic/`](archive/logic/01-bootstrap-and-auth.md) | 启动与鉴权、课程加载、成绩解析、学习派发、课件/资料流程、状态持久化、重试 |
| 实现 | [`archive/impl/`](archive/impl/01-function-index.md) | 函数索引、远端接口、DOM 契约、代码走查、待重构清单 |
| 专项 | [`archive/panel-ui-report.md`](archive/panel-ui-report.md) | 旧面板的视觉稿与整改报告 |

旧脚本本体已在 v0.16.0 删除，文中的 `文件名:行号` 只作定位记号、点不开；
里面的函数名（`loadCourses`、`parseScoreHtml`、`renderCourseList`…）在现行 `src/` 里也已经不存在了。
留着是因为它记下了**演进过程**（哪一版为什么改、错在哪），照着改代码则会找不到地方——
现行实现一律以 [`userscript/`](userscript/README.md) 为准。

## 3. 目录结构

```
src/                    现行脚本源码（18 个模块，构建时拼成一个 IIFE）
       core/  ui/  main.js  header.tpl
scripts/build.mjs       拼接构建：header.tpl + 模块 + 外层 IIFE，默认去注释
scripts/serve.mjs       本地静态服务（127.0.0.1:8765），装脚本 / 跑自测页
dist/                   构建产物 qingshu-chalk.user.js（唯一要装进浏览器的文件）
test/                   自测页（fixture-watch.html = 170 条回归断言）
docs/userscript/        现行文档（第 1 节）
docs/archive/           历史文档（第 2 节）
assets/screenshots/     实机截图（只留文档引用到的）
package.json            npm scripts：build / build:comments / check / serve
AGENTS.md               项目硬边界（平台访问频率 + 脚本行为约束）
```

## 4. 构建与安装

```sh
node scripts/build.mjs 0.16.0    # 版本号写进 @version
node --check dist/qingshu-chalk.user.js
node scripts/serve.mjs           # 127.0.0.1:8765
```

本地安装/更新：起静态服务后，浏览器打开 `http://127.0.0.1:8765/dist/qingshu-chalk.user.js`，
ScriptCat 会接住并弹「更新」。自测页在 `http://127.0.0.1:8765/test/fixture-watch.html`。

## 5. 规矩

读任何文档之前先读 [`AGENTS.md`](../AGENTS.md)：平台 10 分钟内刷新/抓取列表页或课程页超过 5 次，
账号会被静默 15~60 分钟。调试优先用 `../test/fixture-watch.html` 自测页，别拿线上页面试。
