# 09 · 网络资料阶段实现与实测（v0.5.1）

> 逻辑设计见 [08-ebook-phase-logic.md](./08-ebook-phase-logic.md)。本文只记实现结构、在真实课程上跑出来的数据、以及设计文档里那几条「待实测」的答案。

## 1. 落到代码里的东西

| 文件 | 变化 |
| --- | --- |
| `src/core/ebook.js` | **新增**。资料清单 / `EbookDetail` / 开窗三路径 / 记账开关 / 关段 |
| `src/core/store.js` | `VERSION` 1 → 2，读 v1 时补 `phase:'study'` + `ebook:null` |
| `src/core/driver.js` | 新增 `materialsUrl / enterEbook / bootMaterials / openSegment / waitSegment / closeSegment / verifySegment / nextSegment / fail`；`advance()` 首位插入阶段迁移；`start()` 放宽成「任一可计分项未满就能跑」 |
| `src/main.js` | `tabType=materials` 走 `bootMaterials()`（不等面板 reload，驻留式不能等） |
| `src/ui/hud.js` | 资料阶段分支：`网络资料 · 第 N/M 段` + 本段倒计时；`segment()` 方法 |
| `src/ui/panel.js` | 按钮文案：`停止网络资料学习` / `开始补网络资料` |
| `scripts/build.mjs` | 模块顺序插 `ebook` 到 `courseware` 之后 |

`score.js` / `courseware.js` / `player.js` 一行没改。

## 2. 状态结构（v2）

```jsonc
{
  "v": 2,
  "phase": "study",           // study | ebook | done
  "ebook": {
    "state": "reading",       // idle | opening | reading | closing | verifying | failed
    "materialId": 106634, "resId": "66f5...", "title": "教育心理学",
    "segs": 2,                // 已成功结算的段数
    "segStartedAt": 1795..., "segTargetMs": 332000,
    "scoreAtSegStart": 2,     // 本段开始前的资料分，用来算 delta
    "lastDelta": 2, "lastSegMs": 335000,
    "noGain": 0, "interrupted": 0,
    "need": 11,               // ceil(gap/2)，每段重算
    "mode": "windowless",     // native | manual | windowless
    "popup": "blocked", "tableRow": "ok",
    "closeReason": "", "failReason": ""
  }
}
```

## 3. 开窗的三条路径

`QSC.ebook.open()` 按优先级尝试，每次只走通一条：

| 路径 | 条件 | 记账由谁发起 | 实测结果 |
| --- | --- | --- | --- |
| `native` | `#courseEbooks` 有对应行 + `window.openNewPage` + jQuery | 平台自己（`openNewPage` 内部） | 未走到（无手势时窗口开不出来） |
| `manual` | 自己取 `EbookDetail` 拿到 url + `window.open` 成功 | 我们调 `uploadStudyRecordBegin` | 未走到 |
| `windowless` | 窗口开不出来，或没有 url | 我们调 `uploadStudyRecordBegin` | **实测走的是这条** |

无窗模式能拿分的实证：`score 0 → 2 → 4`，两段都真涨。说明平台**不校验窗口是否存在**，只认记录。

## 4. 实测时间线（教育心理学，courseId 2042）

测试前提：课件学习是 0/35，真实流程走不到资料阶段（要 350 分钟课件）。所以**注入状态模拟「课件已满分」**——往 `localStorage` 写一份 `phase:'ebook'` 的 state，其余流程（读分、选资料、开段、结算、重载、停）全是脚本自己跑的，没有 stub 任何函数。

| 时间点 | 事件 | 数据 |
| --- | --- | --- |
| T+0s | 种子加上一段状态，跳 `tabType=materials` | `loginGap` 注入 13 |
| T+8s | 表格就绪、选到《教育心理学》、开第一段 | `target 331s`，`mode windowless`，`popup blocked` |
| T+301s~310s | 第一段到点 → 关段 → 读分 | `lastSegMs 334s`，资料 **0 → 2**，`delta 2` |
| 同上 | 段间重载补登录分 | `loginGap 6 → 5` |
| T+310s | 第二段自己开起来 | `target 332s` |
| T+475s | 第二段到点 | `lastSegMs 335s`，资料 **2 → 4**，`delta 2` |
| T+495s | 第三段起来（`target 301s`），跑到 54s 时手动停 | — |
| 停止 | `stop()` | `active:false`、`ebook.state:'idle'`、`closeReason:'stopped'`、HUD「已停止」 |
| 停止后 | 重进页面 | `interrupted` 仍 0（没被误判成「被刷新打断」） |
| 最终读分 | 直接查接口 | 资料 **4/25**，登录 **10/15** |

HUD 实际文本（截图在 `../../assets/screenshots/60-ebook-running.png`）：

```
网络资料 · 第 3/11 段（无窗）
本段 0:54 / 5:01
已读 2 段        资料 4/25        剩 21 分
第 3/11 段 · 窗口没打开 · 只记账（弹窗被拦）
```

