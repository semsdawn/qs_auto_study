# 04 · 逐段代码走读

> ⚠️ **历史文档（不随代码更新）**：本文描述的是旧版单文件脚本 `before_super_study_user.js`（行号引用都指向它），
> 与 `src/` 下的现行实现无关，只作为演进历史保留。
> 现行脚本（青书学习面板 · Chalk）的文档在 [userscript](../../userscript/README.md)。
> 旧脚本本体 `before_super_study_user.js` 已在 v0.16.0 从仓库删除，文中的 `文件名:行号` 只作定位记号，不再可跳转。


> 按源码行号线性推进，每段给出：**干什么 / 关键点 / 坑**。
> 适合配合编辑器打开 `before_super_study_user.js` 对照阅读。
> 返回索引：[docs/README.md](../../README.md)

---

## 段 0 · 文件头（1-9）

```js
// ==UserScript==
// @name         新自动学习面板
// @namespace    http://tampermonkey.net/
// @version      0.1
// @description  带测试与日志的悬浮面板
// @author       你
// @match        *://*.qingshuxuetang.com/*
// @grant        GM_addStyle
// ==/UserScript==
```

| 项 | 观察 |
| --- | --- |
| `@version 0.1` | 从未升级，但代码里已有完整的多流程实现 → 版本号失真 |
| `@description` | 「带测试与日志的悬浮面板」——描述的只是 UI，没说核心功能（自动学习） |
| `@author` | 「你」——占位符没填 |
| `@match` | `*://*.qingshuxuetang.com/*`，通配全部子域 + 全部路径。范围偏大（会注入到所有子域的每一页，包括帮助中心、商城等） |
| `@grant GM_addStyle` | 唯一授权，意味着**运行在沙箱里**（Tampermonkey 的 `MAIN_WORLD` 之外的隔离环境） |
| **缺 `@run-at`** | 默认 `document-idle`，依赖这个默认值（见段 12 的 `document.body`） |
| **缺 `@noframes`** | 靠代码里 `window.top !== window.self` 手动短路（段 1） |

---

## 段 1 · 入场闸门（11-20）

```js
(function () {
    'use strict';

    if (window.top !== window.self) {
        return;
    }
    if (window.__NAS_RUNNING__) {
        return;
    }
    window.__NAS_RUNNING__ = true;
```

- `'use strict'` 在函数内，不是文件级（因为油猴包裹）。
- **两个短路**：非顶层 frame、已运行过。
- `__NAS_RUNNING__` 只在当前 document 有效 → 整页跳转后归零（这是跨页续跑的前提）。

详见 [../../../archive/logic/01-bootstrap-and-auth.md](../logic/01-bootstrap-and-auth.md)。

---

## 段 2 · 跨页续跑入口（22-32）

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

**位置非常反直觉**：在任何函数定义之前。能工作靠两点：
1. `startEbookLearning` 是函数声明 → 提升；
2. 800ms 后才调用 → 那时 `panel` 已建好。

⚠ 若把 800 改成 0，`startEbookLearning` 内部的 `appendLog` 会在 `panel.innerHTML` 之前执行 → `querySelector('#nas-log')` 返回 null → 抛错。**这个延时是功能性的，不是可有可无的**。

---

## 段 3 · 样式表（34-257）

```js
    const styles = `
        #nas-fab { ... }
        #nas-panel { ... }
        ...
    `;
```

224 行模板字符串，36 条规则。详见 [../../../archive/ui/01-style-system.md](../ui/01-style-system.md)。

**走读要点**：这是一坨纯数据，可以整段跳过，只需记住它定义了哪些 id/class（§5 有清单）。

---

## 段 4 · 注入（259-265）

```js
    if (typeof GM_addStyle === 'function') {
        GM_addStyle(styles);
    } else {
        const styleEl = document.createElement('style');
        styleEl.textContent = styles;
        document.head.appendChild(styleEl);
    }
```

