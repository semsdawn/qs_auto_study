# 01 · 启动、单例与登录门禁

> ⚠️ **历史文档（不随代码更新）**：本文描述的是旧版单文件脚本 `before_super_study_user.js`（行号引用都指向它），
> 与 `src/` 下的现行实现无关，只作为演进历史保留。
> 现行脚本（青书学习面板 · Chalk）的文档在 [userscript](../../userscript/README.md)。
> 旧脚本本体 `before_super_study_user.js` 已在 v0.16.0 从仓库删除，文中的 `文件名:行号` 只作定位记号，不再可跳转。


> 源码区间：`before_super_study_user.js:11-32`（入场）、`267-295`（认证与状态）、`1146-1163`（初始化）
> 返回索引：[docs/README.md](../../README.md)

---

## 1. 入场闸门：三道短路

IIFE 开头两步、共三个 `return`，决定了"这次执行到底要不要干活"：

```js
(function () {
    'use strict';

    if (window.top !== window.self) {
        return;                     // ① iframe 短路
    }
    if (window.__NAS_RUNNING__) {
        return;                     // ② 重复注入短路
    }
    window.__NAS_RUNNING__ = true;  // ③ 立刻置位
```

### ① iframe 短路：`window.top !== window.self`

青书学堂的播放页、成绩页大量使用 `iframe`（video.js 播放器、资料预览器）。脚本 `@match *://*.qingshuxuetang.com/*` 会**注入到每一个 frame**，若不短路，每个 iframe 都会建一套面板，视觉上叠成一片。

这个判断的语义是「**只在顶层窗口运行**」。副作用是：**脚本无法操作 iframe 内部的内容**（播放器若在 iframe 里，`document.querySelector('#vjs_video_3_html5_api')` 找不到）。实际上 `autoPlayVideo` 依赖的 video 元素在主文档里（`#vjs_video_3_html5_api`），所以这个短路是安全的——但这是一个**未写下来的前提假设**。

### ② 重复注入短路：`window.__NAS_RUNNING__`

油猴脚本在 SPA 场景下可能被重复执行（页面不重载、脚本被手动重注入、或某些插件重复注入）。用 `window` 上的全局标志做幂等。

⚠ 两个局限：
1. **标志只存活在当前 document**。整页跳转后 `window` 是全新的，标志归零——这正是脚本跨页续跑能工作的原因（见 [07-state-and-persistence.md](./07-state-and-persistence.md)）。
2. **不防重复 `appendChild`**。若脚本被 `@run-at document-start` 之外的方式二次执行且第一步判断失败（例如 `window` 被隔离，GM 沙箱下 `window` 与页面 `window` 不同），仍可能重复建面板。`@grant GM_addStyle` 会让 Tampermonkey 运行在沙箱里，但 `window.__NAS_RUNNING__` 在沙箱下写入的是**沙箱 window 的副本**——多数现代管理器会做代理，实际能生效，但这是隐性依赖。

---

## 2. 跨页续跑入口（在最前面）

```js
const pendingEbook = sessionStorage.getItem('nas-ebook-pending');
if (pendingEbook) {
    try {
        const course = JSON.parse(pendingEbook);
        if (course && course.courseId) {
            setTimeout(() => startEbookLearning(course), 800);
        }
    } catch (error) {
        sessionStorage.removeItem('nas-ebook-pending');
    }
}
```

这段代码的位置非常靠前（第 22 行），**早于** `styles`、`panel`、以及 `startEbookLearning` 的定义。它能工作靠两点：

1. `startEbookLearning` 是 **function declaration**，在同一 IIFE 作用域内**函数提升**，调用时（800ms 后）已可用。
2. `setTimeout` 延迟 800ms，给 `fetchCourseEbooks` 之前所需的一切（样式注入、面板挂载）留出时间。

### 为什么需要这段

资料学习（ebook）必须先处于**成绩页**（`CourseStudy?...tabType=score`）才能执行（原因见 [06-ebook-flow.md](./06-ebook-flow.md)）。当用户从别处触发时，脚本会：
1. 把课程写入 `sessionStorage['nas-ebook-pending']`
2. 整页跳转到成绩页
3. **新页面重新执行脚本** → 这段代码读到 pending → 800ms 后继续执行 ebook 流程

这是一个**用整页导航实现的"协程"**。整个脚本的跨页续跑都靠这个模式。

### ⚠ 缺陷

| 问题 | 细节 |
| --- | --- |
| **JSON 解析失败静默** | `catch` 里只删 key，不写日志、不 toast。用户永远不知道为什么没动静 |
| **800ms 是猜的** | 若站点在慢网络下 800ms 还没渲染完，`startEbookLearning` 里的 `isOnScorePage` 可能拿到不完整的 `location.search`（实际 `location` 同步可用，风险低），但 `fetchCourseEbooks` 可能过早 |
| **不校验 pending 的新鲜度** | 存的是裸 course 对象，无时间戳。若 pending 是三天前残留（用户手动跳走），仍会执行 |
| **与正常流程竞争** | 若同时 `localStorage` 里也有当前课，两个流程（ebook 续跑 + `loadCourses` 自动学习）会**并行跑**，可能互相跳转打架 |

