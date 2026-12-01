# 02 · 面板骨架与 DOM 结构

> ⚠️ **历史文档（不随代码更新）**：本文描述的是旧版单文件脚本 `before_super_study_user.js`（行号引用都指向它），
> 与 `src/` 下的现行实现无关，只作为演进历史保留。
> 现行脚本（青书学习面板 · Chalk）的文档在 [userscript](../../userscript/README.md)。
> 旧脚本本体 `before_super_study_user.js` 已在 v0.16.0 从仓库删除，文中的 `文件名:行号` 只作定位记号，不再可跳转。


> 源码区间：`before_super_study_user.js:297-327`（FAB + 面板 `innerHTML`）
> 挂载：`before_super_study_user.js:1146-1147`
> 开合：`before_super_study_user.js:1062-1075`
> 返回索引：[docs/README.md](../../README.md)

---

## 1. 两个根节点

脚本只往页面塞两个元素，且都在 `body` 末尾（顺序：先 FAB，后面板）：

```js
document.body.appendChild(fab);
document.body.appendChild(panel);
```

### 1.1 FAB（悬浮球）

```js
const fab = document.createElement('button');
fab.id = 'nas-fab';
fab.textContent = '助手';
fab.title = '打开自动学习面板';
```

- 用 `createElement` + `textContent`，不走 `innerHTML`，无注入风险。
- `title` 提供 hover 提示，`textContent` 是常驻可见文案，**没有图标**（纯文字，避免资源请求）。
- 样式见 `#nas-fab`：52×52 圆形、主色底、白字 20px、`box-shadow` 提升层次感、`cursor:pointer`。

### 1.2 面板

```js
const panel = document.createElement('div');
panel.id = 'nas-panel';
panel.innerHTML = `...`;   // 见下
```

用 `innerHTML` 一次性建好静态骨架，后续所有变化都在**子节点内部**发生，面板本身不再重建。优点是结构集中、易读；代价是模板与 CSS 分居两处（`styles` 里 224 行 / 这里 23 行），改结构时要两头对。

---

## 2. `innerHTML` 模板原文

```html
<div id="nas-header">
    <span>自动学习</span>
    <button class="nas-btn secondary" id="nas-close">关闭</button>
</div>
<div id="nas-body">
    <div id="nas-course">
        <h4>课程信息</h4>
        <div id="nas-course-list">尚未加载</div>
    </div>
    <div class="nas-row">
        <button class="nas-btn" id="nas-fetch-detail">获取详细成绩</button>
        <button class="nas-btn secondary" id="nas-clear-current">取消当前学习</button>
        <button class="nas-btn" id="nas-test-1">测试 01</button>
        <button class="nas-btn" id="nas-test-2">测试 02</button>
        <button class="nas-btn" id="nas-test-3">测试 03</button>
    </div>
    <div id="nas-log"></div>
    <div id="nas-footer">
        <button class="nas-btn secondary" id="nas-clear">清空日志</button>
        <button class="nas-btn" id="nas-ping">连通性</button>
    </div>
</div>
```

### 结构解读

| 区块 | 节点 | 初始内容 | 谁是它的写入者 |
| --- | --- | --- | --- |
| 标题栏 | `#nas-header` | 「自动学习」+ 关闭 | 静态，从不改 |
| 课程区 | `#nas-course` / `#nas-course-list` | 「尚未加载」 | `renderCourseList`（整块替换）、`loadCourses`（加载中/失败文案）、初始化分支（未登录文案） |
| 操作行 | `.nas-row` | 5 个按钮 | 静态，只改 `disabled` |
| 日志区 | `#nas-log` | 空 | `appendLog`（追加）、`#nas-clear`（清空） |
| 底部行 | `#nas-footer` | 清空日志 / 连通性 | 静态 |

---

## 3. 按钮清单与语义

| id | 文案 | 样式类 | 语义 | 登录门禁 | 绑定处 |
| --- | --- | --- | --- | --- | --- |
| `#nas-close` | 关闭 | `secondary` | 收起面板 | 否（唯一免门禁按钮） | 1077 |
| `#nas-fetch-detail` | 获取详细成绩 | 主 | 遍历当前列表所有卡片，逐个拉成绩 | 是 | 1113 |
| `#nas-clear-current` | 取消当前学习 | `secondary` | 清 `localStorage` 当前课 + 重载列表 | 是 | 1103 |
| `#nas-test-1/2/3` | 测试 01/02/03 | 主 | **占位**：只写一行日志 | 是 | 1082/1086/1090 |
| `#nas-clear` | 清空日志 | `secondary` | `#nas-log` 置空 | 是 | 1094 |
| `#nas-ping` | 连通性 | 主 | **占位**：只写一行「连通性正常」 | 是 | 1098 |