- 双路径：有 `GM_addStyle` 用它（不受 CSP 限制），否则手建 `<style>`。
- ⚠ fallback 分支若遇 CSP `style-src 'self'`，样式被拒 → 面板裸奔。
- ⚠ `document.head` 若不存在（极早期执行）会抛错，实际不会（`document-idle`）。

---

## 段 5 · Cookie 与 toast（267-287）

```js
    function getCookieValue(name) {
        const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
        return match ? decodeURIComponent(match[1]) : '';
    }

    function showToast(message, duration) {
        const toast = document.createElement('div');
        toast.id = 'nas-toast';
        toast.textContent = message;
        document.body.appendChild(toast);
        requestAnimationFrame(() => {
            toast.classList.add('show');
        });
        const keep = duration || 2500;
        setTimeout(() => {
            toast.classList.remove('show');
            setTimeout(() => {
                toast.remove();
            }, 200);
        }, keep);
    }
```

| 要点 | 说明 |
| --- | --- |
| 正则 `(?:^|; )` | 防止误匹配 `XAccessToken=` |
| `decodeURIComponent` | Cookie 可能 URL 编码 |
| toast 每次新建 | **无单例** → 快速连续触发会叠字 |
| `requestAnimationFrame` | 先布局后加类，才能触发 CSS 过渡 |
| 200ms 后 remove | 与 `transition: opacity .2s` 对齐 |

---

## 段 6 · 全局状态（289-295）

```js
    const accessToken = getCookieValue('AccessToken');
    const isLoggedIn = !!accessToken;
    let courseCache = [];
    const currentCourseKey = 'nas-current-course';
    let currentCourse = null;
    let currentCourseScore = null;
    let learningScheduled = false;
```

**这一行是理解全脚本的关键**：`isLoggedIn` 是 **`const`**（启动时快照，永不更新）。

`learningScheduled` 不持久化 → 跨页失效 → 挡不住跨页死循环。

---

## 段 7 · 面板骨架（297-327）

```js
    const fab = document.createElement('button');
    fab.id = 'nas-fab';
    fab.textContent = '助手';
    fab.title = '打开自动学习面板';

    const panel = document.createElement('div');
    panel.id = 'nas-panel';
    panel.innerHTML = `...23 行 HTML...`;
```

FAB 用 `textContent`（安全），panel 用 `innerHTML`（静态模板，无用户数据，安全）。

⚠ 这里的 9 个 id 是后续所有事件绑定的锚点，改一个就断一处。

详见 [../../../archive/ui/02-panel-skeleton.md](../ui/02-panel-skeleton.md)。

---

## 段 8 · 日志与工具函数（329-362）

```js
    function appendLog(message) {
        const log = panel.querySelector('#nas-log');
        const now = new Date();
        const stamp = now.toLocaleTimeString();
        const line = `[${stamp}] ${message}`;
        log.textContent = log.textContent ? `${log.textContent}\n${line}` : line;
        log.scrollTop = log.scrollHeight;
    }
```

| 要点 | 说明 |
| --- | --- |
| 每次 `querySelector` | 没缓存引用（小开销，但热路径） |
| 字符串拼接 + 整体赋值 | **O(n²)**，日志多时变慢 |
| `white-space: pre-wrap` | CSS 里设了，所以 `\n` 有效 |
| 无上限 | 内容无限增长 |

```js
    function setButtonsDisabled(disabled) {
        const buttons = panel.querySelectorAll('.nas-btn');
        buttons.forEach((button) => {
            if (button.id === 'nas-close') return;
            button.disabled = disabled;
        });
    }
```

按 `.nas-btn` 批量禁用，豁免 `#nas-close`。**只在初始化调用一次**，之后动态创建的按钮不受影响。

```js
    function createMetaSpan(text, className) { ... }   // 纯工厂
    function formatScore(value) { ... }                // null/undefined/'' → '暂无'
    function isScoreGood(value) {
        const raw = String(value || '').replace(/[^0-9.]/g, '');
        const num = raw ? Number(raw) : NaN;
        return Number.isFinite(num) && num >= 60;
    }                                                   // ≥60 高亮
```

