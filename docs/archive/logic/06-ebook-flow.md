# 06 · 网络资料学习流程（跨页状态机）

> ⚠️ **历史文档（不随代码更新）**：本文描述的是旧版单文件脚本 `before_super_study_user.js`（行号引用都指向它），
> 与 `src/` 下的现行实现无关，只作为演进历史保留。
> 现行脚本（青书学习面板 · Chalk）的文档在 [userscript](../../userscript/README.md)。
> 旧脚本本体 `before_super_study_user.js` 已在 v0.16.0 从仓库删除，文中的 `文件名:行号` 只作定位记号，不再可跳转。


> 源码区间：
> `fetchCourseEbooks` `832-850`
> `pickEbookUrl` `852-861`
> `startEbookLearning` `863-916`
> `isOnScorePage` `700-706`
> 跨页入口 `22-32`
> 返回索引：[docs/README.md](../../README.md)

---

## 1. 为什么这条流程最绕

课件学习靠"跳到 `CourseShow` 页，视频自己播"。网络资料不同：

- 资料是一个**外部链接**（PDF/网页/视频），必须 `window.open` 新标签；
- 但**计分要在成绩页的上下文里发生**（`CourseEbooks` 接口必须在成绩页调用才有效，否则 `hr !== 0`）；
- 需要在资料页**停留足够时间**才算完成；
- 完成后要**回到成绩页**让成绩刷新。

于是产生了一个**三页面、两跳转**的状态机，跨越三次脚本执行，全靠 `sessionStorage` 传递上下文。

---

## 2. 三个角色

| 角色 | 页面 | 职责 |
| --- | --- | --- |
| **发起页** | 任意页面（通常是成绩页的上一态） | 把课程写进 `sessionStorage['nas-ebook-pending']`，跳到成绩页 |
| **执行页** | `CourseStudy?...tabType=score` | 读 pending → 调 `CourseEbooks` → 开资料窗 → 计时 → 关窗 → 跳回自己 |
| **资料页** | 外部 URL（`_blank`） | 只负责被打开、停留、被关闭；脚本无法控制其内容 |

---

## 3. 页面级状态机

```
                       ┌─────────────────────────────────┐
                       │  任意页面：判定 needsEbook       │
                       └───────────────┬─────────────────┘
                                       │ startEbookLearning(course)
                                       ▼
                          ┌────────────────────────────┐
                          │ isOnScorePage(course)?     │
                          └──────┬──────────────┬──────┘
                        否 │                     │ 是
                           ▼                     │
        ┌──────────────────────────────┐         │
        │ sessionStorage['nas-ebook-   │         │
        │   pending'] = JSON(course)   │         │
        │ location.href = 成绩页        │         │
        └──────────────┬───────────────┘         │
                       │ 整页跳转                  │
                       ▼                          │
        ┌──────────────────────────────┐          │
        │ 成绩页脚本启动                │          │
        │ 读到 pending                  │          │
        │ 800ms 后 → startEbookLearning │──────────┤
        └──────────────────────────────┘          │
                                                  ▼
                                    ┌──────────────────────────┐
                                    │ removeItem('pending')    │
                                    │ 'running' 已存在？──是──▶ log 并 return
                                    └──────────────┬───────────┘
                                                   │ 否
                                                   ▼
                                    ┌──────────────────────────┐
                                    │ setItem('running', now)  │
                                    │ GET CourseEbooks         │
                                    │ pickEbookUrl             │
                                    └──────────────┬───────────┘
                                                   │
                          ┌────────────────────────┴──────────┐
                          │ 无 url / 请求失败                  │ 有 url
                          ▼                                    ▼
              ┌───────────────────────┐        ┌──────────────────────────────┐
              │ removeItem('running') │        │ window.open(url, '_blank')   │
              │ log+toast 失败        │        │ 弹窗被拦截？──是──▶ 抛错      │
              └───────────────────────┘        └──────────────┬───────────────┘
                                                              │ 否
                                                              ▼
                                              ┌────────────────────────────────┐
                                              │ delay = (5 + rand(0..5)) 分钟   │
                                              │ setTimeout(delay) →            │
                                              │   try { win.close() }          │
                                              │   removeItem('running')        │
                                              │   location.href = 成绩页        │
                                              └────────────────────────────────┘
```

