# 01 · 样式与视觉系统

> ⚠️ **历史文档（不随代码更新）**：本文描述的是旧版单文件脚本 `before_super_study_user.js`（行号引用都指向它），
> 与 `src/` 下的现行实现无关，只作为演进历史保留。
> 现行脚本（青书学习面板 · Chalk）的文档在 [userscript](../../userscript/README.md)。
> 旧脚本本体 `before_super_study_user.js` 已在 v0.16.0 从仓库删除，文中的 `文件名:行号` 只作定位记号，不再可跳转。


> 源码区间：`before_super_study_user.js:34-257`（`styles` 模板字符串）
> 注入方式：`before_super_study_user.js:259-265`
> 返回索引：[docs/README.md](../../README.md)

---

## 1. 注入机制

脚本没有外链 CSS、没有 userstyle、没有构建产物。全部样式是 IIFE 内的一个模板字符串 `styles`（224 行），运行时一次性注入：

```js
if (typeof GM_addStyle === 'function') {
    GM_addStyle(styles);
} else {
    const styleEl = document.createElement('style');
    styleEl.textContent = styles;
    document.head.appendChild(styleEl);
}
```

| 场景 | 走哪条 | 说明 |
| --- | --- | --- |
| Tampermonkey / Violentmonkey，且脚本头声明了 `@grant GM_addStyle` | `GM_addStyle` | 沙箱环境下更稳，不受页面 CSP `style-src` 限制的常见做法 |
| 其它（无 `GM_addStyle`，例如手动 `<script>` 注入、部分浏览器插件） | 手建 `<style>` 追加到 `head` | ⚠ 若宿主站有严格 CSP，会被拦截，面板变成无样式裸 DOM |

设计取舍：**样式与逻辑同文件**，好处是一份文件即装即用，坏处是没法做主题、没法缓存、改色必须改 JS。

---

## 2. 设计令牌（Design Token）

脚本没有 CSS 变量，颜色/圆角都是硬编码字面量。下面把重复出现的值提炼成事实上的令牌表，改动时按表替换即可统一风格：

| 语义 | 值 | 出现处 |
| --- | --- | --- |
| 主色 / 按钮 | `#2b5cff` | `.nas-btn`、`#nas-fab` |
| 主色·浅（次级按钮底） | `#eef2ff` | `.nas-btn.secondary` |
| 深墨（标题文字） | `#1f2a44` | `#nas-header`、`h4/h5`、`.nas-course-title` |
| 正文 | `#2b2f3a` | `.nas-course-item`、`#nas-log` |
| 次级文字 | `#47506a` / `#33405f` | `.nas-course-meta` / `.nas-course-detail` |
| 边框 | `#e4e7ee` | 面板、卡片、日志框、按钮容器 |
| 面板底 | `#ffffff` | `#nas-panel` |
| 分区底 | `#f9fafc` | `#nas-course`、`#nas-log` |
| 浅蓝底 | `#f6f8ff` | `#nas-header`、`.nas-course-detail` |
| 圆角·面板 | `12px` | `#nas-panel` |
| 圆角·卡片 | `8px` / `10px` / `12px` | item / course 容器 / group |
| 圆角·胶囊 | `26px`（FAB）、`999px`（toast） | `#nas-fab`、`#nas-toast` |
| 阴影·面板 | `0 16px 40px rgba(0,0,0,0.2)` | `#nas-panel` |
| 阴影·FAB | `0 10px 24px rgba(0,0,0,0.18)` | `#nas-fab` |
| 阴影·toast | `0 12px 28px rgba(0,0,0,0.25)` | `#nas-toast` |
| 字体栈 | `"Segoe UI", Arial, sans-serif` | `#nas-panel` |
| 主字号 | `12px`（正文/按钮）、`13px`（标题/日志） | 全局 |

> 迁移建议：把上表六七个核心值抽成 `:root { --nas-primary: #2b5cff; ... }`，然后全部 `var(--nas-*)`，主题化就是改一处。

---

## 3. 状态色板（三分组的视觉语言）

