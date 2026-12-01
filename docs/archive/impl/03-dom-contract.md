# 03 · DOM 契约

> ⚠️ **历史文档（不随代码更新）**：本文描述的是旧版单文件脚本 `before_super_study_user.js`（行号引用都指向它），
> 与 `src/` 下的现行实现无关，只作为演进历史保留。
> 现行脚本（青书学习面板 · Chalk）的文档在 [userscript](../../userscript/README.md)。
> 旧脚本本体 `before_super_study_user.js` 已在 v0.16.0 从仓库删除，文中的 `文件名:行号` 只作定位记号，不再可跳转。


> 脚本与两类 DOM 打交道：**自己的面板**（写）和**宿主站点的成绩页/课件页**（读）。
> 返回索引：[docs/README.md](../../README.md)

---

## 1. 两个方向，两种风险

| 方向 | 目标 | 风险性质 |
| --- | --- | --- |
| **写出**（脚本 → 宿主 `body`） | 追加 `#nas-fab`、`#nas-panel`，动态建 `#nas-toast` | 低。只增不改，id 全带 `nas-` 前缀 |
| **读入**（宿主页面 → 脚本） | 成绩页的选择器、课件页的 video、URL 参数 | **高**。全部硬编码，站点改版即失效，且**静默失效** |

下面把两个方向都列清。

---

## 2. 脚本自己的 DOM（写出侧）

### 2.1 挂载点

```js
document.body.appendChild(fab);    // #nas-fab
document.body.appendChild(panel);  // #nas-panel
```

⚠ 若 `document.body` 尚不存在（`@run-at document-start`），会抛 `TypeError: Cannot read properties of null`。脚本没有 `@run-at` 声明，Tampermonkey 默认 `document-idle`，所以安全——**但这是对默认值的隐式依赖**。

### 2.2 完整节点树（含动态部分）

```
body
├── (宿主原有内容)
├── button#nas-fab                       ← 常驻
├── div#nas-panel[.open]
│   ├── div#nas-header
│   │   ├── span                         「自动学习」
│   │   └── button#nas-close.nas-btn.secondary
│   └── div#nas-body
│       ├── div#nas-course
│       │   ├── h4                       「课程信息」
│       │   └── div#nas-course-list      ← renderCourseList 的渲染目标
│       │       └── div.nas-course-group.nas-group-{pass|progress|pending} ×3
│       │           ├── h5               「已通过」/「在修」/「未修」
│       │           └── div.nas-course-item[data-course-id][data-teachplan-course-id] ×N
│       │               ├── div.nas-course-title
│       │               ├── div.nas-course-meta
│       │               │   └── span ×4  （第 2 个可能带 .nas-score-good）
│       │               ├── button.nas-btn.secondary   「开始学习」（非已通过组）
│       │               └── div.nas-course-detail
│       │                   └── div.nas-detail-row ×0..2
│       │                       └── span ×3 或 ×4
│       ├── div.nas-row
│       │   └── button.nas-btn#nas-fetch-detail
│       │   └── button.nas-btn.secondary#nas-clear-current
│       │   └── button.nas-btn#nas-test-1 / #nas-test-2 / #nas-test-3
│       ├── div#nas-log                  ← appendLog 的写入目标
│       └── div#nas-footer
│           └── button.nas-btn.secondary#nas-clear
│           └── button.nas-btn#nas-ping
└── div#nas-toast[.show]                 ← 临时，2.5s 后 remove
```

### 2.3 脚本自身的选择器索引

| 选择器 | 使用者 | 用途 |
| --- | --- | --- |
| `#nas-course-list` | `renderCourseList`、`loadCourses`、初始化 | 渲染目标 / 写占位文案 |
| `#nas-log` | `appendLog`、`#nas-clear` | 追加 / 清空 |
| `.nas-btn` | `setButtonsDisabled` | 批量禁用 |
| `.nas-course-item` | `#nas-fetch-detail`、`loadCourses` 兜底 | 遍历卡片 |
| `.nas-course-detail` | `loadCourses`、`#nas-fetch-detail` | 详情容器 |
| `.nas-detail-row` | `loadCourseDetail` | 详情行 |
| `#nas-close` `#nas-fetch-detail` `#nas-clear-current` `#nas-test-1/2/3` `#nas-clear` `#nas-ping` | 事件绑定 | 各按钮 |
| `.nas-course-item[data-course-id="X"][data-teachplan-course-id="Y"]` | `loadCourses` @1035 | 精确定位当前课卡片 |

