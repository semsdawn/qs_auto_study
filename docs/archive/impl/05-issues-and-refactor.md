# 05 · 问题清单、根因与重构路线

> ⚠️ **历史文档（不随代码更新）**：本文描述的是旧版单文件脚本 `before_super_study_user.js`（行号引用都指向它），
> 与 `src/` 下的现行实现无关，只作为演进历史保留。
> 现行脚本（青书学习面板 · Chalk）的文档在 [userscript](../../userscript/README.md)。
> 旧脚本本体 `before_super_study_user.js` 已在 v0.16.0 从仓库删除，文中的 `文件名:行号` 只作定位记号，不再可跳转。


> 汇总全三层的所有缺陷，按**严重度**和**触发概率**排序，给出根因、修复代码、重构路线。
> 返回索引：[docs/README.md](../../README.md)

---

## 1. 缺陷总表（按优先级）

| # | 级别 | 问题 | 位置 | 触发概率 | 用户可感知 |
| --- | --- | --- | --- | --- | --- |
| 1 | 🔴 P0 | `isFull` 把空值判成满分（`Number('')===0`） | @631-636 | **高**（会话过期即触发） | ❌ 显示"已满分"，静默不动 |
| 2 | 🔴 P0 | `nodeId` 类型不匹配导致永远播第一节 | @811 | **高**（id 为数字即触发） | ⚠ 反复播第一节 |
| 3 | 🔴 P0 | `#vjs_video_3_html5_api` 硬编码序号 | @755 | **中高**（多播放器/改版） | ⚠ 页面无限刷新 |
| 4 | 🔴 P0 | `running` 锁无 TTL，刷新即永久卡死 | @878-883 | **高**（等待 5-10 分钟中刷新） | ❌ 资料学习永久失效 |
| 5 | 🔴 P0 | 登录分分支可能无限跳转 | @649-657 | 中（登录分不涨时） | ⚠ 页面每 5 秒刷新 |
| 6 | 🟠 P1 | 三层重试叠加，最坏 9 次/课 | @596 + @944/952 | 中（限流时） | ⚠ 加剧限流 |
| 7 | 🟠 P1 | `window.open` 在异步回调中，几乎必被拦截 | @897 | **高** | ⚠ 资料学习直接失败 |
| 8 | 🟠 P1 | `courseCache` 里无此课时列表空白死局 | @1016-1025 | 中（换学期/退课） | ❌ 空白列表无提示 |
| 9 | 🟠 P1 | `#nas-fetch-detail` 的链无 `.catch` | @1136-1143 | 中 | ⚠ 批量任务静默中止 |
| 10 | 🟠 P1 | 作业分支 toast 说谎，实际不动 | @673-677 | 高（作业未满时） | ⚠ 等不到任何动作 |
| 11 | 🟠 P1 | `learningScheduled` 不持久化，挡不住跨页循环 | @295/@1044 | 中 | ⚠ 无限循环 |
| 12 | 🟡 P2 | `computeTotal` 空值算出错误分数 | @534-540 | 中 | ⚠ 显示错误总分 |
| 13 | 🟡 P2 | `extractTableScore` 单数字 → 误判满分 | @518 | 中 | ❌ 跳过学习 |
| 14 | 🟡 P2 | 属性选择器拼接未转义（可能 SyntaxError） | @1035-1037 | 低 | ❌ loadCourses 中断 |
| 15 | 🟡 P2 | toast 无单例，快速触发叠字 | @272-287 | **高** | ⚠ 读不清 |
| 16 | 🟡 P2 | `finalScore \|\| ...` 使 0 分被跳过 | @402 | 低 | ⚠ 显示"暂无" |
| 17 | 🟡 P2 | 分组用 `includes('学习')` 过宽 | @382 | 中 | ⚠ 分组错位 |
| 18 | 🟡 P2 | 只有 429 有重试，5xx/网络无 | 全部 fetch | 中 | ⚠ 一次抖动即失败 |
| 19 | 🟡 P2 | 无 `response.ok` 检查，401 当成功 | 全部 fetch | 中 | ⚠ 混淆"过期"与"无数据" |
| 20 | 🟡 P2 | `getUrlParams` 手写实现（4 个缺陷） | @681-690 | 中 | ⚠ URL 解析错 |
| 21 | 🟡 P2 | 日志 O(n²) 拼接 + 无上限 | @334 | 低 | ⚠ 长时间使用变慢 |
| 22 | 🔵 P3 | 4 处静默失败（无日志无 toast） | 多处 | 高 | ❌ 排查困难 |
| 23 | 🔵 P3 | 3 个测试按钮 + 连通性按钮是死的 | @1082-1101 | — | — |
| 24 | 🔵 P3 | `pending` 无时间戳/版本号 | @871 | 低 | ⚠ 陈旧数据被重放 |
| 25 | 🔵 P3 | `/lnsy/` 与域名硬编码 | 5 处 URL | — | — |
| 26 | 🔵 P3 | 无 `Escape` 关面板、无 `aria-*` | — | — | — |