`isScoreGood` 用 `String(value || '')` —— 注意 **`0` 会被 `||` 变成 `''`** → `NaN` → false。所以 0 分不高亮（正确结果，错误路径）。

---

## 段 9 · 列表渲染（364-473）

109 行，内部两个工厂。结构：

```
renderCourseList(courses, options)
├─ 空判断 → '暂无课程信息'
├─ list.innerHTML = ''
├─ 三桶分类（learnStatusName.includes）
├─ buildCourseItem(course, showStart)   ← 定义 @389
├─ appendGroup(title, className, group) ← 定义 @448
└─ appendGroup ×3
```

### 分类逻辑（378-387）—— 缺陷核心

```js
const statusName = course.learnStatusName || '';
if (statusName.includes('已通过')) {
    passed.push(course);
} else if (statusName.includes('在修') || statusName.includes('在学') || statusName.includes('学习')) {
    inProgress.push(course);
} else {
    notStarted.push(course);
}
```

⚠ `'学习'` 太宽：`'可学习'`、`'学习完成'` 都会被归为"在修"。

### 卡片构建（389-446）

```js
item.dataset.courseId = course.courseId || '';
item.dataset.teachplanCourseId = course.teachingPlanCourseId || '';

const finalScore = course.finalScore || course.archivedFinalScore || course.score;
```

⚠ `||` 而非 `??` → **0 分被跳过**。

### 「开始学习」按钮（422-443）

```js
if (showStart) {
    startBtn.addEventListener('click', () => {
        if (!isLoggedIn) return;
        const payload = { ... };
        localStorage.setItem(currentCourseKey, JSON.stringify(payload));
        currentCourse = payload;
        currentCourseScore = null;
        showToast(`已选择课程：${payload.courseName}`);
        appendLog(`已选择课程：${payload.courseName}`);
        loadCourses();
    });
}
```

⚠ `JSON.stringify` 会丢掉 `undefined` 的 `teachPlanId`/`periodId`。

### 分组（448-472）

`showStart` 传的是 `className !== 'nas-group-pass'` → 已通过组无按钮。

---

## 段 10 · 成绩解析（475-558）

```js
const USUAL_WEIGHT = 0.4;
const FINAL_WEIGHT = 0.6;
```

权重是**全局常量**，UI 文案「总分(40/60)」也硬编码。

解析骨架：

```js
function parseScoreHtml(htmlText) {
    const parser = new DOMParser();
    const doc = parser.parseFromString(htmlText, 'text/html');

    // 路径 A: total
    const totalScoreText = doc.querySelector('.caption-title .score')?.textContent || '';
    // 路径 B: usual / final
    const usualText = Array.from(doc.querySelectorAll('.caption p'))
        .find(node => node.textContent.includes('平时成绩'))?.textContent || '';
    const finalText = ... '期末成绩' ...;

    // 原语
    function extractNumber(text) { ... }
    function extractScoreItem(id) { ... }      // #id + .title-class-score / .study-login
    function extractTableScore(label) { ... }  // .countUsualScore table tr
    function computeTotal(u, f) { ... }        // u*0.4 + f*0.6

    // 双来源
    const loginScore = extractScoreItem('loginSummaryTbl');
    const studyScore = extractScoreItem('studySummaryTbl');
    const ebookScore = extractScoreItem('ebookSummaryTbl');
    const quizScore  = extractScoreItem('quizSummaryTbl');
    const loginTableScore = extractTableScore('登录得分');
    ...

    return {
        total, usual, final, computedTotal,
        detail: {
            login: loginScore.current || loginScore.total ? loginScore : loginTableScore,
            ...
        }
    };
}
```

### 最大隐患：`computeTotal`

```js
function computeTotal(usualValue, finalValue) {
    const u = Number(usualValue);
    const f = Number(finalValue);
    if (!Number.isFinite(u) || !Number.isFinite(f)) return '';
    const total = u * USUAL_WEIGHT + FINAL_WEIGHT * f;
    return Number.isInteger(total) ? String(total) : total.toFixed(1);
}
```

