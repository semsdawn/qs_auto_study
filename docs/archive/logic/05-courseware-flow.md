# 05 · 课件学习流程（抓树 → 跳页 → 播视频）

> ⚠️ **历史文档（不随代码更新）**：本文描述的是旧版单文件脚本 `before_super_study_user.js`（行号引用都指向它），
> 与 `src/` 下的现行实现无关，只作为演进历史保留。
> 现行脚本（青书学习面板 · Chalk）的文档在 [userscript](../../userscript/README.md)。
> 旧脚本本体 `before_super_study_user.js` 已在 v0.16.0 从仓库删除，文中的 `文件名:行号` 只作定位记号，不再可跳转。


> 源码区间：
> `fetchCoursewareTree` `708-736`
> `flattenCoursewareNodes` `738-752`
> `findVideoElement` `754-756`
> `autoPlayVideo` `758-790`
> `startCoursewareLearning` `792-830`
> URL 构造 `681-694`
> 返回索引：[docs/README.md](../../README.md)

---

## 1. 这条链路做什么

```
成绩页（tabType=score）
  │ 判定「课件学习未满」
  ▼
startCoursewareLearning(course)
  │
  ├─ ① GET CourseStudy?...tabType=courseware（整页 HTML）
  │      └─ 正则抓出 GetCoursewareTree?id=&timestamp=&sign=  ← 签名在 HTML 里！
  │
  ├─ ② GET Svc/GetCoursewareTree?id&timestamp&sign  → JSON 树
  │
  ├─ ③ 递归拍平成叶子节点列表（每个叶子 = 一个可播小节）
  │
  ├─ ④ 不在 CourseShow 页 / courseId 不符 → 跳 CourseShow?nodeId=第一节
  │      （整页导航，新页面重新执行脚本）
  │
  └─ ⑤ 在 CourseShow 页 → autoPlayVideo(下一节 URL)
         ├─ 800ms 后找 #vjs_video_3_html5_api
         ├─ 找不到 → 跳下一节
         ├─ 静音 + 2 倍速 + play()
         ├─ pause 事件 → 强制 play()
         └─ ended 事件 → 跳下一节
```

核心套路：**用整页跳转代替"翻页"，用新页面的脚本执行代替"循环"**。所以「播完所有课件」不是一个循环，而是 N 次页面加载。

---

## 2. 抓课件树（两段式请求）

### 2.1 为什么要两段

`Svc/GetCoursewareTree` 需要三个参数：`id`、`timestamp`、`sign`。`sign` 是**服务端渲染进页面 HTML 的签名**，脚本无法自行计算，只能先从课件页 HTML 里"捡"出来。