---

## 2. P0 详解与修复代码

### 2.1 `isFull` 空值误判满分

**现象**：会话过期或站点改版时，脚本输出「平时成绩已满分，无需学习」，什么都不做。

**根因**：

```js
function toNumber(value) {
    const num = Number(value);
    return Number.isFinite(num) ? num : null;
}
```

`Number('')` 返回 `0`（不是 `NaN`），`Number.isFinite(0)` 为 `true` → `toNumber('')` 返回 `0`（不是 `null`）。
于是 `isFull({current:'', total:''})` → `0 >= 0` → **`true`**。

**修复**：

```js
function toNumber(value) {
    if (value === null || value === undefined) return null;
    const text = String(value).trim();
    if (text === '') return null;                 // ← 关键：空串当缺失
    const num = Number(text);
    return Number.isFinite(num) ? num : null;
}

function isFull(detail) {
    if (!detail) return false;
    const current = toNumber(detail.current);
    const total = toNumber(detail.total);
    if (current === null || total === null) return false;
    if (total <= 0) return false;                 // 满分 0 无意义，视为未知
    return current >= total;
}
```

**原则**：*数据不确定时选择"去学习"，而不是"跳过"*。

---

### 2.2 `nodeId` 类型不匹配 → 永远播第一节

**现象**：每个课件小节播完都跳回第一小节，无限循环。

**根因**（`811`）：

```js
const currentIndex = nodes.findIndex((node) => node.id === currentNodeId);
```

`node.id` 来自 JSON（number），`currentNodeId` 来自 URL（string）。严格相等恒为 false → `-1` → `nextNode = nodes[0]`。

**证据**：同一函数 6 行后的 817 行做了 `String()` 转换，说明作者知道要做类型归一，但漏了 811。

**修复**：

```js
const currentIndex = nodes.findIndex((node) => String(node.id) === String(currentNodeId));
```

**顺带**：`getUrlParams` 换 `URLSearchParams` 后仍返回 string，所以必须保留 `String()` 归一。

---

### 2.3 视频元素 id 硬编码

**现象**：所有视频被跳过，页面每 2 秒刷新一次，永不停。

**根因**（`755`）：

```js
return document.querySelector('#vjs_video_3_html5_api');
```

`vjs_video_{N}_html5_api` 中的 `N` 由 video.js 在该页面创建播放器的顺序决定。

**修复**：

```js
function findVideoElement() {
    return (
        document.querySelector('#vjs_video_3_html5_api') ||
        document.querySelector('video[id$="_html5_api"]') ||   // 任意序号
        document.querySelector('video.html5-main-video') ||
        document.querySelector('.vjs-tech') ||
        document.querySelector('video')                          // 兜底
    );
}
```

**同时修**「找不到就跳下一节」的激进策略：

```js
let waitTries = 0;
const waitVideo = () => {
    const video = findVideoElement();
    if (video) { playIt(video); return; }
    if (++waitTries < 10) { setTimeout(waitVideo, 500); return; }   // 最多等 5 秒
    appendLog('5 秒内未出现播放器，跳过本节');
    if (nextUrl) window.location.href = nextUrl;
};
```

---

### 2.4 `running` 锁泄漏

**现象**：资料学习启动过一次后，用户刷新一次页面，此后永远显示「已在进行中」，功能彻底失效，只能关闭整个标签页。

**根因**（`878-883`）：

```js
const running = sessionStorage.getItem('nas-ebook-running');
if (running) { appendLog('网络资料学习已在进行中'); return; }
sessionStorage.setItem('nas-ebook-running', String(Date.now()));
```

存了时间戳但**从不校验**。而释放只在成功/失败两条路径，刷新会丢掉 `setTimeout` 回调。

**修复**：

