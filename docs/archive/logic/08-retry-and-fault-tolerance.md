# 08 · 重试、限流与容错

> ⚠️ **历史文档（不随代码更新）**：本文描述的是旧版单文件脚本 `before_super_study_user.js`（行号引用都指向它），
> 与 `src/` 下的现行实现无关，只作为演进历史保留。
> 现行脚本（青书学习面板 · Chalk）的文档在 [userscript](../../userscript/README.md)。
> 旧脚本本体 `before_super_study_user.js` 已在 v0.16.0 从仓库删除，文中的 `文件名:行号` 只作定位记号，不再可跳转。


> 涉及：
> `fetchCourseDetail` 的 429 退避 `595-601`
> `loadCourseDetail` 的 3 次重试 `940-957`
> `#nas-fetch-detail` 的串行链 `1125-1143`
> `sleep` `560-562`
> 返回索引：[docs/README.md](../../README.md)

---

## 1. 全景：三层重试叠在一起

脚本里有**三个独立的重试层**，它们会叠加：

```
层 1  fetchCourseDetail 内部：仅 429，最多 2 次额外尝试（1.2s / 2.4s 退避）
层 2  loadCourseDetail 外层：任意失败 + 数据全空，最多 2 次额外尝试（0.8s / 1.6s 退避）
层 3  #nas-fetch-detail 串行链：不重试，但串行 + 递增间隔（500 + 50n ms）
```

### 叠加后的最坏情况

假设站点持续返回 429（被限流）：

```
loadCourseDetail attempt=1
  └─ fetchCourseDetail attempt=1 → 429 → 等 1.2s
       └─ fetchCourseDetail attempt=2 → 429 → 等 2.4s
            └─ fetchCourseDetail attempt=3 → 429 → 返回 text()（错误页）
                 └─ parseScoreHtml → 全空
  └─ 判"全空" → 等 0.8s
loadCourseDetail attempt=2
  └─ 同上 3 次请求（1.2 + 2.4 = 3.6s）+ 1.6s
loadCourseDetail attempt=3
  └─ 同上 3 次请求（3.6s）

总计：9 次请求，约 1.2+2.4+0.8 + 1.2+2.4+1.6 + 1.2+2.4 ≈ 13.2 秒
```

⚠ **在已被限流时打出 9 个请求，是加剧问题的行为**。而且用户全程只看到「详细成绩：加载中...」，无任何限流提示。

如果 `#nas-fetch-detail` 一次处理 20 门课，且每门都走到这个最坏路径：**180 次请求、约 4.4 分钟**，几乎必然触发更严厉的封禁。

---

## 2. 层 1：`fetchCourseDetail` 的 429 退避

```js
.then((response) => {
    if (response.status === 429 && currentAttempt < 3) {
        const waitMs = 1200 * currentAttempt;
        return sleep(waitMs).then(() => fetchCourseDetail(course, currentAttempt + 1));
    }
    return response.text();
})
```

| 项 | 值 |
| --- | --- |
| 触发条件 | **仅** `status === 429` |
| 最大次数 | 3（`currentAttempt` 1→2→3，第 3 次不再重试） |
| 退避 | 线性：1.2s、2.4s（`1200 × attempt`） |
| 是否读 `Retry-After` | ✗ |
| 是否抖动（jitter） | ✗ |

### 评价

| 方面 | 判断 |
| --- | --- |
| 方向 | ✓ 识别了限流并退避，比无脑重试好 |
| 退避策略 | ⚠ 线性增长太温和；指数退避（1.2→2.4→4.8）或加 jitter 更符合实践 |
| 范围 | ⚠ **只处理 429**。500/502/503（服务端临时故障）、网络中断（`fetch` reject）都直接落到外层 |
| 语义 | ⚠ 429 通常意味着"你被限了，等更久"，2.4 秒往往不够 |
| 递归写法 | ✓ `return sleep().then(() => fetchCourseDetail(...))` 会把内层 promise 拍平，外层 `.then((htmlText))` 拿到最终结果，正确 |