---

## 4. `isOnScorePage`：判"我是不是执行页"

```js
function isOnScorePage(course) {
    if (!location.pathname.includes('/CourseStudy')) return false;
    const params = getUrlParams();
    if (params.tabType !== 'score') return false;
    if (!course || !course.courseId) return false;
    return String(params.courseId) === String(course.courseId);
}
```

三重校验，缺一不可：

| 校验 | 目的 |
| --- | --- |
| `pathname` 含 `/CourseStudy` | 在"课程学习"页面 |
| `tabType === 'score'` | 当前是"成绩"标签页（不是课件/讨论等） |
| `courseId` 匹配 | 是**这门课**的成绩页 |

⚠ 为什么必须在这个页面？因为 `CourseEbooks` 接口极可能是**按 `tabType=score` 页面的会话上下文**授权的（同源、同 referer、同页面实例）。这是**对站点行为的观察结论**，代码里没有注释说明，属于口口相传的隐性知识。

⚠ **`getUrlParams` 不做解码**：若 `courseId` 被编码，`String(params.courseId) === String(course.courseId)` 会失配 → 判定不在成绩页 → **又跳一次成绩页** → 死循环（每次都是"不在"）。虽然 `courseId` 通常是纯数字，但这是结构性风险。

---

## 5. 跨页续跑：`pending` 机制

### 写入（发起页）

```js
if (!isOnScorePage(course)) {
    sessionStorage.setItem('nas-ebook-pending', JSON.stringify(course));
    showToast('准备跳转成绩页执行网络资料学习');
    window.location.href = buildScoreUrl(course);
    return;
}
```

### 读取（新页面，脚本第 22 行）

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

### 为什么用 `sessionStorage` 而不是 `localStorage`

| 特性 | `sessionStorage` | `localStorage` |
| --- | --- | --- |
| 页面重载 | ✓ 保留 | ✓ 保留 |
| **新标签页** | ✗ **不共享** | ✓ 共享 |
| 关闭标签 | ✗ 清空 | ✓ 保留 |

选 `sessionStorage` 的意图很明确：**这是"本次会话内的一次性交接单"，不该跨标签页、不该永久留存**。用 `localStorage` 会导致：用户开两个标签页时，A 页的 pending 被 B 页读走。

但 `window.open` 的资料页是**新标签**，所以资料页里**读不到** `pending` / `running`——不过资料页也不需要（脚本只注入 `*.qingshuxuetang.com`，外部资料页根本不在 `@match` 范围）。设计上自洽。

⚠ 一个细节：`pending` 的清理发生在**执行页**（`sessionStorage.removeItem('nas-ebook-pending')` @877），而不是读到后立刻清。这保证了"读到就删"的原子性——如果先删再解析失败，就丢了交接单。现在的顺序是：读 → 800ms 后进 `startEbookLearning` → 先确认在成绩页 → **才删**。若中间抛错（比如 `startEbookLearning` 参数校验失败提前 return），**`pending` 不会被删** → 下次进页面又会重试一次。这是**意外的自愈设计**（也可能是巧合）。

---

## 6. `running` 锁

```js
sessionStorage.removeItem('nas-ebook-pending');
const running = sessionStorage.getItem('nas-ebook-running');
if (running) {
    appendLog('网络资料学习已在进行中');
    return;
}
sessionStorage.setItem('nas-ebook-running', String(Date.now()));
```