课程分组用**整块着色**表达学习状态：左边框 + 标题底色 + 卡片底色三层同色，非常容易扫读。

| 分组 | 语义类 | 边框色 | 标题底 | 标题字 | 卡片底 |
| --- | --- | --- | --- | --- | --- |
| 已通过 | `.nas-group-pass` | `#7ed0a2` | `#dff7ea` | `#0f6a3b` | `#f4fdf8` |
| 在修 | `.nas-group-progress` | `#f2b36a` | `#ffe9cf` | `#8f4f00` | `#fff7ed` |
| 未修 | `.nas-group-pending` | `#7fa2ff` | `#e5edff` | `#1f4bd1` | `#f2f6ff` |

即 绿=通过、橙=进行中、蓝=未开始。三者都是「边框 2px + 8px padding」的同一模板，只换配色，保证结构一致。

附加的状态色：`.nas-score-good`（`#117a43` + `700`），只用于**总分 ≥ 60**，让达标成绩在密密麻麻的数字里跳出来。

---

## 4. 布局骨架

### 4.1 固定定位三件套

```
视口
├── #nas-toast      position: fixed; top:16px; left:50%; translateX(-50%)  z:1000000
├── #nas-panel      position: fixed; right:18px; bottom:80px; 70vw × 70vh     z:999999
└── #nas-fab        position: fixed; right:18px; bottom:18px; 52×52 圆钮     z:999999
```

- `#nas-fab` 是唯一常驻可见元素：圆形、主色、白字「助手」。
- `#nas-panel` 默认 `display:none`，加 `.open` 才 `display:flex`。位于 FAB 正上方（`bottom: 80px` = FAB 的 18 + 52 + 10 间隙），形成「点按钮弹菜单」的空间关系。
- `#nas-toast` 的 z-index 比面板高 1，保证提示永远压在面板之上；`pointer-events:none` 让它无论何时都不挡点击。

### 4.2 面板内部纵向流

```
#nas-panel (flex column, 70vw × 70vh, min 360×320)
├── #nas-header   固定高，左右分栏：标题「自动学习」+「关闭」按钮
└── #nas-body     flex:1; padding:12px 14px; gap:10px; overflow:hidden
    ├── #nas-course        flex:1（吃掉剩余高度）; 内部再 flex column
    │   ├── h4「课程信息」  固定
    │   └── #nas-course-list  flex:1; overflow:auto  ← 唯一可滚区域
    ├── .nas-row           操作按钮行（flex wrap, gap 8）
    ├── #nas-log           高 180px, overflow:auto  ← 第二个可滚区域
    └── #nas-footer        两按钮，两端对齐
```

要点：
- **双层 flex 撑高**：`#nas-body` 和 `#nas-course` 都是 `flex:1`，`#nas-course-list` 也是 `flex:1`，所以窗口拉大时**只有课程列表变高**，日志区和按钮行高度恒定。
- `overflow:hidden` 出现在 `#nas-panel` / `#nas-body` / `#nas-course` 三层，配合最内层 `overflow:auto`，实现「外壳不滚、列表内滚」。
- `min-width:360px / min-height:320px` 保证小窗口下按钮不被压扁；`70vw × 70vh` 让它默认占屏七成又不至于遮死宿主页。

### 4.3 课程卡片内部

```
.nas-course-item            border 1px #e4e7ee, radius 8, padding 8, font 12
├── .nas-course-title       粗体标题（课程名）
├── .nas-course-meta        flex wrap, gap 6/10 —— 状态 / 总评 / 平时 / 学期
├── button.nas-btn.secondary 「开始学习」（仅非「已通过」组）
└── .nas-course-detail      浅蓝底, radius 6, 内含若干 .nas-detail-row
    └── .nas-detail-row     flex wrap, gap 8/12；相邻行 margin-top 4px
```

`.nas-course-detail span { margin-right: 10px }` 是早期写法，与 `.nas-detail-row { gap }` 有轻微重复，属于历史遗留（不影响观感，改版时统一到 gap 即可）。

---

## 5. 完整选择器清单

