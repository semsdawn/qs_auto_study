# 01 · 函数索引与调用图

> ⚠️ **历史文档（不随代码更新）**：本文描述的是旧版单文件脚本 `before_super_study_user.js`（行号引用都指向它），
> 与 `src/` 下的现行实现无关，只作为演进历史保留。
> 现行脚本（青书学习面板 · Chalk）的文档在 [userscript](../../userscript/README.md)。
> 旧脚本本体 `before_super_study_user.js` 已在 v0.16.0 从仓库删除，文中的 `文件名:行号` 只作定位记号，不再可跳转。


> 全脚本共 **31 个具名函数**（含 4 个内部嵌套函数），全部定义在同一个 IIFE 作用域内，无导出、无模块。
> 返回索引：[docs/README.md](../../README.md)

---

## 1. 顶层函数一览（按行号）

| # | 函数 | 行 | 参数 | 返回 | 一句话职责 |
| --- | --- | --- | --- | --- | --- |
| 1 | `getCookieValue` | `267` | `name` | `string` | 读 Cookie，URL 解码 |
| 2 | `showToast` | `272` | `message, duration?` | `void` | 顶部一次性提示 |
| 3 | `appendLog` | `329` | `message` | `void` | 面板日志追加（带时间戳） |
| 4 | `setButtonsDisabled` | `338` | `disabled` | `void` | 批量禁用 `.nas-btn`（跳过关闭） |
| 5 | `createMetaSpan` | `346` | `text, className?` | `HTMLSpanElement` | 造一个 span |
| 6 | `formatScore` | `353` | `value` | `string` | 空值转「暂无」 |
| 7 | `isScoreGood` | `358` | `value` | `boolean` | ≥60 判定 |
| 8 | `renderCourseList` | `364` | `courses, options?` | `void` | 三分组渲染整个列表 |
| 9 | `parseScoreHtml` | `478` | `htmlText` | `Score` | HTML → 成绩模型 |
| 10 | `sleep` | `560` | `ms` | `Promise` | 延时 |
| 11 | `isSameCourse` | `564` | `a, b` | `boolean` | 双字段课程同一性 |
| 12 | `fetchCourseDetail` | `573` | `course, attempt?` | `Promise<Score\|{error}>` | 拉成绩页并解析 |
| 13 | `startLearning` | `609` | `course` | `void` | **决策树**（四项判定 → 分派） |
| 14 | `getUrlParams` | `681` | `url?` | `Object` | 手写 query 解析 |
| 15 | `buildCourseShowUrl` | `692` | `course, nodeId` | `string` | 拼课件页 URL |
| 16 | `buildScoreUrl` | `696` | `course` | `string` | 拼成绩页 URL |
| 17 | `isOnScorePage` | `700` | `course` | `boolean` | 是否在目标课成绩页 |
| 18 | `fetchCoursewareTree` | `708` | `course` | `Promise<Tree>` | 两段式抓课件树 |
| 19 | `flattenCoursewareNodes` | `738` | `root` | `Leaf[]` | 树 → 叶子列表 |
| 20 | `findVideoElement` | `754` | — | `HTMLVideoElement\|null` | 找播放器 |
| 21 | `autoPlayVideo` | `758` | `nextUrl` | `void` | 静音 2x + 防暂停 + 播完跳转 |
| 22 | `startCoursewareLearning` | `792` | `course` | `void` | 课件学习入口 |
| 23 | `fetchCourseEbooks` | `832` | `course` | `Promise<Row[]>` | 拉网络资料列表 |
| 24 | `pickEbookUrl` | `852` | `rows` | `string` | 选第一个可用 URL |
| 25 | `startEbookLearning` | `863` | `course` | `void` | 资料学习入口（跨页状态机） |
| 26 | `loadCurrentCourseFromStorage` | `918` | — | `void` | 从 localStorage 恢复目标课 |
| 27 | `loadCourseDetail` | `940` | `course, detailEl, attempt?` | `Promise<boolean>` | 拉成绩 + 渲染 + 3 次重试 |
| 28 | `loadCourses` | `996` | — | `void` | **数据入口 + 自动开跑** |
| 29 | `togglePanel` | `1062` | `open?` | `void` | 三态开合面板 |

### 内部嵌套函数（定义在别的函数体内）