| 目的 | 防止同一个页面里 `startEbookLearning` 被并发执行两次 |
| --- | --- |
| 触发场景 | ① 初始化时 pending 续跑 ② `loadCourses` → 5s → `startLearning` → needsEbook。**两条路可能同时到** |
| 值 | `String(Date.now())`（存时间但**从不校验时间**，纯粹是个"存在即上锁"的标记） |
| 释放 | 只有两条路：成功（901-909 的定时回调里）和失败（911-915 的 catch） |

### ⚠ 锁泄漏：全脚本最危险的资源问题

**没有 TTL、没有兜底释放**。以下情况会让 `running` 永久残留：

| 场景 | 后果 |
| --- | --- |
| 用户在资料页开着时**手动关闭了整个标签页/浏览器** | 定时器随页面销毁，`removeItem` 永不执行 → `running` 残留 |
| 用户手动刷新成绩页（在 5~10 分钟等待期内） | 同上。**这是最常见的操作** |
| `win.close()` 抛错 | `try/catch` 里只 log「无法自动关闭学习资料窗口」，**但仍然继续执行 `removeItem` 和跳转**（见下），所以这条不泄漏 |
| 浏览器崩溃 | 残留 |

`sessionStorage` 在**同一标签页内**跨刷新保留（这是它的定义）。所以：**用户刷新一次成绩页，`running` 还在 → 之后再也不会执行资料学习，且日志只说"已在进行中"，永远如此**，直到用户关闭整个标签页。

### 实测影响

```
用户流程：点「开始学习」→ 到成绩页 → 资料学习启动 → 开资料窗
         （等 5~10 分钟中…）
用户不耐烦，按 F5 刷新
         → 新页面：pending 已删、running 还在
         → loadCourses → 5s → startLearning → needsEbook
         → startEbookLearning → running 存在 → log('已在进行中') → return
         → 卡死。四次之后依然卡死。
         → 用户唯一的自救：关掉这个标签页重开（sessionStorage 清空）
```

这几乎**必然会发生**，因为等待时间长达 10 分钟，用户几乎一定会刷新或切走。

### 修法

```js
// 读锁时校验年龄
const running = sessionStorage.getItem('nas-ebook-running');
if (running && Date.now() - Number(running) < 12 * 60 * 1000) {
    appendLog('网络资料学习已在进行中');
    return;
}
sessionStorage.removeItem('nas-ebook-running');   // 过期锁清理
sessionStorage.setItem('nas-ebook-running', String(Date.now()));
```

12 分钟 = 最大等待 10 分钟 + 2 分钟余量。

---

## 7. 取资料列表