⚠ **`Number('')` === `0`**，所以空字符串会算出 `0*0.4 + 79*0.6 = 47.4`，返回一个看似正常的错误分数。应先判 `=== ''`。

### 单数字陷阱：`extractTableScore`

```js
total: numbers.length > 1 ? numbers[numbers.length - 1] : numbers[0] || ''
```

只有一个数字时 `total === current` → 上层 `isFull` 判满分 → **跳过本该补的学习**。

详见 [../../../archive/logic/03-score-parsing.md](../logic/03-score-parsing.md)。

---

## 段 11 · 工具与取数（560-607）

```js
function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function isSameCourse(a, b) {
    if (!a || !b) return false;
    const matchId = String(a.courseId) === String(b.courseId);
    const matchTeach = a.teachingPlanCourseId && b.teachingPlanCourseId
        ? String(a.teachingPlanCourseId) === String(b.teachingPlanCourseId)
        : true;
    return matchId && matchTeach;
}
```

`isSameCourse` 的 `matchTeach` 在任一缺失时返回 `true`（宽松兜底）。

```js
function fetchCourseDetail(course, attempt) {
    if (!courseId || !teachplanCourseId) return Promise.resolve({ error: '参数缺失' });
    const params = new URLSearchParams({ courseId, teachplanCourseId, _: Date.now(), _t: Date.now() });
    return fetch(url, { method: 'GET', credentials: 'include', headers: {...} })
        .then((response) => {
            if (response.status === 429 && currentAttempt < 3) {
                return sleep(1200 * currentAttempt).then(() => fetchCourseDetail(course, currentAttempt + 1));
            }
            return response.text();
        })
        .then((htmlText) => {
            if (typeof htmlText !== 'string') return { error: '响应异常' };
            return parseScoreHtml(htmlText);
        })
        .catch((error) => ({ error: error.message }));
}
```

| 要点 | 评价 |
| --- | --- |
| 永不 reject | ✓ 好设计 |
| 429 退避 | ✓ 但只1.2/2.4s，太短 |
| 无 `response.ok` | ⚠ 4xx/5xx 当成功 |
| 递归重试 | ✓ promise 拍平正确 |

---

## 段 12 · 决策树（609-679）

```js
function startLearning(course) {
    if (!course) return;
    appendLog(`预留：准备开始学习 ${course.courseName || '课程'}`);   // ← 「预留」是遗留文案
    ...
    const finalCourse = { ...course };                                  // 唯一防御性拷贝
    if (!finalCourse.teachPlanId || !finalCourse.periodId) { ...补... }

    const detailSource = currentCourseScore && isSameCourse(finalCourse, currentCourse)
        ? Promise.resolve(currentCourseScore)
        : fetchCourseDetail(finalCourse);                               // ← 无重试

    detailSource.then((score) => {
        if (!score || score.error) { appendLog(...); return; }          // ← 失败即放弃

        function toNumber(v) { const n = Number(v); return Number.isFinite(n) ? n : null; }
        function isFull(detail) {
            const current = toNumber(detail && detail.current);
            const total = toNumber(detail && detail.total);
            if (current === null || total === null) return false;
            return current >= total;                                     // ← '' → 0 → 0>=0 → true
        }

        const needsLogin = !isFull(score.detail.login);
        ...
        if (!needsLogin && !needsStudy && !needsEbook && !needsQuiz) {
            appendLog('平时成绩已满分，无需学习动作');
            showToast('平时成绩已满分，无需学习');
            return;                                                      // ← 数据缺失也会走到这
        }

        if (needsLogin) { ... setTimeout(() => { window.location.href = 内联URL }, 5000); return; }
        if (needsStudy) { startCoursewareLearning(finalCourse); return; }
        if (needsEbook) { startEbookLearning(finalCourse); return; }
        if (needsQuiz)  { appendLog('...预留方法待确认'); showToast('准备执行学习'); return; }  // ← 空实现
    });
}
```