```js
function fetchCoursewareTree(course) {
    const coursewarePage = `https://degree.qingshuxuetang.com/lnsy/Student/Course/CourseStudy?courseId=${course.courseId}&teachPlanId=${course.teachPlanId}&periodId=${course.periodId}&tabType=courseware`;
    return fetch(coursewarePage, { credentials: 'include' })
        .then((response) => response.text())
        .then((htmlText) => {
            const fullMatch = htmlText.match(/GetCoursewareTree\?id=([^&"']+)&timestamp=(\d+)&sign=([^&"']+)/);
            if (!fullMatch) {
                throw new Error('未获取到课件参数');
            }
            const treeId = fullMatch[1];
            const timestamp = fullMatch[2];
            const sign = fullMatch[3];
            const treeUrl = `https://degree.qingshuxuetang.com/lnsy/Svc/GetCoursewareTree?id=${treeId}&timestamp=${timestamp}&sign=${sign}&_=${timestamp}&_t=${timestamp}`;
            return fetch(treeUrl, {
                method: 'GET',
                credentials: 'include',
                headers: { accept: '*/*', 'x-requested-with': 'XMLHttpRequest' }
            }).then((response) => response.json());
        })
        .then((payload) => {
            if (!payload || payload.hr !== 0 || !payload.data) {
                throw new Error(payload && payload.message ? payload.message : '课件列表获取失败');
            }
            return payload.data;
        });
}
```

### 2.2 正则拆解

```regex
GetCoursewareTree\?id=([^&"']+)&timestamp=(\d+)&sign=([^&"']+)
```

| 组 | 模式 | 捕获 |
| --- | --- | --- |
| 1 | `[^&"']+` | `id`（不吃 `&`、双引号、单引号） |
| 2 | `\d+` | `timestamp`（纯数字） |
| 3 | `[^&"']+` | `sign`（同上） |

设计考量：`[^&"']` 而不是 `[^&]`，是为了防止匹配到 HTML 属性边界的引号。这是**识别出"这段字符串来自 HTML 属性"后做的正确防御**。

### 2.3 ⚠ 脆弱点清单

| 问题 | 后果 |
| --- | --- |
| **参数顺序固定** | 正则要求 `id` 在前、`timestamp` 次、`sign` 最后。站点若调整顺序（如 `sign` 放前面），正则直接不匹配 → 抛「未获取到课件参数」 |
| **`sign` 有有效期** | `timestamp` 通常是签名时间戳，签名可能 N 分钟后失效。先抓页面、再请求树，中间若被限速，可能已过期 |
| **重复浪费一个整页请求** | 每次进来都重新 GET 一次完整的课件页 HTML（几百 KB），只为抓三个参数 |
| **`response.ok` 未检查** | 会话过期返回登录页 → 正则不匹配 → 抛「未获取到课件参数」（错误信息误导：真因是未登录） |
| **`courseId` 不参与树请求** | 树的 `id` 参数来自 HTML，与 `course.courseId` 无关。所以**无法从 URL 判断取到的是哪门课的树**——若会话里当前课与目标课不一致，会抓到别的课的树 |

⚠ 最后一条值得警惕：`tabType=courseware` 的页面用 `courseId/teachPlanId/periodId` 三个参数渲染，所以理论上取的是对的课的树。但脚本**没有任何校验**（比如比对返回树里的课程名）。如果 `teachPlanId` 是 `undefined`（补字段失败），服务端可能回退到"默认课"，脚本会拿着错误的树去跳 `CourseShow`。

### 2.4 响应契约

```ts
type TreePayload = {
  hr: number;                    // 0 = 成功
  message?: string;
  data: {
    nodes: TreeNode[];           // 顶层节点
  };
};

type TreeNode = {
  id?: string | number;          // 叶子才有（供 CourseShow?nodeId=）
  name?: string;
  type?: string;                 // 推断：video / doc / ...
  nodes?: TreeNode[];            // 有子节点 = 章节容器
};
```

判成功：`hr === 0 && data` 都为真。`data.nodes` 若缺失，`flattenCoursewareNodes` 里 `walk(root.nodes || [])` 兜住 → 返回空数组。

---

## 3. 拍平：`flattenCoursewareNodes`

```js
function flattenCoursewareNodes(root) {
    const list = [];
    function walk(nodes) {
        if (!nodes || !nodes.length) return;
        nodes.forEach((node) => {
            if (node.nodes && node.nodes.length) {
                walk(node.nodes);                 // ① 有子节点 → 递归，且不收集自己
            } else if (node.id) {
                list.push({ id: node.id, name: node.name || '', type: node.type || '' });
            }
        });
    }
    walk(root.nodes || []);
    return list;
}
```

| 规则 | 说明 |
| --- | --- |
| 只有**叶子**被收集 | 有子节点的容器节点不进列表 |
| 叶子必须有 `id` | 没 `id` 的叶子被丢弃（无法拼 `CourseShow?nodeId=`） |
| 顺序 = 深度优先前序 | 与界面上展开的章节顺序一致 |

⚠ **`type` 被收集但从未使用**。这意味着**文档类节点（PDF/PPT）也会被当成视频去播**：

```
nodes = [ {id:1,name:'第一章',nodes:[ {id:11,type:'video'}, {id:12,type:'doc'} ]},
          {id:2,name:'第二章',nodes:[ {id:21,type:'video'} ]} ]
→ list = [ {id:11,type:'video'}, {id:12,type:'doc'}, {id:21,type:'video'} ]
```

跳到 `nodeId=12`（文档）时，`findVideoElement()` 找不到 video → `autoPlayVideo` 走"未发现视频模块"分支 → **立刻跳下一节**。所以文档节点会被"跳过"，但**不会计分**（文档类通常需要停留时长）。这是功能缺口，不是崩溃。

---

## 4. 定位当前节与下一节

```js
const currentParams = getUrlParams();
const isCourseShow = location.pathname.includes('/CourseShow');
const currentNodeId = currentParams.nodeId;
const currentIndex = nodes.findIndex((node) => node.id === currentNodeId);
const nextNode = currentIndex >= 0
    ? nodes[(currentIndex + 1) % nodes.length]     // ← 环形：最后一节回到第一节
    : nodes[0];
const nextUrl = buildCourseShowUrl(course, nextNode.id);
```

`getUrlParams`（`681-690`）：

```js
function getUrlParams(url) {
    const params = {};
    const query = (url || location.search).replace('?', '');
    if (!query) return params;
    query.split('&').forEach((item) => {
        const [key, value] = item.split('=');
        if (key) params[key] = value || '';
    });
    return params;
}
```

| 细节 | 说明 |
| --- | --- |
| `.replace('?', '')` | 只替换**第一个** `?`。若有第二个（如 `?a=1?b=2`），会残留——实际不会出现 |
| **不做 `decodeURIComponent`** | 值里的 `%2F` 等保持编码态 |
| `split('=')` 只取前两段 | 值里含 `=`（base64、签名）会被截断！`a=b=c` → `value = 'b'`（丢 `c`） |
| 与 `URLSearchParams` 的关系 | 手写实现，功能弱于标准 API，无必要 |

⚠ **`findIndex` 严格相等**：`node.id === currentNodeId`。若 `id` 是 **数字** 而 URL 参数是 **字符串**（`nodeId=11` → `'11'`），`11 === '11'` 为 `false` → `currentIndex = -1` → `nextNode = nodes[0]`。

后果：**在每一节都判定"当前不在列表里"，于是每次都跳第一节** → 第二节开始无限循环播第一节。这是**极可能已存在的 bug**（`flattenCoursewareNodes` 保留原始 `id` 类型，`getUrlParams` 返回字符串）。

树 JSON 里的 `id` 一般是数字（`{"id": 12345}`），所以：

```
currentIndex = nodes.findIndex(n => n.id === '12345')  // 12345 === '12345' → false
```

→ 永远 `-1` → 永远跳 `nodes[0]`。

**修复（一行）**：
```js
const currentIndex = nodes.findIndex(n => String(n.id) === String(currentNodeId));
```

这个 bug 与 `startCoursewareLearning` 的 `if (!isCourseShow || String(currentParams.courseId) !== String(course.courseId))` 形成对比——**同一函数里，courseId 用了 `String()` 转换，nodeId 忘了**。典型的"改了一半"。

### 环形取模的另一面

`(currentIndex + 1) % nodes.length` → 最后一节播完回到第一节。设计意图：**不知道哪节没看完，就全播一遍（循环）**。因为没有"已完成"标记，只能靠循环兜。代价是可能无限循环（见 [04-learning-dispatch.md](./04-learning-dispatch.md) §7）。

---

## 5. 跳页判定

```js
if (!isCourseShow || String(currentParams.courseId) !== String(course.courseId)) {
    showToast(`跳转到课件：${nodes[0].name || nodes[0].id}`);
    window.location.href = buildCourseShowUrl(course, nodes[0].id);
    return;
}
```

| 条件 | 含义 |
| --- | --- |
| 不在 `CourseShow` 页 | 从成绩页进来 → 必须跳 |
| 在 `CourseShow` 但 `courseId` 不符 | 用户手动切了别的课 → 校正回目标课 |
| 都在 | 直接播当前节 |

⚠ `courseId` 参数来自 URL，但 `CourseShow` 页面**是否带 `courseId` 参数**没被验证。若该页 URL 只有 `nodeId`，则 `currentParams.courseId` 为 `undefined` → `String(undefined) !== String(course.courseId)` → **永远判定不符 → 永远跳第一节** → 又是一种死循环。

（`buildCourseShowUrl` 自己会拼上 `courseId`，所以脚本跳过去时 URL 一定带 `courseId`。但用户从站点侧边栏点进课件时，站点的 URL 未必带。）

---

## 6. 视频控制：`autoPlayVideo`

```js
function findVideoElement() {
    return document.querySelector('#vjs_video_3_html5_api');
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

### 手段拆解

| 手段 | 代码 | 目的 |
| --- | --- | --- |
| 静音 | `video.muted = true` | 绕过浏览器**自动播放策略**（muted 才允许 `play()` 无用户手势） |
| 2 倍速 | `video.playbackRate = 2` | 缩短实际耗时 |
| 兜底重试 | `play().catch(...)` 再 play 一次 | 应对视频源未就绪导致的 `NotAllowedError` / `AbortError` |
| 防暂停 | `pause` 事件 → 立即 `play()` | 用户/站点脚本暂停后自动续播 |
| 自动下一节 | `ended` → 跳 `nextUrl` | 串起整条播放链 |
| 延迟 800ms | `setTimeout` | 等 video.js 初始化完 DOM |

### ⚠ 问题清单

| # | 问题 | 细节 |
| --- | --- | --- |
| 1 | **`#vjs_video_3_html5_api` 是硬编码的自动序号** | video.js 的元素 id 形如 `vjs_video_{N}_html5_api`，`N` 由页面上创建顺序决定。换一个页面/多一个 player，就可能变成 `_1_` 或 `_4_` → `findVideoElement()` 返回 `null` → 直接跳下一节（**视频根本没播，但脚本以为播过了**） |
| 2 | **跳下一节 = 放弃当前节** | 找不到 video 时不做重试、不等待，直接跳。若 video.js 加载慢于 800ms，整节课被跳过 |
| 3 | **`pause` 挂死循环风险** | 若视频真的无法播放（源 404），`play()` 立即触发 `pause` → 又 `play()` → 无限循环，控制台刷错 |
| 4 | **`ended` 只跳一次，但 listener 可能被重复添加** | 若 `autoPlayVideo` 被调多次（比如脚本重复执行），会挂多个 `ended` → 跳转多次（第一次已导航，后续无效） |
| 5 | **`playbackRate = 2` 可能影响计分** | 若站点按"实际播放时长/视频总时长"计分，2 倍速会让"观看时长"减半 → 可能被判未完成或只加一半分 |
| 6 | **`muted` 被站点重置后无监听** | 有些播放器会周期性重设 `muted`；脚本只在开始时设一次 |
| 7 | **不处理 `seeking`** | 用户可以拖动进度条，脚本不阻止也不校正 |
| 8 | **`ended` 时不等 score 上报** | 站点通常在播放过程中定时上报（每 15–30 秒），`ended` 后立即跳走可能丢失最后一次上报 |

### 更稳的取 video 方式

```js
function findVideoElement() {
    return document.querySelector('video.html5-main-video, video[id$="_html5_api"], #vjs_video_3_html5_api, video');
}
```

用属性后缀选择器 `[id$="_html5_api"]` 匹配任意序号，再兜底裸 `video`。这是**一行就能显著提升鲁棒性**的改动。

---

## 7. 完整时序（跨 3 个页面加载）

```
【页面 1：成绩页】
脚本启动 → loadCourses → loadCourseDetail → 5s → startLearning
  └─ needsStudy → startCoursewareLearning
        ├─ GET CourseStudy?tabType=courseware  （整页 HTML）
        ├─ 正则 → id/timestamp/sign
        ├─ GET Svc/GetCoursewareTree → JSON
        ├─ flatten → [n1, n2, n3]
        └─ 不在 CourseShow → location.href = CourseShow?nodeId=n1.id
                                        │
【页面 2：CourseShow?nodeId=n1】          ▼
脚本启动 → loadCourses → loadCourseDetail → 5s → startLearning
  └─ needsStudy → startCoursewareLearning
        ├─ GET 课件页（又一次！）+ 抓树（又一次！）
        ├─ flatten → [n1,n2,n3]
        ├─ 在 CourseShow 且 courseId 匹配
        └─ currentIndex = findIndex('n1')  ← ⚠ 类型不匹配则为 -1
             └─ nextNode = nodes[0] = n1（本该是 n2）
        └─ autoPlayVideo(CourseShow?nodeId=n1)
               ├─ 800ms → video
               ├─ muted + 2x + play
               └─ ended → location.href = CourseShow?nodeId=n1  ← 回到自己！
                                        │
【页面 3..N】重复页面 2                      ▼
```

**注意每次页面加载都会重新走一遍 `loadCourses` + `loadCourseDetail` + 5 秒倒计时**。所以每个课件小节的实际开销是：3 个请求（CourseData、CourseScore、课件页）+ 1 个树请求 + 5 秒空等 + 视频时长。N 个课件 = N × 全部开销。

这是一个**低效但可用的设计**。优化方向：把树缓存在 `sessionStorage`，把"当前进度索引"也缓存，跳过 5 秒倒计时。

---

## 8. 三个 URL 构造器

```js
function buildCourseShowUrl(course, nodeId) {
    return `https://degree.qingshuxuetang.com/lnsy/Student/Course/CourseShow?teachPlanId=${course.teachPlanId}&periodId=${course.periodId}&courseId=${course.courseId}&nodeId=${nodeId}`;
}

function buildScoreUrl(course) {
    return `https://degree.qingshuxuetang.com/lnsy/Student/Course/CourseStudy?courseId=${course.courseId}&teachPlanId=${course.teachPlanId}&periodId=${course.periodId}&tabType=score`;
}
```

| 问题 | 说明 |
| --- | --- |
| 域名 + `/lnsy/` 硬编码 | 换学校/换域名必须改所有 URL |
| 无 `encodeURIComponent` | `courseName` 没进 URL，其余都是数字 ID，风险低 |
| `undefined` 直接入 URL | 缺字段时拼出 `teachPlanId=undefined`，服务端可能报错或回退默认 |
| 参数顺序不一致 | `CourseShow` 是 `teachPlanId→periodId→courseId→nodeId`，`CourseStudy` 是 `courseId→teachPlanId→periodId`。无功能影响，但说明是手写的 |
| `startLearning` 内还有第三处内联 | 见 [04-learning-dispatch.md](./04-learning-dispatch.md) §6.1 |

---

## 9. 这一层的对外契约

| 契约 | 内容 |
| --- | --- |
| 前置 | `course` 必须有 `courseId`/`teachPlanId`/`periodId`（否则日志「课件学习参数缺失」） |
| 副作用 | 可能整页跳转（不可取消） |
| 成功判定 | **无**。脚本从不验证"这一节是否真的完成/加分" |
| 终止条件 | 依赖外部计分；脚本自身只有一个环形 `%` 兜底 |
| 最大风险 | ① `nodeId` 类型不匹配导致反复播第一节 ② `#vjs_video_3` 序号变化导致跳过所有视频 ③ 环形无上限导致无限播放 |