```js
function fetchCourseEbooks(course) {
    const now = Date.now();
    const url = `https://degree.qingshuxuetang.com/lnsy/Student/Course/CourseEbooks?order=asc&offset=0&limit=10&courseId=${course.courseId}&_=${now}&_t=${now}`;
    return fetch(url, {
        method: 'GET',
        credentials: 'include',
        headers: {
            accept: 'application/json, text/javascript, */*; q=0.01',
            'x-requested-with': 'XMLHttpRequest'
        }
    })
        .then((response) => response.json())
        .then((payload) => {
            if (!payload || payload.hr !== 0 || !payload.data || !payload.data.data) {
                throw new Error(payload && payload.message ? payload.message : '网络资料获取失败');
            }
            return payload.data.data.rows || [];
        });
}
```

| 参数 | 值 | 说明 |
| --- | --- | --- |
| `order` | `asc` | 正序（最早的在前） |
| `offset` / `limit` | `0` / `10` | **只取前 10 条**，不分页 |
| `courseId` | 课程 ID | 唯一业务参数 |
| `_` / `_t` | `Date.now()` ×2 | 缓存击穿（重复了） |

响应契约（据用法反推）：

```ts
type EbookPayload = {
  hr: number;
  message?: string;
  data: {
    data: {
      rows: Array<{
        extraSources?: Array<{ url?: string; [k: string]: any }>;
        [k: string]: any;
      }>;
    };
  };
};
```

⚠ **`payload.data.data` 双层嵌套**是无注释的魔法路径——说明原接口套了一层分页壳（`data.rows` / `data.total`），又套了一层业务壳。

---

## 8. 选 URL：`pickEbookUrl`

```js
function pickEbookUrl(rows) {
    for (const row of rows) {
        if (!row || !row.extraSources) continue;
        const source = row.extraSources.find((item) => item && item.url);
        if (source && source.url) {
            return source.url;
        }
    }
    return '';
}
```

| 行为 | 说明 |
| --- | --- |
| 遍历所有资料，取**第一个带 URL 的** | 不关心资料名、类型、是否已学完 |
| `extraSources` 内部也只取第一个有 `url` 的 | 一份资料可能有多个源（在线/下载/镜像），取第一个 |
| 全部无 URL | 返回 `''` → 上层抛「未找到可打开的学习资料」 |

⚠ **完全不看"是否已学"**：如果第一条资料已经学完，脚本仍然每次都打开它。理论上分数已满就不会走到这里（`needsEbook` 为 false），但如果"部分完成"（如 5/10 分），会**反复打开同一条已完成的资料**，永远补不满剩下的 5 分。

这是逻辑缺陷：应该按 `row` 的完成状态（如 `learnStatus`、`score`、`finished` 等字段）挑选**未完成**的那条。但脚本连字段名都不知道（只能靠 `extraSources` 猜），说明作者没拿到接口文档。

---

## 9. 开窗与计时

```js
const delayMinutes = 5 + Math.floor(Math.random() * 6);   // 5..10
const delayMs = delayMinutes * 60 * 1000;
appendLog(`已打开学习资料，${delayMinutes}分钟后自动关闭`);
showToast(`已打开学习资料，${delayMinutes}分钟后自动关闭`);
const win = window.open(url, '_blank');
if (!win) {
    throw new Error('弹窗被拦截');
}
setTimeout(() => {
    try {
        win.close();
    } catch (error) {
        appendLog('无法自动关闭学习资料窗口');
    }
    sessionStorage.removeItem('nas-ebook-running');
    window.location.href = buildScoreUrl(course);
}, delayMs);
```

### 设计点

| 点 | 说明 |
| --- | --- |
| 随机 5–10 分钟 | **拟人化**：固定时长容易被识别为脚本；随机化是常见反检测手段。同时也覆盖"站点要求的最短停留时间"（未知，猜的） |
| `window.open(url, '_blank')` | 新标签。**必须在用户手势内调用**才不会被拦截——但这里是在 `fetch().then()` 里，**绝对不在手势上下文** |
| `if (!win)` → 抛错 | 对弹窗拦截的显式处理 |
| 定时关窗 + 清锁 + 跳回 | 三件事在一个回调里，顺序固定 |

### ⚠ 弹窗拦截几乎是必然的

现代浏览器（Chrome/Edge/Firefox）对 `window.open` 的规则：**在异步回调中调用，会被当作非用户触发的弹窗，默认拦截**。这里的调用链是：

```
用户点「开始学习」(手势)
  → loadCourses (async fetch)
  → 5s setTimeout
  → startLearning (async fetch)
  → startEbookLearning
  → 跳转成绩页（整页导航 = 新手势上下文，但没有用户手势！）
  → 新页面 800ms setTimeout 或 5s setTimeout
  → fetch 资料列表 (async)
  → window.open     ← 这里距离最后一次用户手势已过十几秒