```js
const LOCK_KEY = 'nas-ebook-running';
const LOCK_TTL = 12 * 60 * 1000;                 // 12 分钟 > 最大等待 10 分钟

const raw = sessionStorage.getItem(LOCK_KEY);
const startedAt = Number(raw);
if (raw && Number.isFinite(startedAt) && Date.now() - startedAt < LOCK_TTL) {
    appendLog('网络资料学习已在进行中，请等待窗口自动关闭');
    return;
}
if (raw) appendLog('检测到过期的学习锁，已自动清理');
sessionStorage.removeItem(LOCK_KEY);
sessionStorage.setItem(LOCK_KEY, String(Date.now()));
```

**配套**（可选，改善体验）：

```js
window.addEventListener('beforeunload', () => {
    sessionStorage.removeItem('nas-ebook-running');
});
```

---

### 2.5 无限跳转护栏

**现象**：`needsLogin` 为真时，5 秒后跳成绩页 → 新页面重判 → 又跳 → **每 5 秒刷新一次，永不停止**。

**根因**：`learningScheduled`（内存变量）在整页跳转后归零；`needsLogin` 的判定不因访问而改变。

**修复（通用护栏，一次解决三条死循环）**：

```js
const GUARD_KEY = 'nas-auto-guard';
const GUARD_TTL = 10 * 60 * 1000;
const GUARD_MAX = 8;

function checkGuard(action) {
    let g = { t: 0, n: 0, action: '' };
    try { g = JSON.parse(localStorage.getItem(GUARD_KEY) || '{}') || g; } catch (e) {}
    const fresh = Date.now() - (g.t || 0) < GUARD_TTL;

    if (fresh && g.action === action && g.n >= GUARD_MAX) {
        appendLog(`检测到「${action}」连续 ${g.n} 次无进展，已暂停自动流程`);
        showToast('自动学习已暂停：请手动检查成绩');
        return false;
    }
    localStorage.setItem(GUARD_KEY, JSON.stringify({
        t: Date.now(),
        n: fresh && g.action === action ? g.n + 1 : 1,
        action,
    }));
    return true;
}

// 使用
if (needsLogin) {
    if (!checkGuard('login')) return;
    ...
}
```

**更根本的方案**：把"已尝试"记到 `localStorage` 并带上分数快照，只有**分数实际增加**时才重置计数。

---

## 3. P1 详解

### 3.1 重试叠加

见 [../../../archive/logic/08-retry-and-fault-tolerance.md](../logic/08-retry-and-fault-tolerance.md)。最小修复：**去掉 `loadCourseDetail` 的重试，只保留 `fetchCourseDetail` 的**，并把 429 退避改成指数 + jitter。

```js
// fetchCourseDetail 内
const MAX_RETRY = 3;
if (response.status === 429 && currentAttempt <= MAX_RETRY) {
    const retryAfter = Number(response.headers.get('Retry-After')) * 1000;
    const backoff = retryAfter || (1000 * Math.pow(2, currentAttempt) + Math.random() * 400);
    return sleep(backoff).then(() => fetchCourseDetail(course, currentAttempt + 1));
}
```

### 3.2 弹窗被拦截

**根因**：`window.open` 在 `fetch().then()` 里调用，脱离用户手势。

**修复（预开窗）**：

```js
// 在用户点击「开始学习」时（仍有手势）预开一个空白窗
const preWin = window.open('', '_blank');        // 立即调用
// 后续复用
if (preWin) {
    preWin.location = url;
    setTimeout(() => { try { preWin.close(); } catch (e) {} ... }, delayMs);
} else {
    throw new Error('弹窗被拦截，请为本站允许弹窗');
}
```

⚠ 预开窗需要跨页存活（`window.open` 的返回值不能跨导航传递），所以更实际的做法是：**在成绩页里由用户点击动作驱动**（例如让用户手动点一下"开始资料学习"按钮），或改用同标签跳转 + `history.back()`。

### 3.3 课程消失死局

**修复**（`loadCourses` 内）：

```js
if (currentCourse && displayCourses.length === 0) {
    appendLog('当前学习目标已失效（课程可能已被移除或学期变更）');
    showToast('当前课程已失效，请重新选择', 4000);
    localStorage.removeItem(currentCourseKey);
    currentCourse = null;
    currentCourseScore = null;
    renderCourseList(courses, {});                 // 回退到全量
    return;
}
```

### 3.4 批量链无 catch

**修复**：见 [../../../archive/logic/08-retry-and-fault-tolerance.md](../logic/08-retry-and-fault-tolerance.md) §4 的 `fetchAllDetails`。

