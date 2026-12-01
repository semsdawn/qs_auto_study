# 05 · 反馈层：toast 与日志

> ⚠️ **历史文档（不随代码更新）**：本文描述的是旧版单文件脚本 `before_super_study_user.js`（行号引用都指向它），
> 与 `src/` 下的现行实现无关，只作为演进历史保留。
> 现行脚本（青书学习面板 · Chalk）的文档在 [userscript](../../userscript/README.md)。
> 旧脚本本体 `before_super_study_user.js` 已在 v0.16.0 从仓库删除，文中的 `文件名:行号` 只作定位记号，不再可跳转。


> `showToast`：`before_super_study_user.js:272-287`
> `appendLog`：`before_super_study_user.js:329-336`
> 样式：`#nas-toast`（`233-252`）、`#nas-log`（`216-227`）
> 返回索引：[docs/README.md](../../README.md)

---

## 1. 两条反馈通道的分工

脚本有且只有两种向用户反馈的方式，没有 `console.log`、没有 `alert`、没有错误弹窗：

| 通道 | 位置 | 生命周期 | 适合表达 |
| --- | --- | --- | --- |
| **toast** | 视口顶部居中，浮在所有东西之上 | 2.5 秒（可传 duration）后自动消失 | 即时结果、需要立刻注意到的一句话 |
| **日志** | 面板内 `#nas-log`，180px 滚动区 | 常驻，直到手动清空或关页面 | 过程流水、可回溯的历史 |

设计意图很明确：**toast 负责"现在发生了什么"，日志负责"刚才都发生了什么"**。所以几乎所有关键动作都是「toast + appendLog 双写」，例如：

```js
showToast(`已选择课程：${payload.courseName}`);
appendLog(`已选择课程：${payload.courseName}`);
```

---

## 2. `showToast(message, duration)`

```js
function showToast(message, duration) {
    const toast = document.createElement('div');
    toast.id = 'nas-toast';
    toast.textContent = message;
    document.body.appendChild(toast);
    requestAnimationFrame(() => { toast.classList.add('show'); });
    const keep = duration || 2500;
    setTimeout(() => {
        toast.classList.remove('show');
        setTimeout(() => { toast.remove(); }, 200);
    }, keep);
}
```

### 关键实现点

| 细节 | 说明 |
| --- | --- |
| **每次新建节点** | 不复用单例。同一时刻可以有多个 `#nas-toast` 同时存在于 DOM，只是都在同一位置重叠 |
| `requestAnimationFrame` 后再加 `.show` | 保证元素先以 `opacity:0` 完成一次布局，再加类才有过渡动画。若同步加类，浏览器会合并样式计算，动画不触发 |
| 时长默认 2500ms | `duration \|\| 2500`，传 3000 见 `loadCourses` @1046 |
| 淡出 200ms 后再 remove | 与 `transition: opacity 0.2s ease` 对齐，避免"啪"地消失 |
| `pointer-events: none` | 样式里设了，所以 toast 不挡任何点击 |

### ⚠ 已知问题：toast 重叠

因为每次都 `createElement` 且**没有清理旧的**，快速连续触发会叠字。实际触发路径：

- `loadCourses` 里「5秒后开始学习」toast（3000ms）+ 紧接着 `startLearning` 的「预留：准备开始学习」toast → **两个同时可见，文字上下完全重合，读不出来**。
- 初始化时「已登录，脚本开始运行。」+ `loadCurrentCourseFromStorage` 后面板展开，如果再叠一个课程 toast，同样糊成一片。

修复思路（三选一）：
1. 单例：`const el = document.getElementById('nas-toast') || create()`，改文案 + 重置计时器。
2. 队形：多个 toast 纵向堆叠（`top: 16px + index * 46px`）。
3. 节流：同文案 500ms 内只显示一次。

### 文案清单（全脚本 14 处调用）

| 文案 | 场景 | 行 |
| --- | --- | --- |
| 已登录，脚本开始运行。 | 初始化成功 | 1151 |
| 请先登录后再使用该脚本。 | 初始化无 `AccessToken` | 1158 |
| 已选择课程：{name} | 点「开始学习」 | 438 |
| 5秒后开始学习：{name} | 成绩拿到后倒计时 | 1046 |
| 已取消当前学习计划 | 点「取消当前学习」 | 1108 |
| 准备开始学习：{name} | `startLearning` 入口 | 612 |
| 平时成绩已满分，无需学习 | 四项全满 | 645 |
| 登录得分未满，准备进入课程学习页 | 需补登录分 | 651 |
| 课件学习未满，准备执行学习 | 需补课件 | 661 |
| 网络资料学习未满，准备执行学习 | 需补资料 | 668 |
| 课程作业未满，准备执行学习 | 需补作业（实际不动） | 675 |
| 准备跳转成绩页执行网络资料学习 | 资料学习跨页 | 872 |
| 开始获取网络学习资料 | 资料接口前 | 885 |
| 已打开学习资料，{n}分钟后自动关闭 | 资料页已开 | 896 |
| 未发现视频模块，准备跳转下一节 | 课件页无播放器 | 761 |
| 课件视频开始播放（静音 2x） | 播放成功 | 787 |
| 开始获取课件列表 | 课件入口 | 799 |
| 课件列表为空 / 课件列表获取失败 / 课件学习参数缺失 | 课件异常 | 805/828/795 |
| 网络资料学习参数缺失 / 网络资料学习失败 | 资料异常 | 866/914 |