| 函数 | 行 | 宿主 | 职责 |
| --- | --- | --- | --- |
| `buildCourseItem` | `389` | `renderCourseList` | 造一张课程卡片 |
| `appendGroup` | `448` | `renderCourseList` | 造一个分组容器 |
| `extractNumber` | `487` | `parseScoreHtml` | 从文本取第一个数字 |
| `extractScoreItem` | `492` | `parseScoreHtml` | 按 `#id` 取 current/total |
| `extractTableScore` | `505` | `parseScoreHtml` | 按行标签扫表格取分 |
| `computeTotal` | `534` | `parseScoreHtml` | 40/60 加权 |
| `toNumber` | `627` | `startLearning` | 安全转数字 |
| `isFull` | `631` | `startLearning` | current ≥ total |
| `walk` | `740` | `flattenCoursewareNodes` | 递归遍历树 |
| `attemptPlay` | `759` | `autoPlayVideo` | 延迟后尝试播放 |

> 注意 `parseScoreHtml` 一个函数里塞了 4 个嵌套辅助函数（42 行内），这是全脚本嵌套最深的区域。`startLearning` 里 2 个、`renderCourseList` 里 2 个。

---

## 2. 调用图（谁调谁）

```
IIFE 顶层（自上而下顺序）
│
├─ getCookieValue          ← 初始化
├─ showToast               ← 初始化 ×1、卡片按钮、loadCourses、startLearning、startCoursewareLearning、autoPlayVideo、startEbookLearning
├─ appendLog               ← 全局到处
├─ setButtonsDisabled      ← 初始化 ×1
│
├─ renderCourseList  ──────┬─ createMetaSpan ×4
│   ├─ buildCourseItem ────┤─ isScoreGood
│   │                      └─ formatScore
│   └─ appendGroup ────────┴─ buildCourseItem
│
├─ parseScoreHtml ─────────┬─ (DOMParser)
│   ├─ extractNumber
│   ├─ extractScoreItem ×4
│   ├─ extractTableScore ×4
│   └─ computeTotal
│
├─ fetchCourseDetail ──────┬─ sleep（429 退避）
│                          └─ parseScoreHtml
│
├─ startLearning ──────────┬─ isSameCourse
│   ├─ (内联) teachPlanId 补齐（读 courseCache）
│   ├─ fetchCourseDetail（缓存未命中时）
│   ├─ toNumber / isFull
│   ├─ startCoursewareLearning
│   └─ startEbookLearning
│
├─ startCoursewareLearning┬─ fetchCoursewareTree
│   │                      │   └─ (inline 正则)
│   │                      ├─ flattenCoursewareNodes
│   │                      ├─ getUrlParams
│   │                      ├─ buildCourseShowUrl
│   │                      └─ autoPlayVideo
│   └─ findVideoElement
│
├─ startEbookLearning ─────┬─ isOnScorePage ── getUrlParams
│                          ├─ buildScoreUrl
│                          ├─ fetchCourseEbooks
│                          └─ pickEbookUrl
│
├─ loadCourseDetail ───────┬─ fetchCourseDetail
│                          │   └─ parseScoreHtml
│                          ├─ sleep（重试）
│                          ├─ createMetaSpan ×4
│                          └─ isSameCourse
│
└─ loadCourses ────────────┬─ renderCourseList
                           ├─ loadCourseDetail
                           │   └─ (成功) setTimeout → startLearning
                           └─ appendLog
```

### 反向依赖（被谁调用）

| 函数 | 调用者数 | 调用者 |
| --- | --- | --- |
| `appendLog` | **14+** | 几乎每个异步分支 |
| `showToast` | **12+** | 同上 |
| `getUrlParams` | 3 | `isOnScorePage`、`startCoursewareLearning`、`#nas-fetch-detail` 间接 |
| `sleep` | 4 | `fetchCourseDetail`、`loadCourseDetail` ×2、`#nas-fetch-detail` |
| `fetchCourseDetail` | 3 | `loadCourseDetail`、`startLearning`、（间接） |
| `parseScoreHtml` | 1 | 仅 `fetchCourseDetail` |
| `startLearning` | 1 | `loadCourses`（`setTimeout` 内） |
| `startCoursewareLearning` | 1 | `startLearning` |
| `startEbookLearning` | **2** | `startLearning`、**脚本第 27 行**（pending 续跑） |
| `renderCourseList` | 1 | `loadCourses` |
| `togglePanel` | 3 | FAB、关闭按钮、初始化 |

---

## 3. 分层视图

按职责把函数分到三层，可以看清"逻辑与 UI 是否真的分离"：

### UI 渲染层（只碰 DOM）