### 3.5 作业分支说谎

**修复**（二选一）：

```js
// 方案 A：诚实告知
if (needsQuiz) {
    appendLog('课程作业未满，但作业功能尚未实现');
    showToast('作业需手动完成：脚本暂不支持', 4000);
    return;
}

// 方案 B：跳转到作业页让用户手动做
if (needsQuiz) {
    const quizUrl = `.../Student/Course/CourseStudy?courseId=${c.id}&tabType=quiz`;
    window.location.href = quizUrl;
    return;
}
```

---

## 4. 静默失败清单（P3 但影响排查效率）

| 位置 | 现在 | 应改为 |
| --- | --- | --- |
| `loadCourseDetail` 全空分支 @955 | 只改卡片文字 | `appendLog('成绩页无数据（可能未出分或结构变更）')` |
| `#nas-fetch-detail` 跳过无 ID 卡片 @1129 | `return` | `appendLog('跳过课程 ${item.title}：缺少 ID')` |
| `pendingEbook` 解析失败 @30 | `removeItem` | `appendLog('ebook 交接单损坏，已清理')` |
| `loadCurrentCourseFromStorage` 解析失败 @936 | `removeItem` | 同上 |
| `loadCourses` catch @1058 | 无 toast | 加 `showToast('课程加载失败')` |
| 所有 handler 的 `if (!isLoggedIn) return` | 静默 | 首次点击时提示「请先登录」 |

---

## 5. 根因分析：为什么会写成这样

不是单点失误，而是四种结构性原因：

### 5.1 单文件 IIFE 无模块 → 无法分层

31 个函数全在一个作用域，UI/逻辑/IO 交织。证据：`loadCourseDetail` 一个函数同时做"请求 + 重试 + 渲染 + 缓存"。没有模块边界，职责就会不断堆积。

### 5.2 无类型系统 → 类型不匹配无处告警

`nodeId` 的 `===` bug 是典型：若用 TS 写 `string === number` 会直接编译报错。同理 `Number('')===0`、`undefined` 进 URL、`score.detail` 缺键，都是类型问题的变体。

### 5.3 靠"观察站点行为"开发 → 契约全是猜的

`.study-login` 被当作"当前分"、`hr===0` 是成功、`CourseEbooks` 必须在成绩页调用——这些全是**逆向推断**，没有文档，所以脆弱且缺乏防御。

### 5.4 只测"能跑通" → 不测失败路径

四个静默失败点、`isFull` 的空值处理、`learningScheduled` 的作用域误解，都是"happy path 测试通过"的产物。

---

## 6. 重构路线（分四步，每步可独立交付）

### Step 1 · 止血（1-2 小时，不改结构）

只修 P0 的 5 个 bug，每个都是几行：

| 改动 | 行数 |
| --- | --- |
| `toNumber` 加空串判断 + `total <= 0` | +3 |
| `findIndex` 加 `String()` | 改 1 行 |
| `findVideoElement` 多选择器兜底 | +4 |
| `running` 锁加 TTL | +4 |
| `needsLogin` 加护栏 | +10 |

**收益**：消除 5 条死循环/静默失效链路。**风险**：极低（纯局部改动）。

### Step 2 · 加护栏与可见性（半天）

| 改动 | 目的 |
| --- | --- |
| 所有静默失败补日志 | 可排查 |
| `#nas-fetch-detail` 加 `running` 锁 + `try/catch` + 进度日志 | 批量可控 |
| `loadCourses` 课程失效时清理 + 提示 | 消除死局 |
| 作业分支改诚实文案 | 不误导 |
| toast 改单例 | 不叠字 |
| 加 `Escape` 关面板 | 基本可用性 |

### Step 3 · 抽公共层（1-2 天）

```
┌──────────────────────────────────────┐
│ config.js     域名、/lnsy/、权重、常量 │
│ selectors.js  宿主选择器集中（含兜底） │
│ api.js        apiFetch + 统一重试/限流 │
│ store.js      KEYS + 带 TTL/版本的读写 │
│ ui.js         toast 单例、日志（节点追加+上限）│
│ score.js      parse（纯函数，可测）    │
│ flow.js       startLearning 决策树     │
└──────────────────────────────────────┘
```

关键收益：`parseScoreHtml` / `flattenCoursewareNodes` / `pickEbookUrl` / `isSameCourse` / `build*Url` 这 5 个纯函数可以**脱离浏览器单测**。