### 对比：其它请求**没有任何**重试

| 请求 | 429 处理 | 网络异常 |
| --- | --- | --- |
| `CourseData`（`loadCourses`） | ✗ | catch → "加载失败" |
| `CourseScore`（`fetchCourseDetail`） | ✓（2 次） | catch → `{error}` |
| 课件页 HTML | ✗ | 抛错 → "未获取到课件参数"（文案错） |
| `GetCoursewareTree` | ✗ | 抛错 |
| `CourseEbooks` | ✗ | 抛错 |

**只有成绩接口有重试**。这说明限流是**在成绩接口上被实际遇到的**（否则不会专门写）。而 `#nas-fetch-detail` 恰好是批量打这个接口的功能——限流就是这么来的。

---

## 3. 层 2：`loadCourseDetail` 的通用重试

```js
return fetchCourseDetail(course).then((score) => {
    if (!score || score.error) {
        if (currentAttempt < 3) {
            return sleep(800 * currentAttempt).then(() => loadCourseDetail(course, detailEl, currentAttempt + 1));
        }
        detailEl.textContent = '详细成绩：加载失败';
        appendLog(`课程成绩加载失败：${...}`);
        return false;
    }
    if (!score.total && !score.usual && !score.final && !score.computedTotal) {
        if (currentAttempt < 3) {
            return sleep(800 * currentAttempt).then(() => loadCourseDetail(course, detailEl, currentAttempt + 1));
        }
        detailEl.textContent = '详细成绩：暂无数据';
        return false;
    }
    ...
});
```

| 触发 | 退避 | 上限 | 失败文案 |
| --- | --- | --- | --- |
| `score.error`（网络/429 耗尽/解析抛错） | `800 × attempt`（0.8s、1.6s） | 3 | `加载失败` + 日志（含 error.message） |
| 四个顶层字段全空 | 同上 | 3 | `暂无数据`（**无日志**） |

### ⚠ 问题

| # | 问题 | 说明 |
| --- | --- | --- |
| 1 | **双层叠加** | 见 §1，最坏 9 次请求 |
| 2 | **"无数据"也重试** | 若课程确实没成绩（新学期刚开课），会白白重试 2 次 + 等 2.4 秒，然后显示"暂无数据" |
| 3 | **"无数据"分支不写日志** | `error` 分支有 `appendLog`，全空分支没有 → 排查时日志断档 |
| 4 | **重试不区分错误类型** | 会话过期（401/登录页）和临时网络抖动被同等对待，但前者重试 100 次也无用 |
| 5 | **`sleep` 不可取消** | 用户切课/取消时，正在 sleep 的链仍会执行，写入已脱离文档的 `detailEl`（无害但浪费） |

### 一个更合理的策略

```js
// 分类处理
if (score.error) {
    const retryable = /timeout|network|429|5\d\d/.test(score.error);
    if (retryable && attempt < 3) return retry();
    // 非可重试 → 立即失败并提示
}
if (isEmpty(score)) {
    // 只重试一次（给"刚出分"留机会），且写日志
    if (attempt < 2) return retry();
    detailEl.textContent = '详细成绩：暂无数据';
    appendLog('成绩页无数据（可能尚未出分）');   // ← 补上
}
```

---

## 4. 层 3：`#nas-fetch-detail` 的串行节流

```js
let chain = Promise.resolve();
items.forEach((item, index) => {
    ...
    chain = chain
        .then(() => loadCourseDetail(course, detailEl))
        .then(() => sleep(500 + index * 50));
});
chain.then(() => appendLog('课程成绩已更新'));
```

### 设计（值得肯定）

| 手段 | 作用 |
| --- | --- |
| **串行**（`chain = chain.then`） | 同一时刻至多 1 个请求，杜绝并发冲击 |
| **递增间隔**（500、550、600…） | 越往后越慢，给服务端恢复窗口 |
| **快照遍历**（`Array.from(querySelectorAll())`） | 避免遍历时 DOM 变动 |