### 2.4 ⚠ 属性选择器的注入风险

```js
const item = panel.querySelector(
    `.nas-course-item[data-course-id="${displayCourses[0].courseId}"][data-teachplan-course-id="${displayCourses[0].teachingPlanCourseId}"]`
) || panel.querySelector('.nas-course-item');
```

`courseId` 直接插值进选择器字符串。若值含 `"` 或 `]`，会抛 **`SyntaxError`**（`querySelector` 遇到非法选择器是**抛错**，不是返回 null）→ 整个 `loadCourses` 的 `.then` 链中断 → 后续日志和自动学习全部不执行。

课程 ID 是数字时安全，但这是**未经校验的外部数据拼进选择器**。修法：

```js
const item = Array.from(panel.querySelectorAll('.nas-course-item'))
    .find(el => el.dataset.courseId === String(courseId)
             && el.dataset.teachplanCourseId === String(teachingPlanCourseId));
```

或 `CSS.escape()`。

---

## 3. 宿主页面的 DOM（读入侧）

### 3.1 成绩页选择器（`parseScoreHtml` 用 `DOMParser` 解析的是**同构 HTML**，不是在活文档里查）

| 常量/用途 | 选择器 | 类型 |
| --- | --- | --- |
| 总分 | `.caption-title .score` | class 后代 |
| 平时成绩行 | `.caption p`（`textContent` 含「平时成绩」） | class 后代 + 文本匹配 |
| 期末成绩行 | `.caption p`（含「期末成绩」） | 同上 |
| 四个 Summary 表 | `#loginSummaryTbl` `#studySummaryTbl` `#ebookSummaryTbl` `#quizSummaryTbl` | **id** |
| Summary 内满分 | `.title-class-score` | class |
| Summary 内当前分 | `.study-login` | class（**命名误导**） |
| 明细表容器 | `.countUsualScore table tr` | class > 标签 > 行 |
| 明细表标签文本 | `登录得分` `课件学习` `网络资料学习` `课程作业` | 中文文本 |
| 明细表数值 | `.study-login`（该行内） | class |

**脆弱点分级**：

| 风险 | 选择器 | 理由 |
| --- | --- | --- |
| 🔴 极高 | `.study-login` | 名字与用途完全不符（login vs 当前分），说明是"碰巧能用"，站点随手改名就断 |
| 🔴 极高 | `.caption p` + 文本含「平时成绩」 | 文本改一个字（"平时分"）就失配 |
| 🟠 高 | `.caption-title .score` | 结构依赖（两级 class） |
| 🟠 高 | `#loginSummaryTbl` 等 4 个 id | 站点改 id 即断；且**没有 `<table>` 标签限定**（只查 id） |
| 🟡 中 | `.countUsualScore table tr` | 依赖三层结构 |
| 🟡 中 | `.title-class-score` | 单词依赖 |

**全部失效后的表现**：所有字段返回 `''` → `computedTotal` 返回 `''`（若 `usual/final` 也空）→ 上层判「暂无数据」→ 重试 3 次 → 显示「详细成绩：暂无数据」。**用户会以为课程没出分**。

### 3.2 课件页

| 用途 | 选择器 | 风险 |
| --- | --- | --- |
| 视频元素 | `#vjs_video_3_html5_api` | 🔴 **极高**：`3` 是 video.js 的实例序号，同页多个播放器或加载顺序变化就会变成 `_1_` / `_4_` |

```js
function findVideoElement() {
    return document.querySelector('#vjs_video_3_html5_api');
}
```

