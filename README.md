# 青书学习面板 · Chalk

一个跑在浏览器里的用户脚本（userscript），给青书学堂（`*.qingshuxuetang.com`）学历平台加一层看得见的面板：
课程成绩一屏读完、学习进度有状态牌和倒计时、课件 / 资料 / 作业三段可以自动往前推。

## 快速使用

四步跑起来（详细教程见 [第 5 节](#5-使用教程)）：

1. **装脚本管理器**：浏览器里装 [脚本猫（ScriptCat）](https://scriptcat.org/)。
   Chrome 应用商店 / Edge 加载项 / Firefox 加载项三个链接都在 [第 3 节](#3-依赖插件脚本猫用户脚本管理器)；
   ego lite 是 Chromium 内核，用 Chrome 那条。
2. **一键装本脚本（国内直连）**：在浏览器打开下面这个地址，脚本猫会自动弹出安装页，点「安装」即可：

   ```
   https://cdn.jsdelivr.net/gh/semsdawn/qs_auto_study@main/dist/qingshu-chalk.user.js
   ```

   打不开就换镜像（内容完全相同）：
   `https://fastly.jsdelivr.net/gh/semsdawn/qs_auto_study@main/dist/qingshu-chalk.user.js` ·
   `https://gcore.jsdelivr.net/gh/semsdawn/qs_auto_study@main/dist/qingshu-chalk.user.js` ·
   `https://gh-proxy.com/https://raw.githubusercontent.com/semsdawn/qs_auto_study/main/dist/qingshu-chalk.user.js`

   > 这几个都是本仓库 `dist/qingshu-chalk.user.js` 的镜像，脚本猫接住 `.user.js` 地址就会问「是否安装」。
   > 镜像有缓存（jsDelivr 约 12 小时），刚发的新版本可能要等一会儿才同步。
3. **读成绩**：登录青书学堂 → 打开**课程列表页** → 右下角面板点「抓取全部课程成绩」。
4. **开始学习**：总览里点某门课的「开始学习」→ 课程页面板再点「开始学习」；
   执行器开始跑，播放页左下角那块就是状态牌。

> **⚠️ 请先读这三句**
>
> 1. 本项目是**作者业余时间为了练习 vibecoding（用 AI 辅助写代码）而开发的学习产物**，不是正式产品，功能随时会改、也可能有 bug。
> 2. 下载或克隆本项目后，**请在 24 小时内删除**。它只是给作者自己练手留的存档。
> 3. **明确禁止任何商业用途**：不得售卖、不得用于付费服务、不得打包进任何商业产品。仅供个人学习和技术交流。

![课程页面板](assets/screenshots/04-course-panel.png)

---

## 目录

- [快速使用](#快速使用)
- [1. 项目说明](#1-项目说明)
- [2. 推荐浏览器：ego lite](#2-推荐浏览器ego-lite)
- [3. 依赖插件：脚本猫（用户脚本管理器）](#3-依赖插件脚本猫用户脚本管理器)
- [4. 功能一览（截图）](#4-功能一览截图)
- [5. 使用教程](#5-使用教程)
- [6. 目录结构](#6-目录结构)
- [7. 免责声明](#7-免责声明)
- [8. 许可](#8-许可)

---

## 1. 项目说明

| 项 | 说明 |
| --- | --- |
| 性质 | **业余练习项目**：作者用 vibecoding 的方式练习「读真实网站结构 → 写解析 → 补回归测试 → 打包发布」这条链路 |
| 目的 | 学习 DOM 解析、状态机、Shadow DOM 组件、回归测试；顺带把自己用得上的读取功能做出来 |
| 使用者 | 作者本人。公开只是为了留个存档，**没有客服、没有承诺、没有维护 SLA** |
| 留存 | 下载后 **24 小时内删除** |
| 用途 | **非商业**。禁止售卖、禁止付费分发、禁止嵌入商业产品 |
| 数据 | 不联网上报、不收集任何个人信息；所有状态只写在本域 `localStorage`（键名统一 `qsc-chalk-*`） |

写它的时候踩过不少坑（页面结构变、接口限流、标签页被冻结），这些都记在 [`docs/userscript/`](docs/userscript/README.md) 里，
算是这个练手项目真正的产出。

---

## 2. 推荐浏览器：ego lite

本项目**推荐使用 [ego lite](https://lite.ego.app) 浏览器**运行。

ego lite 是 Citro Labs 做的 Chromium 浏览器，人和 AI Agent 可以并行使用：
你正常浏览网页，Agent 在自己的 Space 里干活，互不打扰；它是标准 Chromium 内核，
所以 ScriptCat / Tampermonkey 这类扩展、以及本脚本都能照常使用。

| 入口 | 链接 |
| --- | --- |
| 官方网站（下载页） | <https://lite.ego.app> |
| 官方文档 | <https://lite.ego.app/document/> |
| 官方 GitHub 仓库 | <https://github.com/citrolabs/ego-lite> |
| 官方项目主页 | <https://citrolabs.com/ego-lite> |

> 上面四个链接都是 ego lite 官方入口。脚本本身不依赖 ego lite——
> 任何支持用户脚本的浏览器（Chrome / Edge / Firefox + 脚本管理器）都能装；
> 推荐它只是因为作者自己在这上面开发和验证。

---

## 3. 依赖插件：脚本猫（用户脚本管理器）

本脚本是**用户脚本（userscript）**，本身不是浏览器扩展，**必须装一个脚本管理器才能运行**。
本项目推荐并实测使用的是 **脚本猫（ScriptCat）**——它兼容 Tampermonkey 脚本，
作者自己就是在脚本猫上安装、调试和更新这个脚本的。

> ⚠️ 只装浏览器不装管理器是跑不起来的：把 `dist/qingshu-chalk.user.js` 直接拖进浏览器，
> 浏览器只会把它当普通文本/JS 文件打开或下载，不会执行。

### 3.1 官方入口

| 入口 | 链接 |
| --- | --- |
| 官网 / 脚本站 | <https://scriptcat.org/> |
| 官方文档 | <https://docs.scriptcat.org/> |
| 官方安装教程 | <https://docs.scriptcat.org/docs/use/use/> |
| 开源仓库（GitHub） | <https://github.com/scriptscat/scriptcat> |
| 手动安装包（GitHub Release） | <https://github.com/scriptscat/scriptcat/releases> |

### 3.2 各浏览器安装链接

| 浏览器 | 正式版 | Beta 版 |
| --- | --- | --- |
| Chrome / Chromium 内核（**含 ego lite**） | [Chrome 应用商店](https://chrome.google.com/webstore/detail/scriptcat/ndcooeababalnlpkfedmmbbbgkljhpjf) | [Chrome Beta](https://chromewebstore.google.com/detail/%E8%84%9A%E6%9C%AC%E7%8C%AB-beta/jaehimmlecjmebpekkipmpmbpfhdacom) |
| Microsoft Edge | [Edge 加载项](https://microsoftedge.microsoft.com/addons/detail/scriptcat/liilgpjgabokdklappibcjfablkpcekh) | [Edge Beta](https://microsoftedge.microsoft.com/addons/detail/scriptcat-beta/nimmbghgpcjmeniofmpdfkofcedcjpfi) |
| Firefox | [Firefox 附加组件（MV2）](https://addons.mozilla.org/zh-CN/firefox/addon/scriptcat/) | [Firefox Beta（MV3）](https://addons.mozilla.org/zh-CN/firefox/addon/scriptcat-pre/) |

- **ego lite 是 Chromium 内核**，点「Chrome 应用商店」那一列的链接装就行。
- 其他 Chromium 系浏览器（Brave / Vivaldi / Opera 等）同样用 Chrome 商店那条。
- 商店进不去时，改用最后一行的 GitHub Release 手动加载：解压 zip → 打开扩展管理页 →
  开「开发者模式」→「加载已解压的扩展程序」。手动安装**不会自动更新**。

### 3.3 装好之后做什么

1. 点工具栏的脚本猫图标，进入管理面板（或「获取脚本」页）。
2. 按 [5.2 装本脚本](#52-装本脚本) 把本项目装上。
3. 首次运行时会弹一次权限确认页，确认即可——本脚本 `@grant none`，不申请任何 `GM_*` 权限。

---

## 4. 功能一览（截图）

### 4.1 课程列表页 · 成绩总览

一个按钮读完**当前教学计划下所有学期、所有课程**的平时分，按学期分开，没拿满的排前面。

| 还没读取 | 读完（当前学期展开） |
| --- | --- |
| <img src="assets/screenshots/01-list-overview-idle.png" width="330" alt="列表页未读取"> | <img src="assets/screenshots/02-list-overview.png" width="330" alt="成绩总览"> |

- 统计行：门数 · 平时满分 · 未满 · 未开课 · 学分
- 每门课一条 **100 分刻度**的分段进度条，按计分项（登录 15 / 课件 35 / 资料 25 / 作业 25）分色，斜纹表示没填满
- 点「当前学期」标题可收起，收起后未满分顺位从 3 门放宽到 6 门

<img src="assets/screenshots/03-list-overview-collapsed.png" width="330" alt="当前学期收起">

### 4.2 课程详情页 · 面板

课程信息、全部业务 ID、成绩构成、执行计划都在一块板子上；板子可展开 / 收起 / 关闭，状态会被记住。

| 展开 | 收起 |
| --- | --- |
| <img src="assets/screenshots/04-course-panel.png" width="330" alt="课程页面板"> | <img src="assets/screenshots/05-course-panel-collapsed.png" width="120" alt="收起态"> |

### 4.3 播放页 · 左下角状态牌

执行器在跑的时候，左下角有个小牌子：三段课程表、当前动作、还要多久、得分进度、跨页通知。

| 课件学习中（2 倍速） | 网络资料 |
| --- | --- |
| <img src="assets/screenshots/06-hud-courseware.png" width="330" alt="课件学习"> | <img src="assets/screenshots/07-hud-ebook.png" width="330" alt="网络资料"> |

| 作业逐题作答 | 等交卷回执 |
| --- | --- |
| <img src="assets/screenshots/08-hud-quiz-answer.png" width="330" alt="作业作答"> | <img src="assets/screenshots/09-hud-quiz-wait.png" width="330" alt="等待交卷"> |

| 全部完成 | 跨页通知 |
| --- | --- |
| <img src="assets/screenshots/10-hud-done.png" width="330" alt="全部完成"> | <img src="assets/screenshots/11-hud-toast.png" width="330" alt="通知"> |

牌子也能折叠，只留一行摘要：

<img src="assets/screenshots/12-hud-folded.png" width="300" alt="折叠态">

### 4.4 被平台静默时

请求太密会被平台丢进「风险异常」静默页，期间学习页打不开、时长也记不上。
脚本认得这个页面，会直接给出倒计时，并且**静默期间一个请求都不发**：

<img src="assets/screenshots/13-notice-frozen.png" width="420" alt="静默提示">

---

## 5. 使用教程

### 5.1 装浏览器和脚本管理器

1. 下载 [ego lite](https://lite.ego.app)（或任意 Chromium 浏览器 / Firefox）。
2. 在浏览器里装一个用户脚本管理器。**推荐脚本猫（ScriptCat）**，各浏览器的安装链接见
   [第 3 节](#3-依赖插件脚本猫用户脚本管理器)。其他管理器也能跑：
   - [Tampermonkey](https://www.tampermonkey.net/)
   - [Violentmonkey](https://violentmonkey.github.io/)

### 5.2 装本脚本

两种方式，选一种：

**方式 A：从链接直接装（推荐）**

在浏览器打开下面任一地址，脚本猫会自动接住 `.user.js` 并弹出安装页：

| 线路 | 地址 |
| --- | --- |
| **国内直连（jsDelivr）** | `https://cdn.jsdelivr.net/gh/semsdawn/qs_auto_study@main/dist/qingshu-chalk.user.js` |
| 备用镜像 · Fastly | `https://fastly.jsdelivr.net/gh/semsdawn/qs_auto_study@main/dist/qingshu-chalk.user.js` |
| 备用镜像 · Gcore | `https://gcore.jsdelivr.net/gh/semsdawn/qs_auto_study@main/dist/qingshu-chalk.user.js` |
| 备用镜像 · gh-proxy | `https://gh-proxy.com/https://raw.githubusercontent.com/semsdawn/qs_auto_study/main/dist/qingshu-chalk.user.js` |
| GitHub 原始地址 | `https://raw.githubusercontent.com/semsdawn/qs_auto_study/main/dist/qingshu-chalk.user.js` |

> 五个地址指向的是同一个文件（`dist/qingshu-chalk.user.js`），任选能打开的那条。
> 镜像有缓存（jsDelivr 约 12 小时），刚推送的新版本可能需要等一会儿。

**方式 B：手动导入文件**

脚本管理器 → 新建脚本 → 清空编辑器 → 粘贴 [`dist/qingshu-chalk.user.js`](dist/qingshu-chalk.user.js) 的内容 → 保存。

> 只装 `dist/` 里这一个文件就够了。`src/` 是源码，装进去跑不起来。

### 5.3 第一次跑：读成绩总览

1. 在 ego lite 里登录青书学堂，进到**课程列表页**（`CourseList`）。
2. 右下角会出现一个面板，写着「还没读取」，点 **「抓取全部课程成绩」**。
3. 等几秒，面板变成成绩总览：当前学期置顶，每门课一条分段进度条。
4. 想收起来看，点「当前学期 · 2025 春夏学期」那行标题，收起后未满分顺位会多列 3 门。

### 5.4 开始学习一门课

1. 在总览里找到想学的那门课，点它右边的 **「开始学习」**。
2. 浏览器跳到这门课的课程页（`CourseStudy`），面板自动展开，显示总分 / 平时 / 期末、业务 ID、成绩构成、执行计划。
3. 点面板底部的 **「开始学习」**，执行器开跑：
   - **课件学习**：自动播放、锁住暂停、跳过已看 ≥95% 的节点、满分就换段
   - **网络资料**：按段推进到目标时长，中途切标签页也不丢记账
   - **课程作业**：读取答案、逐题作答、按节奏交卷

### 5.5 看状态牌

执行器跑起来后，去播放页看左下角：

- 三段课程表（课件学习 / 网络资料 / 课程作业）各自一条进度和分数
- 中间一行是**当前在干什么**（`播放中 11:39 / 23:18 · 2×`）
- 下面两行是「第几个节点 / 还要几个 / 第几轮 / 跳过几个 / 本轮用时 / 打卡次数」
- 最底下是得分和差距

想收起来点标题右边的 `–`；想彻底停掉点 **「停止自动学习」**。

### 5.6 三条硬规则（别踩）

1. **10 分钟内别反复刷新列表页 / 课程页超过 5 次。** 超过这个密度，平台会把账号判断成风险异常，
   丢进静默页：第一次 15 分钟、第二次 60 分钟，期间学习时长一条都记不上。
   脚本自己也在数这个账（`QSC.list.budgetLeft()`），但你自己别去手动连点刷新。
2. **别同时开两个标签页跑同一门课。** 两份执行器会互相抢播放器。
3. **写作业的交卷动作走的是平台自己的表单**，脚本不伪造请求；但交卷本身是不可撤销的，想清楚再让它跑。

### 5.7 出问题怎么办

| 现象 | 处理 |
| --- | --- |
| 面板没出现 | 确认脚本已启用，且当前页是课程列表页 / 课程详情页 / 播放页；刷新一次 |
| 显示「账号被平台静默中」 | 等着。倒计时结束前做什么都没用，期间别刷新 |
| 状态牌停在某个动作不动 | 等 3~5 分钟它通常自己恢复（脚本有卡住自愈）；一直不动就点停止再来一遍 |
| 想看日志 | 浏览器控制台执行 `localStorage['qsc-chalk-debug']='1'` 再刷新，默认是静默的 |

---

## 6. 目录结构

```
src/                     脚本源码（18 个模块：core 逻辑 / ui 面板 / main 装配）
scripts/build.mjs        把 src/ 拼成单文件 userscript（默认去掉注释）
scripts/serve.mjs        本地静态服务，装脚本 / 跑自测页用
dist/qingshu-chalk.user.js   构建产物（唯一需要装进浏览器的文件）
test/                    自测页：fixture-watch.html 是 170 条断言的回归套件
docs/userscript/         实现文档（23 篇，讲清每个功能为什么这么写）
docs/archive/            旧版单文件脚本的拆解（历史，已冻结）
assets/screenshots/      本文用到的截图
```

---

## 7. 免责声明

请在使用前完整阅读本节。**一旦下载、安装或使用本项目，即视为你已阅读并同意以下全部内容。**

1. **性质与目的**：本项目是作者**业余时间练习 vibecoding 的个人项目**，仅用于学习与技术交流，
   不构成任何形式的产品、服务或技术承诺。作者不保证它能在任何时间、任何账号、任何学校站点上正常工作。

2. **与官方无关**：本项目与青书学堂及其运营方**没有任何关系**，不是官方工具，也没有得到官方授权、认可或支持。
   项目中的名称、界面元素仅为说明用途，相关权利归各自所有者。

3. **使用风险自负**：使用本脚本可能违反平台的服务条款，可能导致（包括但不限于）
   账号被限制、被静默、被冻结或封禁，学习时长/成绩记录异常，甚至影响课程成绩与毕业进度。
   **这些后果由使用者自行承担，作者不承担任何责任。**

4. **数据与隐私**：脚本不包含任何统计上报、远程配置或第三方请求；所有数据只写在本域 `localStorage`。
   但请注意：脚本运行在平台页面里，它的行为（页面跳转、自动播放、请求频率）对平台是可见的，
   是否被平台记录、如何判定，不在作者控制范围内。

5. **24 小时内删除**：本项目仅供短期学习参考。**下载或克隆后请在 24 小时内删除**本项目的全部副本
   （包括源码、构建产物与截图），不要长期保存、二次分发或在公开渠道传播。

6. **禁止商业使用**：**明确禁止任何商业用途**，包括但不限于：售卖本脚本或其修改版、
   作为付费服务/会员权益提供、打包进商业软件或教程售卖、用于引流变现。
   如需引用其中的技术思路做教学，请注明出处且不得收费。

7. **无担保**：本项目按「现状」提供，不附带任何明示或默示的担保，包括适销性、特定用途适用性与不侵权担保。
   因使用或无法使用本项目造成的任何直接、间接、偶然或后果性损失，作者均不承担责任。

8. **第三方组件**：运行本脚本需要你自己安装浏览器与用户脚本管理器，它们各自的许可与风险由提供方负责。
   项目推荐 ego lite 仅为使用体验建议，不构成背书。

9. **修改与终止**：作者可随时修改、暂停或删除本项目（含仓库与发布产物），无需事先通知。

10. **适用法律**：如本免责声明的任何条款被认定无效或不可执行，其余条款仍完全有效。

---

## 8. 许可

代码以 [MIT](./LICENSE) 许可发布；**MIT 许可不改变上面第 7 节「禁止商业使用」与第 6 节「24 小时内删除」的约定**——
那两条是本项目的使用条件，与代码许可并行。

文档与截图同样仅限个人学习使用。