### ⚠ 缺陷

| # | 问题 | 后果 |
| --- | --- | --- |
| 1 | **`then(() => sleep(...))` 在失败时也执行** | 单看这行没问题（`loadCourseDetail` 不 reject），但延迟无论成败都付 |
| 2 | **`chain` 无 `.catch`** | 若任一 `loadCourseDetail` **同步抛错**（如 `score.detail` 缺键 → `TypeError`），整条链 reject，后续课程全部跳过，且「课程成绩已更新」不打印 |
| 3 | **无重入保护** | 连点按钮 = 两条链并行，请求量翻倍 |
| 4 | **无整体进度** | 20 门课全程只有一条"开始"日志，用户以为卡死 |
| 5 | **`sleep` 在最后一次也执行** | 最后一门课后还空等一次，无意义（小问题） |
| 6 | **不检查是否被限流** | 若中途开始 429，仍继续打剩下的课（每门 9 次）→ 加剧 |

### 加固写法

```js
let running = false;
async function fetchAllDetails() {
    if (running) { appendLog('已在批量获取中'); return; }
    running = true;
    try {
        let done = 0, failed = 0;
        for (const item of items) {
            try {
                const ok = await loadCourseDetail(course, detailEl);
                ok ? done++ : failed++;
            } catch (e) {
                failed++;
                appendLog(`跳过 ${courseId}：${e.message}`);
            }
            appendLog(`进度 ${done + failed}/${items.length}`);
            await sleep(600);
        }
        appendLog(`批量完成：成功 ${done}，失败 ${failed}`);
    } finally {
        running = false;
    }
}
```

关键改进：`try/finally` 保证锁释放、逐条 catch 保证单条失败不影响全局、进度可见、`running` 防重入。

---

## 5. `sleep` 实现

```js
function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}
```

标准写法，无缺陷。唯一值得注意的是：**它不能被取消**，也没有对应的 `AbortController` 集成。

---

## 6. 错误处理的一致性审计

全脚本共 **7 处 `.catch`**（或等效 try/catch），处理方式如下：

| 位置 | 捕获 | 用户可见反馈 | 是否记录原因 |
| --- | --- | --- | --- |
| `loadCourses` catch | 网络/`hr!==0`/JSON 解析 | 列表文字「课程信息加载失败」+ toast? 无 + log | ✓ `error.message` |
| `fetchCourseDetail` catch | 网络 | 转成 `{error}` 上抛 | ✓（由上层 log） |
| `loadCourseDetail` 失败分支 | `{error}` | 卡片「加载失败」+ log | ✓ |
| `loadCourseDetail` 全空分支 | 无数据 | 卡片「暂无数据」 | ✗ **不记录** |
| `fetchCoursewareTree` | 正则不匹配 / `hr!==0` | toast + log | ✓ |
| `startCoursewareLearning` catch | 上述 | toast「课件列表获取失败」+ log | ✓ |
| `startEbookLearning` catch | 前述 | toast「网络资料学习失败」+ log | ✓ |
| `loadCurrentCourseFromStorage` catch | JSON 解析 | **无**（静默删 key） | ✗ |
| `pendingEbook` 解析 catch | JSON | **无**（静默删 key） | ✗ |
| `win.close()` catch | 关窗失败 | log | ✓ |

### 不一致之处

1. **`loadCourses` 的 catch 只在列表区写文字 + log，没有 toast** —— 而其它失败都有 toast。用户在别的标签页时完全不知道课程加载失败了。
2. **两处 `JSON.parse` 失败完全静默** —— 用户不知道自己的存储数据被清了。
3. **"无数据"不记录** —— 日志里出现"课程成绩加载失败"和什么都没有的区别，决定了排查难度。

---

## 7. 限流风险的量化

假设用户点一次「获取详细成绩」，20 门课：