| 函数 | 纯渲染？ | 备注 |
| --- | --- | --- |
| `showToast` | ✓ | 但每次新建节点，无单例 |
| `appendLog` | ✓ | 但每次查 DOM + 字符串拼接 |
| `createMetaSpan` | ✓ | 纯工厂 |
| `formatScore` | ✓ | 纯函数 |
| `isScoreGood` | ✓ | 纯函数 |
| `renderCourseList` | ⚠ **不纯** | 内部 `buildCourseItem` 绑定了业务动作（写 localStorage + 调 loadCourses） |
| `togglePanel` | ✓ | 纯 |
| `setButtonsDisabled` | ✓ | 纯 |

### 逻辑/决策层

| 函数 | 纯？ | 说明 |
| --- | --- | --- |
| `startLearning` | ✗ | 读全局 `currentCourseScore`、`courseCache`，触发跳转 |
| `isFull` / `toNumber` | ✓ | 纯（但有 `Number('')===0` 缺陷） |
| `isSameCourse` | ✓ | 纯 |
| `isOnScorePage` | ✗ | 读 `location` |
| `loadCourseDetail` | ✗ | 渲染 + 缓存 + 重试三合一 |
| `loadCourses` | ✗ | 拉数据 + 渲染 + 调度的巨型函数 |
| `startCoursewareLearning` | ✗ | 读 `location`、跳转 |
| `startEbookLearning` | ✗ | 读 `location`、读写 sessionStorage、开窗、跳转 |
| `pickEbookUrl` | ✓ | 纯 |
| `flattenCoursewareNodes` | ✓ | 纯 |
| `parseScoreHtml` | ⚠ 半纯 | 用 `DOMParser`，无外部依赖，可单测 |

### 实现/适配层（IO）

| 函数 | IO 类型 |
| --- | --- |
| `getCookieValue` | 读 Cookie |
| `fetchCourseDetail` | HTTP GET → HTML |
| `fetchCoursewareTree` | HTTP GET ×2 → JSON |
| `fetchCourseEbooks` | HTTP GET → JSON |
| `loadCourses`（内联 fetch） | HTTP POST → JSON |
| `loadCurrentCourseFromStorage` | 读 localStorage |
| `buildCourseShowUrl` / `buildScoreUrl` | 纯字符串 |

**结论**：真正"纯"的函数只有 7 个（`createMetaSpan`、`formatScore`、`isScoreGood`、`sleep`、`isSameCourse`、`pickEbookUrl`、`flattenCoursewareNodes`、`build*Url`）。其余全都有副作用或依赖全局。这意味着**几乎无法单测**——除非先把 IO 抽出去。

---

## 4. 三个"巨型函数"

| 函数 | 行数 | 圈复杂度估算 | 问题 |
| --- | --- | --- | --- |
| `loadCourses` | 64 | ~10（4 层嵌套 if） | 拉数据 + 缓存 + 过滤 + 渲染 + 补字段 + 拉详情 + 排任务 |
| `startLearning` | 70 | ~12（4 个 if + 2 个嵌套函数 + 1 个 Promise 链） | 决策树本身合理，但补齐字段 + 取数 + 决策混在一起 |
| `parseScoreHtml` | 80 | ~8 | 4 个嵌套辅助 + 双来源合并，可拆成独立解析器 |

`renderCourseList`（109 行）虽然最长，但它是**纯渲染 + 两个内部工厂**，结构清晰，反而是可读性最好的大函数。

---

## 5. 命名问题清单

| 名字 | 问题 | 建议 |
| --- | --- | --- |
| `NAS` / `nas` | 全大写缩写，无任何地方解释含义（"New Auto Study"？） | 注释一次即可 |
| `parseScoreHtml` | 名字说"解析 HTML"，实际还做了加权计算 + 结构归一 | 拆成 `parse` + `compute` |
| `extractScoreItem(id)` | 参数是元素 id，但名字没说 | `extractByTableId` |
| `extractTableScore(label)` | 同上 | `extractByRowLabel` |
| `.study-login` | 类名叫 login，用作"当前分" | 无法改（是站点的），但应注释 |
| `isFull(detail)` | 参数叫 detail，实际是 `{current,total}` | `isItemFull` |
| `loadCourses` | "加载课程"，实际还触发自动学习 | 拆开命名 |
| `finalCourse` | 是"补齐后的课程副本"，不是"最终成绩" | `normalizedCourse` |
| `attempt` / `currentAttempt` | 双变量同义 | 统一为 `attempt` |
| `keep` | toast 里的时长变量 | `duration` |
| `running` | sessionStorage 锁的变量名与 key 同名，易混 | `lockValue` |