```

结论：**`window.open` 极可能返回 `null`**，走「弹窗被拦截」分支，资料学习完全失败。

实际能工作的情况：
- 用户把站点加入"允许弹窗"白名单；
- 浏览器策略较宽松（某些版本允许同源新标签）；
- 或者用户点按钮后**恰好**在 5 秒倒计时内又点了一次页面（重新获得手势）。

这是**整个 ebook 功能最可能失效的单点**，而脚本对此的处理只是抛个错。

**修法（三种）**：
1. 改为 `location.href = url`（同标签打开），但要放弃计时并靠浏览器后退——不可靠。
2. 提前在**用户手势内**开一个空白窗口（`window.open('','_blank')`），后续再 `win.location = url`。这是经典的"预开窗"技巧。
3. 改成 `iframe` 嵌入（若目标站允许 `X-Frame-Options`），不用新窗。

### ⚠ 关窗可能失败

`win.close()` 只能关闭**脚本自己 `window.open` 打开的窗口**。若用户在该标签里又导航（比如点了资料里的链接跳到别的站），`win` 引用还在，`close()` 仍可工作（同源限制只影响读取，不影响 close）。但若用户手动关了这个标签，`win.closed === true`，`close()` 静默无效（不抛错）。

所以 `try/catch` 里的「无法自动关闭」几乎不会触发——`close()` 失败通常**不抛错**，只是没效果。这段防御代码是无效的，真正需要的是检查 `win.closed`。

### ⚠ 计时器随页面销毁

`setTimeout(..., delayMs)` 里的 `delayMs` 最长 10 分钟。如果这期间用户**刷新或跳走**，回调丢失：
- 资料窗永远不关（用户得手动关）
- `running` 锁残留（§6）
- 不会跳回成绩页

这是**设计上无法避免**的（除非用 Service Worker / `beforeunload`），但至少应该在 `beforeunload` 时清锁：

```js
window.addEventListener('beforeunload', () => {
    sessionStorage.removeItem('nas-ebook-running');
});
```

不过这会破坏"刷新后继续"的意图——更合理的是 §6 的 TTL 方案。

---

## 10. 时序全图（含成功/失败路径）

```
[页1] startEbookLearning
   ├─ 参数缺失 ──▶ log+toast('参数缺失') ──▶ END
   ├─ 不在成绩页 ──▶ write pending ──▶ href=成绩页 ──▶ 导航
   └─ 在成绩页
        ├─ removeItem(pending)
        ├─ running? ──是──▶ log('已在进行中') ──▶ END（可能永久卡死）
        ├─ setItem(running=now)
        ├─ log+toast('开始获取网络学习资料')
        ├─ GET CourseEbooks
        │    ├─ 失败 ──▶ catch: removeItem(running) + log+toast('失败') ──▶ END
        │    └─ rows
        ├─ pickEbookUrl → ''
        │    └─ 抛「未找到可打开的学习资料」──▶ catch ──▶ END
        ├─ 随机 5..10 分钟
        ├─ log+toast('已打开学习资料，N分钟后自动关闭')
        ├─ window.open
        │    └─ null ──▶ 抛「弹窗被拦截」──▶ catch ──▶ removeItem(running) ──▶ END
        └─ setTimeout(delay)
             ├─ win.close()（可能失败，静默）
             ├─ removeItem(running)
             └─ href=成绩页 ──▶ 导航
                  │
                  ▼
             [页2 成绩页] 脚本启动
                  ├─ pending? 已删 → 不续跑
                  ├─ loadCourses → 5s → startLearning
                  └─ needsEbook ? ── 分数未满 ──▶ **又开一次资料窗**（循环！）
```

⚠ **最后一步是循环**：资料分若一次加不满（或加分有延迟），回来后会再开一次资料窗，每次 5–10 分钟。同样的"依赖外部计分收敛"问题。

---

## 11. 这一层的契约与风险

| 契约 | 内容 |
| --- | --- |
| 前置 | `course` 需 `courseId`/`teachPlanId`/`periodId` |
| 环境要求 | 必须在 `CourseStudy?tabType=score` 页 |
| 跨页 | `sessionStorage['nas-ebook-pending']`（交接单）、`['nas-ebook-running']`（锁） |
| 副作用 | 新标签页 + 5~10 分钟后关闭 + 整页跳转 |
| 成功判定 | **无**。不看分数是否增加 |
| 最大风险 | ① 弹窗被拦截（几乎必然） ② running 锁泄漏（刷新即触发） ③ 反复打开同一条资料 ④ 无收敛保障 |