| 阶段 | 请求数 | 耗时（正常） |
| --- | --- | --- |
| 每门课：1 次 `CourseScore` | 20 | 20 × (0.3s 请求 + 0.5~1.5s 间隔) ≈ **16~36 秒** |
| 若 3 门课失败需重试 | +6 | +约 10 秒 |
| 若遇到限流（每门 9 次） | 最坏 180 | **4~6 分钟** |

站点若按「每分钟 N 次」限流，20 次请求 / 30 秒（≈40 次/分）就可能触发。**触发后脚本的重试会让情况恶化到 180 次**，而不是停下。

### 缺失的保护

| 保护 | 状态 |
| --- | --- |
| 全局速率限制（如 ≤2 req/s） | ✗ |
| 检测到 429 后暂停全部批量任务 | ✗ |
| 读 `Retry-After` | ✗ |
| 指数退避 + jitter | ✗ |
| 熔断（连续 N 次 429 就放弃） | ✗ |

---

## 8. 容错的正面设计（值得保留）

不是只有缺点，以下几处做得对：

| 设计 | 位置 | 价值 |
| --- | --- | --- |
| **`fetchCourseDetail` 永不 reject** | 606 | 调用方只需判 `.error`，不用写 try/catch，简化了所有上层 |
| **`Promise.resolve(同步值)` 统一类型** | 621 | `currentCourseScore` 复用和网络两条路径同构，`startLearning` 无需分支 |
| **参数缺失短路** | 576-578 | 不发无效请求 |
| **`loadCurrentCourseFromStorage` 三层降级** | 918-938 | 脏数据自愈（虽然有一层不自愈） |
| **串行 + 递增间隔** | 1125-1143 | 避免并发冲击，方向正确 |
| **`learningScheduled` 防页内重入** | 1044 | 虽然跨页失效，但页内确实防住了 |
| **`isFull` 用 `Number.isFinite` 判空** | 627-636 | 思路对（虽然被 `Number('')===0` 破功） |

---

## 9. 建议的容错架构（重构时参照）

```
┌─────────────────────────────────────────────────┐
│ apiFetch(url, opts)                             │
│  ├─ 统一 headers / credentials                  │
│  ├─ 检查 response.ok，非 2xx 抛结构化错误        │
│  ├─ 429/5xx → 指数退避 + jitter，最多 3 次       │
│  ├─ 读 Retry-After                              │
│  └─ 返回 {ok:true, data} | {ok:false, code,msg} │
└──────────────────┬──────────────────────────────┘
                   │
┌──────────────────▼──────────────────────────────┐
│ RateLimiter（全局单例）                          │
│  ├─ 最小间隔 600ms                              │
│  ├─ 连续 3 次 429 → 全局熔断 5 分钟              │
│  └─ 熔断期间所有请求立即失败（带明确文案）        │
└──────────────────┬──────────────────────────────┘
                   │
┌──────────────────▼──────────────────────────────┐
│ 业务层（loadCourses / loadCourseDetail / ...）  │
│  ├─ 不做重试（交给 apiFetch）                    │
│  ├─ 只做业务判定（hr、字段存在性）               │
│  └─ 所有失败路径都必须：改 UI + 写日志 + 提示     │
└─────────────────────────────────────────────────┘
```

核心原则：**重试只在一个地方做**（现在有三层），**所有失败都必须可见**（现在有 4 处静默）。

---

## 10. 优先级排序

| 优先级 | 问题 | 影响面 |
| --- | --- | --- |
| P0 | 三层重试叠加（9 次/课） | 限流雪崩，可能封号 |
| P0 | `#nas-fetch-detail` 无 catch | 一条失败全批中止 |
| P1 | 只有 429 有重试，5xx/网络无 | 临时故障直接判死 |
| P1 | `#nas-fetch-detail` 无重入锁 | 连点即翻倍请求 |
| P1 | "无数据"分支无日志 | 排查断档 |
| P2 | 无 Retry-After / 无 jitter / 无熔断 | 抗压能力弱 |
| P2 | `loadCourses` 失败无 toast | 用户无感知 |
| P3 | 两处 JSON 解析静默 | 存储问题难发现 |