### Step 4 · 状态机化（2-3 天，可选）

把"整页跳转 + 重跑"的模式显式化成状态机：

```js
// localStorage: nas-flow = { step, course, ts, attempts }
const FLOW = {
    IDLE:        () => loadCourses(),
    NEED_LOGIN:  () => jump(buildScoreUrl(course)),
    NEED_STUDY:  () => jump(buildCourseShowUrl(course, nextNodeId)),
    NEED_EBOOK:  () => openEbookAndWait(),
    WAIT_EBOOK:  () => { /* 等待窗口关闭后回跳 */ },
    DONE:        () => { clearFlow(); toast('今日任务完成'); },
};
```

收益：跨页状态可观测、可中断、可恢复、可加"今日已尝试 N 次则停"的策略。

---

## 7. 扩展点（脚本明显预留但没做的）

| 扩展点 | 现状 | 落地建议 |
| --- | --- | --- |
| **课程作业** | `needsQuiz` 分支空实现（@673-677） | 抓作业列表页（类似 `CourseEbooks`）→ 遍历题目 → 需 OCR/题库，成本高；先做"跳转到作业页" |
| **讨论/发帖分** | 无 | 若平时分含"讨论"，需新增一个分项 |
| **考试/测验** | 无 | 同上 |
| **登录分自动补** | 只跳转，不保证 | 可加"每次进站自动访问一次成绩页"的轻量逻辑 |
| **多课程批量** | 一次只能学一门 | `currentCourse` 改数组 + 队列调度 |
| **配置面板** | 无（权重、延时全硬编码） | `GM_setValue` + 设置页 |
| **多学校支持** | `/lnsy/` 硬编码 | 从 `location.hostname` 或 URL 推断学校代码 |
| **进度持久化** | 无（每节课件重跑初始化） | 课件 `pending` 交接单（见 [../../../archive/logic/07-state-and-persistence.md](../logic/07-state-and-persistence.md) §6） |
| **成绩趋势** | 无 | 把每次 `parseScoreHtml` 结果存起来，画时间线 |
| **失败重试 UI** | 无 | 卡片上加"重试"按钮 |

---

## 8. 值得保留的设计（重构时别丢）

| 设计 | 为什么好 |
| --- | --- |
| **`fetchCourseDetail` 永不 reject** | 调用方逻辑简化，错误统一为 `{error}` 值 |
| **`Promise.resolve(同步值)` 统一类型** | 缓存与网络两条路径同构（@621） |
| **串行 + 递增间隔的批量** | 对限流的正确防御方向（@1125-1143） |
| **`hideEmptyGroups` 聚焦模式** | 选中课后收敛视觉，隐藏干扰 |
| **已通过组不给按钮** | 有产品含义的隐性规则 |
| **`{...course}` 浅拷贝** | 唯一不污染入参的地方，应推广到全部 |
| **静音绕过自动播放策略** | 正确理解浏览器策略 |
| **`sessionStorage` 做交接单** | 生命周期选择正确（不跨标签、关即焚） |
| **`requestAnimationFrame` 后加类** | 正确的过渡动画触发方式 |
| **`window.__NAS_RUNNING__` 单例锁** | 简单有效的幂等 |

---

## 9. 一页速查：改哪里解决什么

| 你遇到的问题 | 改这里 |
| --- | --- |
| 显示"已满分"但实际没学 | `toNumber` @627（加空串判断） |
| 每个课件都播第一节 | `findIndex` @811（加 `String()`） |
| 页面一直自动刷新 | `findVideoElement` @755 + `isFull` @631 |
| 资料学习说"已在进行中"但没反应 | `running` 锁 @878（加 TTL） |
| 资料窗打不开 | `window.open` @897（预开窗/改同标签） |
| 点「获取详细成绩」卡住 | 加 `.catch` @1141 + 重入锁 |
| 列表空白写着"暂无课程信息" | `loadCourses` @1016（加失效清理） |
| 课程分组的组别不对 | `renderCourseList` @380-386 |
| 0 分显示"暂无" | `finalScore \|\| ...` @402 改 `??` |
| 提示文字叠在一起 | `showToast` @272 改单例 |
| 详细成绩显示错误的总分 | `computeTotal` @534 |
| 不知道脚本在干什么 | 补日志（§4 全表） |
| 换成别的学校/域名 | 5 处 URL + `/lnsy/` |