**四分支严格优先级 + 每个都 return** = 一次只做一件事。

详见 [../../../archive/logic/04-learning-dispatch.md](../logic/04-learning-dispatch.md)。

---

## 段 13 · URL 与页面判定（681-706）

```js
function getUrlParams(url) {
    const params = {};
    const query = (url || location.search).replace('?', '');
    if (!query) return params;
    query.split('&').forEach((item) => {
        const [key, value] = item.split('=');      // ← 值含 '=' 被截断
        if (key) params[key] = value || '';        // ← 不解码
    });
    return params;
}
```

```js
function buildCourseShowUrl(course, nodeId) {
    return `...CourseShow?teachPlanId=${course.teachPlanId}&periodId=${course.periodId}&courseId=${course.courseId}&nodeId=${nodeId}`;
}
function buildScoreUrl(course) {
    return `...CourseStudy?courseId=${course.courseId}&teachPlanId=${course.teachPlanId}&periodId=${course.periodId}&tabType=score`;
}
function isOnScorePage(course) {
    if (!location.pathname.includes('/CourseStudy')) return false;
    const params = getUrlParams();
    if (params.tabType !== 'score') return false;
    if (!course || !course.courseId) return false;
    return String(params.courseId) === String(course.courseId);
}
```

三处 URL 拼装、两套参数顺序、无编码、无域名常量。

---

## 段 14 · 课件树（708-752）

```js
function fetchCoursewareTree(course) {
    const coursewarePage = `...CourseStudy?...tabType=courseware`;
    return fetch(coursewarePage, { credentials: 'include' })              // ← 无自定义头
        .then((response) => response.text())
        .then((htmlText) => {
            const fullMatch = htmlText.match(/GetCoursewareTree\?id=([^&"']+)&timestamp=(\d+)&sign=([^&"']+)/);
            if (!fullMatch) throw new Error('未获取到课件参数');            // ← 文案误导
            const [_, treeId, timestamp, sign] = ...; // 实际用 fullMatch[1..3]
            const treeUrl = `...Svc/GetCoursewareTree?id=..&timestamp=..&sign=..&_=${timestamp}&_t=${timestamp}`;
            return fetch(treeUrl, {...}).then(r => r.json());
        })
        .then((payload) => {
            if (!payload || payload.hr !== 0 || !payload.data) {
                throw new Error(payload && payload.message ? payload.message : '课件列表获取失败');
            }
            return payload.data;
        });
}
```

两段式：先 GET 整页 HTML 抓签名，再 GET JSON 树。

```js
function flattenCoursewareNodes(root) {
    const list = [];
    function walk(nodes) {
        if (!nodes || !nodes.length) return;
        nodes.forEach((node) => {
            if (node.nodes && node.nodes.length) {
                walk(node.nodes);                    // 递归，容器不收集
            } else if (node.id) {
                list.push({ id: node.id, name: node.name || '', type: node.type || '' });
            }
        });
    }
    walk(root.nodes || []);
    return list;
}
```

`type` 被收集但从未使用（文档节点会被当视频播）。

---

## 段 15 · 视频控制（754-790）

```js
function findVideoElement() {
    return document.querySelector('#vjs_video_3_html5_api');   // ← 硬编码序号，最脆一行
}

function autoPlayVideo(nextUrl) {
    const attemptPlay = () => {
        const video = findVideoElement();
        if (!video) {
            showToast('未发现视频模块，准备跳转下一节');
            appendLog('未发现视频模块，准备跳转下一节');
            if (nextUrl) window.location.href = nextUrl;
            return;
        }
        video.muted = true;
        video.playbackRate = 2;
        const playPromise = video.play();
        if (playPromise && typeof playPromise.catch === 'function') {
            playPromise.catch(() => {
                video.muted = true;
                video.playbackRate = 2;
                video.play();
            });
        }
        video.addEventListener('pause', () => { video.play(); });
        video.addEventListener('ended', () => {
            if (nextUrl) window.location.href = nextUrl;
        });
        showToast('课件视频开始播放（静音 2x）');
    };
    setTimeout(attemptPlay, 800);
}
```