**这是全脚本最脆的一行**。失效表现：`autoPlayVideo` 走"未发现视频模块"分支 → 立刻跳下一节 → **所有视频都不播，但脚本不停循环**。

更稳的写法：

```js
document.querySelector('#vjs_video_3_html5_api, video[id$="_html5_api"], video.html5-main-video, video')
```

### 3.3 课件树的参数（从 HTML 文本正则提取）

不是 DOM 选择器，而是**文本正则**：

```js
const fullMatch = htmlText.match(/GetCoursewareTree\?id=([^&"']+)&timestamp=(\d+)&sign=([^&"']+)/);
```

| 依赖 | 风险 |
| --- | --- |
| 参数字符串**字面出现在 HTML 里** | 🔴 若站点改成 `data-tree` 属性 + JS 拼接，正则立刻不匹配 |
| 参数**顺序固定** | 🟠 `id` → `timestamp` → `sign`，改序即断 |
| 无引号边界转义 | 🟡 已用 `[^&"']` 处理，尚可 |

### 3.4 URL 参数（`getUrlParams`）

读的是 `location.search`，手写解析：

```js
const query = (url || location.search).replace('?', '');
query.split('&').forEach((item) => {
    const [key, value] = item.split('=');
    if (key) params[key] = value || '';
});
```

| 缺陷 | 影响 |
| --- | --- |
| **不解码** `decodeURIComponent` | 编码值原样返回，`isOnScorePage` 比对可能失配 |
| `split('=')` 截断 | 值含 `=`（base64/sign）被截断 |
| `.replace('?','')` 只替换首个 `?` | 边缘情况 |
| 不处理 `#hash` | hash 会附在最后一个值后面 |
| 不处理空值 | `?a=&b=1` → `a=''`，可接受 |

替代：`new URLSearchParams(location.search)` —— 一行获得全部正确行为，且 `.get()` 返回 `null` 而非 `''`（需注意差异）。

---

## 4. 契约表（改任何一边都要同步）

### 4.1 脚本 ↔ 宿主（成绩页 HTML）

| 数据 | 选择器 | 解析函数 | 若失效 |
| --- | --- | --- | --- |
| 总分 | `.caption-title .score` | `extractNumber` | `total=''` |
| 平时 | `.caption p` ~ 平时成绩 | `extractNumber` | `usual=''` |
| 期末 | `.caption p` ~ 期末成绩 | `extractNumber` | `final=''` |
| 四项 | 4 个 `#*SummaryTbl` + `.title-class-score`/`.study-login` | `extractScoreItem` | 回退表格 |
| 四项（兜底） | `.countUsualScore table tr` + 标签文本 | `extractTableScore` | 全部 `{current:'',total:''}` |

**连锁反应**：全部失效 → `isFull` 收到 `{current:'', total:''}` → `Number('')=0` → `0>=0` → **判满分** → 输出「平时成绩已满分，无需学习」→ **什么也不做**。

这是 DOM 契约失效的**最终后果**，也是必须优先修 `isFull` 的理由。

### 4.2 脚本 ↔ 宿主（课件页）

| 数据 | 位置 | 若失效 |
| --- | --- | --- |
| 视频元素 | `#vjs_video_3_html5_api` | 跳过所有视频 |
| 当前节点 | URL `nodeId` | `-1` → 永远播第一节 |
| 当前课程 | URL `courseId` | 永远判定不符 → 永远跳转 |

### 4.3 脚本内部（改 UI 必须同步）

| 改动 | 必须同步的地方 |
| --- | --- |
| 改 `#nas-course-list` 的 id | `renderCourseList`@365、`loadCourses`@997、初始化@1159 |
| 改 `.nas-course-item` 类名 | `buildCourseItem`@391、`appendGroup`@459、`#nas-fetch-detail`@1119、`loadCourses`@1036 |
| 改 `.nas-course-detail` 类名 | `buildCourseItem`@417、`loadCourses`@1038、`#nas-fetch-detail`@1133 |
| 改 `.nas-btn` 类名 | `setButtonsDisabled`@339；且 `panel.innerHTML` 里所有按钮 |
| 改 `data-course-id` / `data-teachplan-course-id` | `buildCourseItem`@392-393、`#nas-fetch-detail`@1127-1128、`loadCourses`@1036 |
| 改 `.nas-score-good` | `isScoreGood` 返回处 @410/@966 |
| 改 `#nas-log` | `appendLog`@330、`#nas-clear`@1096 |
| 改任意按钮 id | `panel.innerHTML` + 对应 `addEventListener`（共 9 处绑定） |