### id（脚本自身 DOM）

| id | 元素 | 作用 |
| --- | --- | --- |
| `#nas-fab` | `button` | 悬浮球，开合面板 |
| `#nas-panel` | `div` | 面板容器，`.open` 控制显隐 |
| `#nas-header` | `div` | 标题栏 |
| `#nas-body` | `div` | 内容区 |
| `#nas-course` | `div` | 课程区容器 |
| `#nas-course-list` | `div` | 课程列表滚动容器（渲染目标） |
| `#nas-log` | `div` | 日志输出（`appendLog` 写入） |
| `#nas-footer` | `div` | 底部按钮行 |
| `#nas-toast` | `div` | 一次性提示（动态创建/销毁） |
| `#nas-close` `#nas-fetch-detail` `#nas-clear-current` `#nas-test-1..3` `#nas-clear` `#nas-ping` | `button` | 事件绑定目标 |

### class

| class | 归属 | 用途 |
| --- | --- | --- |
| `.nas-btn` | 按钮 | 主按钮样式 + **禁用态选择器** `.nas-btn[disabled]` |
| `.nas-btn.secondary` | 按钮 | 次级按钮（浅底蓝字） |
| `.nas-course-group` | 组容器 | 三分组共用基类 |
| `.nas-group-pass/progress/pending` | 组容器 | 配色修饰类 |
| `.nas-course-item` | 卡片 | 课程卡片（`dataset` 存 courseId 等） |
| `.nas-course-title` | 卡片内 | 课程名 |
| `.nas-course-meta` | 卡片内 | 元信息行 |
| `.nas-course-detail` | 卡片内 | 详细成绩容器（异步填充） |
| `.nas-detail-row` | 详情内 | 详情行 |
| `.nas-score-good` | span | 达标高亮 |
| `.nas-row` | 容器 | 操作按钮行 |

### 伪状态

- `#nas-panel.open { display: flex }` —— 开合唯一开关。
- `#nas-toast.show { opacity: 1 }` —— 配 `transition: opacity .2s ease` 做淡入淡出。
- `.nas-btn[disabled] { opacity: .55; cursor: not-allowed }` —— 未登录时的视觉抑制。

---

## 6. 与宿主页共存

这是油猴脚本最容易被忽略的一层，脚本做了三件事：

1. **全部 id/class 带 `nas-` 前缀**，避免与青书学堂页面样式撞名（撞名最典型的后果是宿主 `button {}` 规则污染面板按钮）。
2. **`z-index` 拉到 999999**，压过常见站点的浮层（客服、公告、视频播放器控件通常 < 100000）。
3. **不改宿主 DOM 结构**，只往 `body` 尾部追加 `#nas-fab`、`#nas-panel` 两个节点；不读宿主样式，不重排宿主布局。

⚠ 反过来的风险：宿主页若有 `* { font-family: ... !important }` 或全局 `button { ... }` 权重更高的规则，面板仍可能被渗透。真要稳，应给 `#nas-panel *` 加一层 `all: revert` 或提高选择器特异度。

---

## 7. 改样式的最小操作路径

| 想改什么 | 改哪里 |
| --- | --- |
| 换主色 | 搜 `#2b5cff`（4 处：FAB、`.nas-btn`、`.nas-btn.secondary` 文字/底、无它） |
| 改面板尺寸 | `#nas-panel` 的 `width/height/min-*`（70vw/70vh/360/320） |
| 改日志高度 | `#nas-log { height: 180px }` |
| 让面板可拖动 | 需要新增 JS（当前无拖动逻辑，仅固定 `right/bottom`） |
| 换分组配色 | 六个 `.nas-group-*` 规则，三组各改 `border-color` + `h5 background/color` + 容器 `background` |
| 去掉「测试 01/02/03」 | 改 `panel.innerHTML` 模板（见 [02-panel-skeleton.md](./02-panel-skeleton.md)）+ 对应 `addEventListener` |
| 支持深色模式 | 当前无 `prefers-color-scheme`，需整体加 `@media` 或迁移到 CSS 变量 |