静音绕过自动播放策略、2 倍速、防暂停、播完跳转。详见 [../../../archive/logic/05-courseware-flow.md](../logic/05-courseware-flow.md)。

---

## 段 16 · 课件学习入口（792-830）

```js
function startCoursewareLearning(course) {
    if (!course || !course.teachPlanId || !course.periodId) {
        appendLog('课件学习参数缺失'); showToast('课件学习参数缺失'); return;
    }
    fetchCoursewareTree(course)
        .then((tree) => {
            const nodes = flattenCoursewareNodes(tree);
            if (!nodes.length) { ...; return; }

            const currentParams = getUrlParams();
            const isCourseShow = location.pathname.includes('/CourseShow');
            const currentNodeId = currentParams.nodeId;
            const currentIndex = nodes.findIndex((node) => node.id === currentNodeId);   // ← 类型严格相等！
            const nextNode = currentIndex >= 0
                ? nodes[(currentIndex + 1) % nodes.length]                              // ← 环形
                : nodes[0];
            const nextUrl = buildCourseShowUrl(course, nextNode.id);

            if (!isCourseShow || String(currentParams.courseId) !== String(course.courseId)) {
                showToast(`跳转到课件：${nodes[0].name || nodes[0].id}`);
                window.location.href = buildCourseShowUrl(course, nodes[0].id);
                return;
            }

            appendLog(`当前课件：${currentNodeId || '未知'}，下一节：${nextNode.id}`);
            autoPlayVideo(nextUrl);
        })
        .catch((error) => {
            appendLog(`课件列表获取失败：${error.message}`);
            showToast('课件列表获取失败');
        });
}
```

### 最关键的 bug（811）

```js
nodes.findIndex((node) => node.id === currentNodeId)
```

`node.id` 来自 JSON（通常是 **number**），`currentNodeId` 来自 URL（一定是 **string**）。

`12345 === '12345'` → **false** → `currentIndex = -1` → `nextNode = nodes[0]` → **永远播第一节**。

对比 3 行之后的 817：

```js
String(currentParams.courseId) !== String(course.courseId)
```

**同一函数里，courseId 做了 `String()` 转换，nodeId 忘了。**这是"改了一半"的典型痕迹。

---

## 段 17 · 网络资料（832-916）

```js
function fetchCourseEbooks(course) {
    const now = Date.now();
    const url = `...CourseEbooks?order=asc&offset=0&limit=10&courseId=${course.courseId}&_=${now}&_t=${now}`;
    return fetch(url, {...})
        .then((response) => response.json())
        .then((payload) => {
            if (!payload || payload.hr !== 0 || !payload.data || !payload.data.data) {
                throw new Error(payload && payload.message ? payload.message : '网络资料获取失败');
            }
            return payload.data.data.rows || [];        // ← 双层嵌套
        });
}

function pickEbookUrl(rows) {
    for (const row of rows) {
        if (!row || !row.extraSources) continue;
        const source = row.extraSources.find((item) => item && item.url);
        if (source && source.url) return source.url;    // ← 不管是否已学完
    }
    return '';
}
```

`startEbookLearning` 的状态机：