---

## 5. 页面级 DOM 假设汇总

| 假设 | 位置 | 违反后果 |
| --- | --- | --- |
| `document.body` 存在 | @1146 | 抛错，脚本全废 |
| 顶层 frame | @14 | （已处理） |
| 成绩页 URL 含 `/CourseStudy` | @701 | `isOnScorePage` 恒 false → 无限跳转 |
| 成绩页 URL 有 `tabType=score` | @703 | 同上 |
| 成绩页 URL 有 `courseId` | @705 | 同上 |
| `CourseShow` 页 URL 有 `courseId` | @817 | 永远判定不符 → 永远跳第一节 |
| 视频元素 id 为 `vjs_video_3_html5_api` | @755 | 所有视频被跳过 |
| 课件页 HTML 含 `GetCoursewareTree?id=..&timestamp=..&sign=..` | @713 | 抛「未获取到课件参数」 |
| 成绩页 HTML 含上述 7 个选择器 | @481-512 | 成绩全空 |
| `JSON.stringify(course)` 的键被服务端接受 | @435 | 无（本地存储） |

---

## 6. 三个"静默失效"的链条

把上面所有脆弱点串起来，找出三条最常见的"用户看不到任何报错"的故障链：

### 链条 A：成绩解析失效 → 误判满分

```
站点改 .study-login → extractScoreItem 返回 {current:'',total:''}
  → extractTableScore 也失配 → 同样空
  → detail.login/study/ebook/quiz 全空
  → isFull: Number('')=0, 0>=0 → true ×4
  → "平时成绩已满分，无需学习"
  → 用户看到：一条 toast「已满分」，什么也没做
```

### 链条 B：会话过期 → "暂无数据"

```
Cookie 过期 → CourseScore 返回登录页 HTML
  → parseScoreHtml 全空
  → loadCourseDetail 判"无数据" → 重试 2 次（共 3 次请求）
  → 显示"详细成绩：暂无数据"
  → 用户看到：一直"暂无数据"，日志无任何记录
```

### 链条 C：video id 变化 → 无限跳转

```
video.js 序号变化 → findVideoElement 返回 null
  → "未发现视频模块，准备跳转下一节"
  → location.href = nextUrl
  → 新页面重复 → 又找不到 → 又跳
  → 用户看到：页面每 2 秒刷新一次，永远不停
```

三条链共同特征：**没有任何 catch 会触发**，因为都不是异常，而是"合法的空结果"。这是防御式编程最该覆盖的场景。

---

## 7. 加固建议（按投入产出比排序）

| 投入 | 改动 | 收益 |
| --- | --- | --- |
| 极小 | `findVideoElement` 改成多选择器兜底 | 消除链条 C |
| 极小 | `isFull` 空值返回 false | 消除链条 A 的最终后果 |
| 小 | `getUrlParams` 换 `URLSearchParams` | 消除 URL 解析 4 个缺陷 |
| 小 | 属性选择器改 `dataset` 遍历 | 消除 SyntaxError 风险 |
| 小 | `startLearning` 的 URL 改用 `buildScoreUrl` | 消除重复实现 |
| 中 | 成绩解析加"结构自检"：`total/usual/final/detail` 全空时打日志 `DOM 结构可能已变` | 让链条 B 可见 |
| 中 | 引入 `MutationObserver` 等视频元素出现（替代 800ms 硬等） | 提高播放成功率 |
| 大 | 把宿主选择器全部提成一个 `SELECTORS` 对象 + 文档 + 一份真实的 HTML fixture 做回归测试 | 站点改版时改一处 |