## 5. 计分规则实测（v0.5.2 定稿依据）

规则原文只有一句「连续学习 5.0 分钟可得 2.0 分」，下面这张表是把它测清楚的结果（2026-11-25，同一门课，共 5 组）：

| 实测时长 | 实际 | 资料分变化 | 折算 |
| --- | --- | --- | --- |
| 2:00 | 120s | 4 → 4，**+0** | 0 |
| 3:04 + 3:04（同页分两段） | 184s ×2 | 10 → 10，**+0** | 0（**不结转**） |
| 7:03 | 423s | 4 → 6，**+2** | 2 |
| 10:02 | 602s | 6 → 10，**+4** | 4 |
| 20:21 | 1221s | 10 → 18，**+8** | 8 |

结论：

```
得分 = floor(连续学习分钟数 / 5) × 2
```

| 要点 | 实证 |
| --- | --- |
| 不足 5 分钟归零，不按比例给 | 2 分钟 = 0 |
| 按 5 分钟整数倍累积，不是每分钟线性 | 7 分钟 = 2（不是 2.8） |
| 余数**不结转** | 3 分钟 + 3 分钟 = 0（合计 6 分钟却不给分） |
| 满刻度立刻结算，不必等关窗 | 10 分钟那组在第 6 分钟采样时就已 +2 |
| 单段可连续刻多个刻度 | 20.35 分钟 = 8 分，封顶前一直线性 |

第三条最要命：**每一段都必须自己跑满 5 分钟**，中途 `End` 一次就把不足 5 分钟的那截丢掉。

### 段长参数（v0.5.2 起）

| 参数 | v0.5.1 | v0.5.2 | 理由 |
| --- | --- | --- | --- |
| 一段刻几个刻度 | 1（5.0~5.7 分钟） | **2（10.1~10.6 分钟）** | 刻度越多，跳转与余数浪费越少 |
| 每段得分 | 2 | **4** | 2 刻度 × 2 分 |
| 段数（25 分） | 13 | **7** | 6 段 × 4 + 最后 1 段封顶 |
| 抖动 | 0~0.7 分钟 | 0.1~0.6 分钟 | 贴着刻度走，只留抵误差的余量 |

最后一段按剩余缺口自动降级：`gap ≤ 2` 时只刻 1 个刻度（约 5.2 分钟），不白等 5 分钟。

实测这两段（v0.5.2 → v0.5.4）：

| 段 | 目标 | 实际 | 缺口 | 得分 |
| --- | --- | --- | --- | --- |
| 1 | 636s（10:36） | **638s** | 18 → 22（缺 7） | **+4** |
| 2 | 632s（10:32） | **635s** | 22 → 25（缺 3） | **+3**，封顶 |

第 2 段理论该 +4，实际只算 3 分，因为 25 分是上限。差 3 分也得跑满 2 个刻度，这一步没法再省。

## 6. 设计文档里那 6 条待实测，答案

| # | 问题 | 结论 |
| --- | --- | --- |
| 1 | 一段 6.5 分钟给 2 分还是 2.6 分 | ✅ **2 分**。按 5 分钟整数倍算，余数不结转（§5） |
| 2 | 同一 `materialId` 能否连续累积 | ✅ **可以**。同一本教材两段 → 2 → 4 分 |
| 3 | 单日上限 | ✅ 同一天连续跑到 25/25 封顶，无异常（今天累计 25 分） |
| 4 | `End` 后分数落库延迟 | ✅ **< 2.5 秒**。关段后等 2.0~3.0 秒再读，两次都读到增量 |
| 5 | 无手势 `window.open` 会不会被拦 | ✅ **被拦**（返回 null）。降级到无窗模式后记分不受影响 |
| 6 | `tabType=materials` 能否直接读分 | ✅ **能**。整段流程没跳过一次成绩页 |

## 7. 过程中发现并修掉的问题

| # | 现象 | 原因 | 修法 |
| --- | --- | --- | --- |
| 1 | 停止后 `ebook.state` 还停在 `reading` | `stop()` 只改了 `active`，没管段落状态 | 停止时把 `reading/closing/opening` 归到 `idle`，记 `closeReason:'stopped'`；重进页面 `interrupted` 不涨 |
| 2 | 第 2 段显示成「第 2/1 段」 | `need` 是「还差几段」，被当成了总段数 | HUD 与 msg 都改成 `已跑 + 还需` |
| 3 | 满分后显示「第 3/2 段」 | 满分那一段把 `segs` 加了、`need` 归零，段号算过头 | `gap === 0` 时改显示「已满分（N 段）」；`finish()` 补 `phase:'done'` |

另外两个**不改代码但要记住**的平台事实：