> 观察：所有 toast 都是**陈述句 + 状态**，没有一句告诉用户"你该做什么"。失败类文案（"课件列表获取失败"）没有给出下一步建议。这是一个体验短板。

---

## 3. `appendLog(message)`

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

### 关键实现点

| 细节 | 说明 |
| --- | --- |
| 时间戳 | `toLocaleTimeString()`，跟随系统区域（中文环境形如 `下午8:23:56`）。跨天不区分日期 → 长时间挂着会分不清是哪天 |
| 追加方式 | **字符串拼接后整体赋值** `log.textContent = ...`，不是 `insertAdjacentText` 或建 `<div>` |
| 自动滚底 | `log.scrollTop = log.scrollHeight`，保证最新一行可见 |
| 定位方式 | 每次调用都 `panel.querySelector('#nas-log')`——**没有缓存引用** |
| `white-space: pre-wrap` | 样式里设了，所以 `\n` 能真实换行（用 `textContent` 时这是必须的，否则全挤一行） |

### ⚠ 三个问题

1. **O(n²) 字符串拼接**：每次追加都重建整个字符串。日志量大（比如 `#nas-fetch-detail` 遍历 30 门课 × 每门 2-3 行）时，后几次赋值会越来越慢。量级不大（几十行）时无感，但这是典型反模式。
2. **无上限**：`#nas-log` 只靠 CSS `overflow: auto` 限制可视高度，内容可以无限增长。**没有 `while (log.childNodes.length > N) remove()` 之类的截断**。
3. **每次都查 DOM**：`panel.querySelector('#nas-log')` 在热路径（每次日志）执行。若面板被移除（理论上不会），直接抛错。

### 缓解建议

```js
// 一次性拿到引用
const logEl = panel.querySelector('#nas-log');
// 用节点追加，天然增量
function appendLog(msg) {
    const line = document.createElement('div');
    line.textContent = `[${new Date().toLocaleTimeString()}] ${msg}`;
    logEl.appendChild(line);
    if (logEl.childElementCount > 200) logEl.firstElementChild.remove();
    logEl.scrollTop = logEl.scrollHeight;
}
```

---

## 4. 「清空日志」按钮

```js
panel.querySelector('#nas-clear').addEventListener('click', () => {
    if (!isLoggedIn) return;
    panel.querySelector('#nas-log').textContent = '';
});
```

- 唯一一个**不写 toast** 的操作（清空本身即反馈，合理）。
- 门禁在 `isLoggedIn`，未登录时即使按钮被 `setButtonsDisabled` 禁用，这里还有二次判断（双保险，全脚本统一风格）。

---

## 5. 反馈覆盖率审计

把全脚本的「可能失败」的点与「是否有反馈」对照：

| 失败点 | toast | 日志 | 评价 |
| --- | --- | --- | --- |
| 课程列表请求失败 | ✗ | ✓ `课程加载失败：{msg}` | 列表区还有文字「课程信息加载失败」，三重反馈，最好的一个 |
| 成绩请求失败 | ✗ | ✓ `课程成绩加载失败` | 卡片文字 + 日志，够用 |
| 成绩全空 | ✗ | ✗ | 只有卡片文字「暂无数据」，日志里什么都没有 → **排查困难** |
| 课件树抓取失败 | ✓ | ✓ | 完整 |
| 无视频模块 | ✓ | ✓ | 完整 |
| 资料接口失败 | ✓ | ✓ | 完整 |
| 弹窗被拦截 | ✗ | ✓ `网络资料学习失败：弹窗被拦截` | 有日志，但用户看不到原因（toast 只写"失败"） |
| 429 限流 | ✗ | ✗ | 静默重试，用户只觉得"卡住" |
| 补齐字段失败（缺 teachPlanId） | ✗ | ✗ | 静默，后续拼出 `undefined` URL |
| 卡片缺 `courseId` 被 `fetch-detail` 跳过 | ✗ | ✗ | **完全静默**，用户以为按钮坏了 |

结论：**"静默失败"是这个脚本的主要体验债**。凡是"什么都没发生"的场景，用户都无法判断是没触发、在等待、还是失败了。

---

## 6. 两个通道的共同前提

两者都依赖 `panel` 已经在 DOM 中：

- `appendLog` 用 `panel.querySelector('#nas-log')`——`panel` 是闭包里的变量，即使未挂载也能查到（`querySelector` 在游离节点上照样工作），但用户看不到。
- `showToast` 直接 `document.body.appendChild(toast)`——**只要 body 存在就能显示**，与面板是否打开无关。

这解释了一个行为差异：**面板关着的时候，toast 仍然会弹**（因为挂 body），但日志在面板里看不到。所以"面板关着时脚本还在跑"的感知完全靠 toast。而 toast 只有 2.5 秒 + 会重叠 → 这也是为什么初始化时若无当前课，脚本几乎"看不见地在工作"。

---

## 7. 反馈文案的写作规范（现状归纳，供后续统一）

现有文案可以归纳出三条未成文的规则：

1. **动词开头 + 现在进行时**：「开始获取课件列表」「准备执行学习」「已打开学习资料」。
2. **成功用「已」**：「已登录」「已选择课程」「已取消」。
3. **失败用「XX失败」**：「课程加载失败」「课件列表获取失败」。

缺失的一条：**没有「为什么 + 怎么办」**。建议补成 `{动作}失败：{原因}（{建议}）`，例如 `课件列表获取失败：未获取到课件参数（请刷新页面重试）`。