---

## 6. 全局依赖表（函数用到哪些外部）

| 函数 | 依赖的外部 | 可测性 |
| --- | --- | --- |
| `getCookieValue` | `document.cookie` | 低（需 mock document） |
| `showToast` | `document`, `requestAnimationFrame`, `setTimeout` | 低 |
| `appendLog` | `panel`, `Date` | 低 |
| `renderCourseList` | `panel`, `document` | 低 |
| `parseScoreHtml` | `DOMParser` | **中**（只需 Node 里 polyfill DOMParser） |
| `fetchCourseDetail` | `fetch`, `Date`, `URLSearchParams`, `sleep` | 中（mock fetch） |
| `startLearning` | `courseCache`, `currentCourse`, `currentCourseScore`, `fetchCourseDetail`, `showToast`, `appendLog`, `location`, `setTimeout` | **极低**（6 个全局） |
| `loadCourses` | `panel`, `fetch`, `Date`, `currentCourse`, `courseCache`, `localStorage`, `learningScheduled`, `loadCourseDetail` | **极低** |
| `startEbookLearning` | `location`, `sessionStorage`, `fetch`, `window.open`, `setTimeout`, `Date`, `Math.random` | 极低 |
| `flattenCoursewareNodes` | 无 | **高** ✓ |
| `pickEbookUrl` | 无 | **高** ✓ |
| `isSameCourse` | 无 | **高** ✓ |
| `buildCourseShowUrl` / `buildScoreUrl` | 无 | **高** ✓ |
| `getUrlParams` | `location` | 中 |

只有 5 个函数是"零外部依赖"的真纯函数。这是重构时应当**立即抽出并加测试**的第一批。

---

## 7. 调用时序上的"隐式契约"

某些函数之间存在没写下来的约定：

| 契约 | 违反后果 |
| --- | --- |
| `loadCourseDetail` 必须在 `renderCourseList` **之后**调用（否则没有 `detailEl`） | `detailEl` 为 null → `item && detailEl` 守卫跳过，静默不加载 |
| `startLearning` 必须在 `currentCourse` 已设置后调用 | `isSameCourse` 失败 → 走网络请求（多一次） |
| `startEbookLearning` 依赖 `isOnScorePage` 判定，而后者读 `location` | 在非成绩页调用 → 跳转一次（设计如此） |
| `parseScoreHtml` 的返回结构必须包含 `detail.{login,study,ebook,quiz}` | 缺键 → `loadCourseDetail` 渲染时抛 TypeError（**未捕获**） |
| `fetchCourseDetail` 必须永不 reject | 若 reject → 所有调用方的 `.then` 被跳过，`.catch` 只有一处 |
| `#nas-log` 必须存在 | 若有代码在 `panel.innerHTML` 之前调 `appendLog` → `querySelector` 返回 null → 抛错 |

最后一条值得注意：**`pending` 续跑在 `panel.innerHTML` 之前**，如果 `startEbookLearning` 在那 800ms 内失败并调用 `appendLog`……实际上 800ms 后 panel 已建好，安全。但如果将来把延迟改成 0，就会崩。这是一个**靠时间窗维持的隐式契约**。

---

## 8. 函数清单快速检索表

想找某个行为 → 对应函数：

| 我要… | 看这个函数 |
| --- | --- |
| 改界面配色 | `styles`（不是函数，是模板字符串）@34 |
| 加一个按钮 | `panel.innerHTML` @304 + 事件绑定 @1072-1144 |
| 改课程分组规则 | `renderCourseList` 内 @378-387 |
| 改成绩解析 | `parseScoreHtml` @478 |
| 改加权公式 | `computeTotal` @534 + `USUAL_WEIGHT`/`FINAL_WEIGHT` @475 |
| 改满分判定 | `isFull` @631 |
| 改决策优先级 | `startLearning` 的 4 个 if @646-677 |
| 改重试次数 | `loadCourseDetail` @944/952、`fetchCourseDetail` @596 |
| 改课件播放行为 | `autoPlayVideo` @758 |
| 改资料等待时长 | `startEbookLearning` @893 |
| 改接口地址 | 5 处内联 URL 字符串（见 [02-remote-api.md](./02-remote-api.md)） |
| 改存储键 | 3 个 key 名（见 [../../../archive/logic/07-state-and-persistence.md](../logic/07-state-and-persistence.md)） |