```js
function startEbookLearning(course) {
    if (!course || !course.courseId || !course.teachPlanId || !course.periodId) { ...; return; }

    if (!isOnScorePage(course)) {                                   // ① 不在成绩页
        sessionStorage.setItem('nas-ebook-pending', JSON.stringify(course));
        showToast('准备跳转成绩页执行网络资料学习');
        window.location.href = buildScoreUrl(course);
        return;
    }

    sessionStorage.removeItem('nas-ebook-pending');                 // ② 清交接单
    const running = sessionStorage.getItem('nas-ebook-running');    // ③ 查锁
    if (running) { appendLog('网络资料学习已在进行中'); return; }    // ← 无 TTL，永久卡死风险
    sessionStorage.setItem('nas-ebook-running', String(Date.now())); // ④ 上锁

    fetchCourseEbooks(course)
        .then((rows) => {
            const url = pickEbookUrl(rows);
            if (!url) throw new Error('未找到可打开的学习资料');
            const delayMinutes = 5 + Math.floor(Math.random() * 6);  // 5..10 随机
            ...
            const win = window.open(url, '_blank');                  // ← 异步中调用，几乎必被拦截
            if (!win) throw new Error('弹窗被拦截');
            setTimeout(() => {
                try { win.close(); } catch (e) { appendLog('无法自动关闭学习资料窗口'); }
                sessionStorage.removeItem('nas-ebook-running');      // ⑤ 释放
                window.location.href = buildScoreUrl(course);        // ⑥ 回成绩页
            }, delayMs);
        })
        .catch((error) => {
            sessionStorage.removeItem('nas-ebook-running');          // ⑤' 失败释放
            appendLog(`网络资料学习失败：${error.message}`);
            showToast('网络资料学习失败');
        });
}
```

六个步骤，每步一个坑，详见 [../../../archive/logic/06-ebook-flow.md](../logic/06-ebook-flow.md)。

---

## 段 18 · 恢复与详情渲染（918-994）

```js
function loadCurrentCourseFromStorage() {
    const storedCourse = localStorage.getItem(currentCourseKey);
    if (!storedCourse) { currentCourse = null; currentCourseScore = null; return; }
    try {
        const parsed = JSON.parse(storedCourse);
        if (parsed && parsed.courseId) { currentCourse = parsed; }
        else { currentCourse = null; currentCourseScore = null; }      // ← 不删脏 key
    } catch (error) {
        currentCourse = null; currentCourseScore = null;
        localStorage.removeItem(currentCourseKey);                     // ← 删脏 key
    }
}
```

两个分支行为不一致（一个删、一个留）。

```js
function loadCourseDetail(course, detailEl, attempt) {
    const currentAttempt = attempt || 1;
    return fetchCourseDetail(course).then((score) => {
        if (!score || score.error) {
            if (currentAttempt < 3) return sleep(800 * currentAttempt).then(() => loadCourseDetail(course, detailEl, currentAttempt + 1));
            detailEl.textContent = '详细成绩：加载失败';
            appendLog(...);
            return false;
        }
        if (!score.total && !score.usual && !score.final && !score.computedTotal) {
            if (currentAttempt < 3) return sleep(800 * currentAttempt).then(() => loadCourseDetail(course, detailEl, currentAttempt + 1));
            detailEl.textContent = '详细成绩：暂无数据';                    // ← 无日志
            return false;
        }
        detailEl.innerHTML = '';
        // 建 topRow: 总分(40/60) / 平时成绩 / 期末成绩
        // 建 detailRow: 登录得分(a/b) / 课件学习 / 网络资料学习 / 课程作业
        detailEl.appendChild(topRow);
        detailEl.appendChild(detailRow);
        if (isSameCourse(course, currentCourse)) { currentCourseScore = score; }  // 副作用
        return true;
    });
}
```

`return true/false` 是 `loadCourses` 决定"是否自动开跑"的唯一依据。

---

## 段 19 · 课程加载（996-1060）

这是全脚本的枢纽，64 行 5 件事：