- `window.uploaded` 不是全局函数 → `alive()` 恒返回 `null`（未知）。所以关段时一律主动 `StudyRecordService.studyEnd(true)`（平台自己关窗时也调这个，重复调用无害）。
- `window.openedNewPages` **是**全局数组，所以 `native` 路径能取到刚开的窗口句柄——将来在有手势的场景下走原生开窗时，`closed` 轮询是可靠的。

## 8. 单段真实成本

| 项 | v0.5.1 | v0.5.2 |
| --- | --- | --- |
| 段目标 | 300~342 秒 | **600~636 秒**（10 分钟 + 0.1~0.6 分钟抖动） |
| 实测段长 | 334 / 335 秒 | — |
| 结算 + 读分 + 下一段启动 | 约 8~10 秒 | 约 8~10 秒 |
| 一段实际占用 | 约 343 秒（5 分 43 秒） | **约 10 分 25 秒** |
| 打满 25 分 | 13 段，约 74 分钟 | **7 段，约 68 分钟** |

最后一分单独算：`gap ≤ 2` 时只刻 1 个刻度，那一段约 5 分 25 秒，不会为了 1 分陪跑满 10 分钟。

## 9. 还没验证的

- 满分收尾 ✅ 已验证：`finish()` 触发、`phase:'done'`、HUD「已满分（2 段）」、接口读到 25/25（平时分 40）
- 单日上限、连续多段的平台侧限制 ✅ 同一天从 18 分跑到 25 分封顶，没有异常
- `native` / `manual` 两条开窗路径（需要真实用户手势；脚本自动触发时窗口一定被拦）
- 段中途用户手动关窗 → `window-closed` 分支（无窗模式下永远不触发）
- 单段超过 20 分钟是否仍线性（只验到 20.35 分钟 = 8 分）

## 10. 后台（最小化 / 切标签页）这一层（v0.7.2 补）

09 全文只讨论「怎么把一段跑满 5 分钟」，没有讨论「用户把窗口最小化还算不算」。这一层单独写在
[13-network-material-background.md](./13-network-material-background.md)，这里只留三条会改代码的结论：

| 结论 | 依据 |
| --- | --- |
| 得分口径与可见性无关：`Begin → 每 120s Continue → End` 由服务端按时间算 | 最小化 11 分钟 +4、切标签页 6.5 分钟 +2，都与前台对照一致 |
| 巡检不能再挂在页面定时器上：隐藏标签页里 500 ms 会变成 60 s/次 | 同一段 392 秒：`setInterval(500)` 最大间隔 60 s，`QSC.vital` 心跳 783 拍（0.50 s） |
| 平台心跳一旦被拖到 `restartStudy()`，那一段的时间从零重开 | 源码 `.ego/lib-studyRecordService.js`；v0.7.2 用 `QSC.ebook.poke()` 每拍补推兜底，130 s 阈值 |

新增的东西都写在 `POLICY.KEEPALIVE_MS`（130000）和 `QSC.ebook.track/poke/netStats` 里，
`waitSegment` 的 `setInterval(500)` 已整体换成 `QSC.vital.on()` 心跳；段结束时 `eb.net` 会存一份
本段画像（`begin / cont / end / restarts / pokes`），出问题先看它。

## 11. v0.13.2：剩最后一分时别把自己判死

真机现场（高级英语，资料 0 → 24 分，6 段）：

```
ebook = { state: 'failed', segs: 6, score: 24, full: 25, gap: 1, need: 1,
          failReason: '已跑 6 段仍有 1 分缺口' }
```

「已停止：已跑 6 段仍有 1 分缺口」—— 差 1 分就满分了，脚本却收工了。

| 项 | 内容 |
| --- | --- |
| 根因 | `eb.need` 在**每一段结算后**都用「剩余缺口」重算（`needSegments(gap)`）。跑到 24/25 时 `gap = 1` → `need = 1` 段；而 `eb.segs` 是累计 6 段 → 旧判据 `segs > need + MAX_EXTRA_SEGS(3)` 成立 → `fail()` |
| 为什么以前没露 | 前几次都是 25 分一次跑满（20 → 25 只用一段 +8），从没出现过「只差 1 分」的尾巴 |
| 修法 | 进阶段时定一次总预算 `eb.needTotal = max(旧值, segs + need)`（含已跑段，续跑也安全）；判据改成 `driver.ebookOverrun(eb)` —— 只认 `needTotal`，`eb.need` 退回给 HUD 当「还剩几段」 |
| 实测 | 重启后 `need: 1 / needTotal: 1` → 跑一段 5.1 分钟 → `+1`（封顶到 25/25）→ `gap 0` → `afterEbook` 自动转课程作业（30 题，`作答 6/30 · 单选题`） |
| 单测 | **108/108**（+4：剩 1 分不判超 / 真跑超才停 / 旧判据在同样数据下会误判 / 预算含已跑段） |

顺带确认：资料阶段的最后一段会按 `targetMs(gap)` 只刻 1 个 5 分钟刻度（不再整段 10 分钟），
所以「补 1 分」的代价是 5 分钟而不是 10 分钟。