---

## 3. 登录判定：只读一个 Cookie

```js
function getCookieValue(name) {
    const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
    return match ? decodeURIComponent(match[1]) : '';
}

const accessToken = getCookieValue('AccessToken');
const isLoggedIn = !!accessToken;
```

### 3.1 实现细节

| 细节 | 说明 |
| --- | --- |
| 正则 `(?:^|; )${name}=([^;]*)` | 标准写法，避免误匹配 `XAccessToken` 这类前缀/后缀 |
| `decodeURIComponent` | Cookie 值可能被 URL 编码（JWT 里常见 `%2B` `%2F`） |
| 返回 `''` 而非 `null` | 统一空值语义，`!!''===false` |
| **`isLoggedIn` 是启动时快照** | 常量，**永不更新**。用户中途登录/退出，面板状态不变，直到刷新页面 |
| 名字硬编码 `AccessToken` | 大小写敏感；不同子系统可能用不同 Cookie 名 |

### 3.2 ⚠ `HttpOnly` 不可见问题

如果站点把 `AccessToken` 设成 `HttpOnly`，`document.cookie` **读不到**，脚本会一直认为"未登录"，所有按钮禁用。

实际能工作说明当前站点该 Cookie 是 `HttpOnly=false`。但这是**对站点安全策略的隐性依赖**——站点哪天改成 `HttpOnly`（安全加固的常规操作），脚本会静默失效，且表现为"面板在、按钮全灰、点不动"，极难自查。

### 3.3 更稳的判定方式（备选）

| 方案 | 优点 | 缺点 |
| --- | --- | --- |
| 读 Cookie（现状） | 零请求、同步 | 依赖非 HttpOnly；不校验有效性 |
| 探测接口（如 `CourseData` 返回 401/402） | 真实有效 | 需要异步，初始化要改成两阶段 |
| 读 localStorage 里的用户信息 | 无请求 | 各站点不一致 |

由于 `loadCourses` 本来就会发请求，**最省事的加固是：把 `isLoggedIn` 从常量改成"乐观 + 请求失败降级"**——即先按 Cookie 乐观放行，若 `CourseData` 返回业务错误码（`hr !== 0`）再判定为未登录并回滚 UI。

---

## 4. 全局状态清单（启动时全部初始化）

```js
let courseCache = [];                       // 全量课程（过滤前的原始数据）
const currentCourseKey = 'nas-current-course';  // localStorage 键名常量
let currentCourse = null;                   // 当前目标课程（内存副本）
let currentCourseScore = null;              // 当前课的成绩缓存（避免重复请求）
let learningScheduled = false;              // 5 秒倒计时是否已排过（防重入）
```

| 变量 | 类型 | 生命周期 | 写入者 |
| --- | --- | --- | --- |
| `courseCache` | `Course[]` | 页面级 | `loadCourses` 成功时（1014） |
| `currentCourseKey` | `const string` | — | — |
| `currentCourse` | `Course \| null` | 页面级，与 `localStorage` 同步 | `loadCurrentCourseFromStorage`、卡片按钮、`#nas-clear-current`、`loadCourses` 补字段 |
| `currentCourseScore` | `Score \| null` | 页面级，**不持久化** | `loadCourseDetail` 成功时、卡片按钮点击时清空、取消时清空 |
| `learningScheduled` | `boolean` | 页面级，**不持久化** | `loadCourses` 成功后置 true |

`learningScheduled` 的作用是**防止一次页面生命周期内重复触发自动学习**：

```js
if (!learningScheduled && currentCourse.courseName) {
    learningScheduled = true;
    showToast(`5秒后开始学习：${currentCourse.courseName}`, 3000);
    setTimeout(() => startLearning(currentCourse), 5000);
}
```

因为 `loadCourses` 可能被多次调用（点卡片、点取消、点获取详细成绩后），若不置位，每次都会排一个 5 秒后开跑的任务，导致**多次跳转互相打断**。

⚠ 但它只在内存，**整页跳转后归零**。所以"跳转 → 新页面重新 loadCourses → 又排一个 5 秒任务 → 又跳转"可以形成**无限跳转循环**，只要 `startLearning` 每次的判定都指向"需要跳转"（例如登录得分永远不满 → 每次都跳回成绩页）。这是全脚本最危险的死循环隐患，详见 [04-learning-dispatch.md](./04-learning-dispatch.md) §7。

---

## 5. 初始化主流程（最后 15 行）