```js
function loadCourses() {
    const list = panel.querySelector('#nas-course-list');
    list.textContent = '正在加载课程信息...';
    const url = `...CourseData?_t=${Date.now()}`;
    fetch(url, { method: 'POST', credentials: 'include', headers: {...} })
        .then((response) => response.json())
        .then((payload) => {
            if (!payload || payload.hr !== 0) throw new Error(...);
            const courses = payload.data || [];
            courseCache = courses;                                  // ① 缓存全量

            let displayCourses = courses;                           // ② 过滤
            if (currentCourse && currentCourse.courseId) {
                displayCourses = courses.filter((course) => {
                    const matchId = String(course.courseId) === String(currentCourse.courseId);
                    const matchTeach = currentCourse.teachingPlanCourseId
                        ? String(course.teachingPlanCourseId) === String(currentCourse.teachingPlanCourseId)
                        : true;
                    return matchId && matchTeach;
                });
            }
            renderCourseList(displayCourses, { hideEmptyGroups: !!currentCourse });   // ③ 渲染

            if (currentCourse && displayCourses.length > 0) {
                if (!currentCourse.teachPlanId || !currentCourse.periodId) {          // ④ 自愈
                    currentCourse = { ...currentCourse, teachPlanId: ..., periodId: ... };
                    localStorage.setItem(currentCourseKey, JSON.stringify(currentCourse));
                }
                const item = panel.querySelector(`.nas-course-item[data-course-id="..."][data-teachplan-course-id="..."]`)
                    || panel.querySelector('.nas-course-item');                       // ← 兜底
                const detailEl = item ? item.querySelector('.nas-course-detail') : null;
                if (item && detailEl) {
                    detailEl.textContent = '详细成绩：加载中...';
                    loadCourseDetail(displayCourses[0], detailEl).then((success) => {
                        if (success) {
                            appendLog('当前课程成绩已更新');
                            if (!learningScheduled && currentCourse.courseName) {      // ⑤ 自动开跑
                                learningScheduled = true;
                                showToast(`5秒后开始学习：${currentCourse.courseName}`, 3000);
                                appendLog(`准备开始学习：${currentCourse.courseName}`);
                                setTimeout(() => startLearning(currentCourse), 5000);
                            }
                        }
                    });
                }
            }
            appendLog('课程信息已更新');
        })
        .catch((error) => {
            list.textContent = '课程信息加载失败';
            appendLog(`课程加载失败：${error.message}`);               // ← 无 toast
        });
}
```

---

## 段 20 · 事件绑定（1062-1144）

```js
function togglePanel(open) {
    if (open === undefined) panel.classList.toggle('open');
    else if (open) panel.classList.add('open');
    else panel.classList.remove('open');
}
```

三态设计（toggle / 开 / 关），调用点 3 个。

九个 `addEventListener`，其中 6 个是 `if (!isLoggedIn) return;` 开头。

`#nas-fetch-detail`（1113-1144）的串行链：

```js
let chain = Promise.resolve();
items.forEach((item, index) => {
    ...
    chain = chain
        .then(() => loadCourseDetail(course, detailEl))
        .then(() => sleep(500 + index * 50));       // 递增间隔
});
chain.then(() => appendLog('课程成绩已更新'));      // ← 无 catch
```

详见 [../../../archive/ui/06-interaction-contract.md](../ui/06-interaction-contract.md)。

---

## 段 21 · 挂载与初始化（1146-1163）

```js
    document.body.appendChild(fab);
    document.body.appendChild(panel);

    setButtonsDisabled(!isLoggedIn);
    if (isLoggedIn) {
        showToast('已登录，脚本开始运行。');
        loadCurrentCourseFromStorage();
        if (currentCourse) {
            togglePanel(true);                      // 有目标 → 自动展开
        }
        loadCourses();                              // fire-and-forget
    } else {
        showToast('请先登录后再使用该脚本。');
        panel.querySelector('#nas-course-list').textContent = '请先登录以加载课程信息';
    }

    appendLog('面板已初始化');
})();
```

`loadCourses()` 不 await，所以「面板已初始化」这条日志会在网络请求返回前打印——顺序正确。

---

## 附：阅读路线建议

| 目标 | 段落顺序 |
| --- | --- |
| 只想跑起来 | 0 → 4 → 7 → 21 |
| 想改界面 | 3 → 7 → 9 → 20 |
| 想修 bug | 12（isFull）→ 16（nodeId 类型）→ 15（video id）→ 17（running 锁） |
| 想加功能（如作业） | 12 的 needsQuiz 分支 → 抄 16/17 的结构 |
| 想重构 | 全读，然后看 [05-issues-and-refactor.md](./05-issues-and-refactor.md) |