三个「测试」按钮和「连通性」是**开发期残留的烟囱**：不请求任何东西、不改任何状态，只 `appendLog`。它们的存在说明脚本是按「先搭面板、逐块填功能」的顺序长出来的（脚本头 `@version 0.1` 也印证）。清理它们不影响任何真实功能，见 [05-issues-and-refactor.md](../impl/05-issues-and-refactor.md)。

---

## 4. 开合逻辑

```js
function togglePanel(open) {
    if (open === undefined) {
        panel.classList.toggle('open');      // 三态：不传参 = 翻转
    } else if (open) {
        panel.classList.add('open');         // true  = 打开
    } else {
        panel.classList.remove('open');      // false = 关闭
    }
}
```

调用点：

| 调用 | 传参 | 场景 |
| --- | --- | --- |
| FAB 点击 @1072 | 无 | 用户手动开合 → 翻转 + 日志「面板切换」 |
| `#nas-close` @1077 | `false` | 强制收起 |
| 初始化 @1154 | `true` | 已登录且 `localStorage` 里有当前课 → **自动展开**，让用户立刻看到正在学哪门课 |

设计意图：有「当前学习目标」时省掉一次点击，没有时保持安静（不打扰宿主页）。这是脚本里唯一的"主动弹脸"逻辑，且条件很克制。

### 显隐实现

`.open { display: flex }` vs 默认 `display: none`——**没有过渡动画**。开关是瞬时的，视觉上略生硬（`#nas-toast` 有 `opacity` 过渡，面板没有）。若要加，应把 `display` 换成 `opacity + visibility + transform: translateY(8px)`。

---

## 5. z-index 层级

```
1000000  #nas-toast       ← 最高，提示永远可见
 999999  #nas-panel       ← 面板
 999999  #nas-fab         ← 悬浮球（同层；FAB 在面板之后 append，DOM 顺序靠后）
```

FAB 与 panel z-index 相同但 panel 先 append，因此**面板在 DOM 树中更靠前**，理论上 FAB 会盖在面板上——实际不会视觉冲突，因为二者几何位置不重叠（面板 `bottom:80px` 起，FAB 到 `bottom:18px`+52px = 70px 顶）。属于"能跑但依赖坐标巧合"的设计，改尺寸时需要重新确认。

---

## 6. 静态骨架 + 动态填充的边界

理解这个边界是改 UI 的前提：

| 层 | 由谁写 | 何时 |
| --- | --- | --- |
| **骨架**（id 节点、按钮、固定文案） | `panel.innerHTML` 一次 | 脚本启动，一次 |
| **列表内容** | `renderCourseList` | 每次 `loadCourses()` 成功 |
| **列表占位态** | `list.textContent = ...` | 加载中 / 失败 / 未登录 |
| **卡片内详情** | `loadCourseDetail` 直接改 `detailEl.innerHTML` | 每次详情加载 |
| **日志** | `appendLog` 追加 | 全流程任意点 |
| **toast** | `showToast` 动态建/删 `#nas-toast` | 全流程任意点 |

⚠ 注意 `#nas-course-list` 的**双重身份**：有时用 `textContent` 写纯文本（加载态），有时用 `innerHTML=''` + 逐节点构建（渲染态）。所以任何"读列表内容"的代码都不能假设它是文本或结构，只能靠 `querySelectorAll('.nas-course-item')` 取卡片。`#nas-fetch-detail` 正是这么做的（@1119）。

---

## 7. 面板与宿主页的关系

- 面板**不做**任何"贴近宿主元素"的定位（不跟随播放器、不贴侧边栏），纯粹 `fixed` 右下角。
- 宿主页滚动时面板不动（`position: fixed`）。
- 宿主页若有自己的右下角浮层（客服气泡、返回顶部），可能视觉重叠——脚本没有做避让，也没有提供拖动。这是可预见的用户抱怨点。
- 面板**不阻止**宿主页事件：没有 `stopPropagation`、没有遮罩层。点击面板外部不会关闭面板。

---

## 8. 改结构时要注意的三处联动

1. **删/改按钮 id** → 必须同步改 `panel.querySelector('#id').addEventListener(...)`（1077–1144 区段），否则抛 `Cannot read properties of null`，整个 IIFE 中断，面板直接不出现。
2. **改 `#nas-course-list` 的 id** → `renderCourseList`（365）、`loadCourses`（997）、初始化分支（1159）三处 `querySelector` 全部失效，列表永远空。
3. **改 `.nas-btn` 类名** → `setButtonsDisabled` 的批量禁用选择器 `panel.querySelectorAll('.nas-btn')`（339）失效，未登录时按钮仍可点（虽然各 handler 内部还有 `isLoggedIn` 二次校验兜底）。

> 通用教训：这个脚本的 UI 契约**只靠字符串**维系，没有常量表。任何一次改名都是"三处以上同步修改"的散弹式改动。重构第一步应把这些 id/class 提成常量对象（见 [05-issues-and-refactor.md](../impl/05-issues-and-refactor.md)）。
