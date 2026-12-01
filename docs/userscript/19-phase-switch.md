# 19 · 课件满分之后要立刻换段（v0.13.1）

> 用户报的现象：**课件学习已经 35/35 满分了，脚本还在课件页一节一节地播**，一直不进网络资料。

## 一、现象与现场

打开时抓到的状态：

```
url   = .../CourseShow?...&nodeId=kcjs_2_1     ← 还在课件播放页
phase = 'ebook'                                ← 阶段其实已经翻了
studyScore/studyFull = 35 / 35                 ← 课件分已经满了
pass  = 2, index = 6, round = 2                ← 正在「复看轮」里往下播
video = 播放中 2:07 / 28:57 · 1 倍速
ebook = { state: 'idle', materialId: null, segs: 0 }   ← 资料阶段一步没走
```

也就是说：**状态机认为自己在资料阶段，画面上还在播课件**。这句「复看轮 1 倍速 + 一节 28 分钟」是问题的核心 —— 它不是卡住，是在老老实实播一节「播了也不加分」的视频。

## 二、根因

`onShow()` 里读完成绩、发现课件满分时，原来的写法是：

```js
if (needEbook) {
    st.phase = 'ebook';   // 只翻状态
    QSC.store.write(st);
    QSC.hud.msg('课件学习已满分 · 转网络资料');
}
// ↓ 没有 return，接着往下走
const video = await QSC.player.wait(6000);
D.runVideo(st, video);    // 于是继续把这一节播完
```

注释里当时的理由是「有视频就让它播完，白丢半分钟记录不划算」—— 那是第 1 轮 2 倍速的语境。到了复看轮（1 倍速、整节重放），这句「半分钟」变成了 **28 分钟**，而课件分的上限是 35 分，这 28 分钟一分都不多给。

真正换段的动作只在 `advance()` 里（视频播完之后），所以「满分」和「换段」之间隔了整整一节的时长。

第二个入口也有同样的问题：如果 `phase` 已经是 `ebook`，但当前页还是课件页（换段时的那次跳页被打断、或者用户手动回到课件页），`bootShow() → onShow()` 会**再播一节**。

## 三、改法

| 位置 | 改动 |
| --- | --- |
| `QSC.driver.goAfterStudy(st, m, e, q)`（新增） | 课件满分后统一走这里：`halt()` 停播 → `settle()` 把这一格的账结干净（平台的 `UploadStudyRecordEnd` 照常发）→ `unlock()` / `vital.stop()` / `awake.stop()` → `enterEbook()` 或 `enterQuiz()`；三项都满则 `finish()` 收工 |
| `onShow()` | 满分判定后 **直接 `return D.goAfterStudy(...)`**，不再往下走到 `runVideo` |
| `onShow()` 开头 | 阶段已经翻过去（`phase === 'ebook' / 'quiz'`）时，当前页是上一阶段的残页：直接进对应阶段入口，不再播一节 |
| `_beatCb` 看门狗（6 秒一次） | 兜底：本地状态里 `studyScore >= studyFull` 却还在播 → 立刻换段。分数是「一次会话结算一次」，等到下一页才看见满分时，这一拍就能把半截进度立刻收住 |

「立刻」的代价只有当前那一格的半截记录被结算掉 —— 那段时间本来也不再加分。

## 四、实测（v0.13.1，真站）

| 观察点 | 值 |
| --- | --- |
| 改前 | `phase: ebook` + 还在 `CourseShow` 播 `kcjs_2_1`（上面那段现场） |
| 重载后 | 1.5 秒内从 `CourseShow?...nodeId=kcjs_2_1` 跳到 `CourseStudy?...&tabType=materials` |
| 资料段 | `第 1/7 段 · 本段 9:42 / 10:28`，`记账 begin=1 cont=4`（每 120 秒一次，一次不落） |
| 第一段结算 | `ebookScore 0 → 4`、`segs 1`、进入 `第 2/7 段` |
| HUD | `第 2/7 段 · 本段 1:45 / 10:30 已读 1 段 · 剩 21 分 · 无窗 · 记账 2/5` |
| 单测 | **104/104**（新增 4 条：满分立刻转资料 / 打上「正在离开」标记 / 资料满了转作业 / 三项全满收工） |

## 五、附带发现：`无窗` 也能拿分

ego lite 拦了弹窗，资料窗口打不开，HUD 上显示 `无窗`（`popup: 'blocked'`，走的是 `windowless` 分支：只记账不开窗）。实测：

```
第 1 段 10:28 走完 → 网络资料 0 分 → 4 分
```

也就是 **平台按「记账时长」给资料分，不要求那个窗口真的在前台**。有窗口（`native` / `manual`）当然更好看，但拿分不依赖它。

## 六、相关文件

| 文件 | 改动 |
| --- | --- |
| `src/core/driver.js` | `goAfterStudy()`；`onShow()` 两处提前返回；看门狗兜底 |
| `../../test/fixture-watch.html` | 第 13 节 4 条断言 |
| `dist/qingshu-chalk.user.js` | v0.13.1 |