```js
document.body.appendChild(fab);
document.body.appendChild(panel);

setButtonsDisabled(!isLoggedIn);

if (isLoggedIn) {
    showToast('已登录，脚本开始运行。');
    loadCurrentCourseFromStorage();
    if (currentCourse) {
        togglePanel(true);
    }
    loadCourses();
} else {
    showToast('请先登录后再使用该脚本。');
    panel.querySelector('#nas-course-list').textContent = '请先登录以加载课程信息';
}

appendLog('面板已初始化');
```

### 分支对照

| 条件 | 面板 | 列表区 | 按钮 | 网络请求 | 日志 |
| --- | --- | --- | --- | --- | --- |
| 已登录 + 有当前课 | **自动展开** | 「正在加载课程信息...」→ 单卡 | 可用 | `CourseData` → `CourseScore` | 「面板已初始化」+ 后续流水 |
| 已登录 + 无当前课 | 收起（点 FAB 才开） | 同上但三分组全量 | 可用 | `CourseData`（不自动拉成绩） | 同上 |
| 未登录 | 收起 | 「请先登录以加载课程信息」 | **全禁用**（除关闭） | **无** | 「面板已初始化」 |

### 顺序上的两个细节

1. **`appendChild` 在 `setButtonsDisabled` 之前**：其实顺序无关（`querySelector` 对游离节点有效），但先挂载更符合直觉。
2. **`appendLog('面板已初始化')` 是最后一行**：确保它是日志区第一条记录，给用户一个"脚本活了"的锚点。这条日志之前的所有 `showToast` 都不会有对应日志——所以日志区第一条永远是它，哪怕实际最先发生的动作是别的。

---

## 6. `loadCurrentCourseFromStorage`：容错式读取

```js
function loadCurrentCourseFromStorage() {
    const storedCourse = localStorage.getItem(currentCourseKey);
    if (!storedCourse) {
        currentCourse = null;
        currentCourseScore = null;
        return;
    }
    try {
        const parsed = JSON.parse(storedCourse);
        if (parsed && parsed.courseId) {
            currentCourse = parsed;
        } else {
            currentCourse = null;
            currentCourseScore = null;
        }
    } catch (error) {
        currentCourse = null;
        currentCourseScore = null;
        localStorage.removeItem(currentCourseKey);   // ← 脏数据自愈
    }
}
```

三层防御，逐级降级：

| 情况 | 处理 |
| --- | --- |
| 无 key | 内存置空，静默 |
| JSON 解析成功但无 `courseId` | 内存置空，**保留**脏 key（下次还会无效） |
| JSON 解析失败 | 内存置空 + **删除**脏 key（自愈） |

⚠ 中间那层不一致：**结构调整导致 `courseId` 丢失时，脏数据会永远留着**，每次启动都白读一次。建议统一为「无效即删」。

---

## 7. 启动时序图

```
油猴注入（document-end / document-idle，默认）
  │
  ├─ 'use strict'
  ├─ top frame? ──否──▶ end
  ├─ __NAS_RUNNING__? ──是──▶ end
  ├─ __NAS_RUNNING__ = true
  │
  ├─ pending ebook? ──是──▶ setTimeout(800) → [新任务：startEbookLearning]
  │
  ├─ 注入 CSS（GM_addStyle | <style>）
  ├─ getCookieValue('AccessToken') → isLoggedIn
  ├─ 建 FAB + panel（innerHTML）
  ├─ define 全部函数（提升）
  ├─ 绑 9 个事件
  ├─ appendChild ×2
  ├─ setButtonsDisabled(!isLoggedIn)
  │
  ├─ isLoggedIn ? ──否──▶ toast(请先登录) + 列表文案 ──▶ log(面板已初始化) ──▶ end
  │
  └─ 是
      ├─ toast(已登录)
      ├─ loadCurrentCourseFromStorage()
      ├─ currentCourse? ──是──▶ togglePanel(true)      ← 自动展开
      ├─ loadCourses()                                  ← 异步，不 await
      └─ log(面板已初始化)
```

注意 `loadCourses()` **没有 `await`**，它是 fire-and-forget。所以「面板已初始化」这条日志会在网络请求返回**之前**打出，用户看到的顺序是对的（先初始化，后加载）。

---

## 8. 这一层的对外契约

| 契约 | 内容 |
| --- | --- |
| 只跑一次 | 每 document 一次（`__NAS_RUNNING__`） |
| 只跑顶层 | 不进 iframe |
| 认证 | `document.cookie` 里的 `AccessToken`，非 HttpOnly |
| 恢复 | `sessionStorage['nas-ebook-pending']` → ebook 续跑；`localStorage['nas-current-course']` → 课程续跑 |
| 失败模式 | 全部静默降级（无抛错、无重试、无用户提示） |
