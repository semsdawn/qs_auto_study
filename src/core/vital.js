/**
 * 前台存活：让播放页在「最小化 / 切标签页 / 失焦」时继续当自己还在前台。
 *
 * 【位置】谁调、哪一页、进出什么：
 *   - 调用方：几乎全仓都靠它。
 *     `QSC.player`（wait / lock / unlock）、`QSC.driver`（各阶段的 boot* 起停、续播巡检）、
 *     `QSC.awake`（不直接调，靠它自己的 Web Lock）、`QSC.app.waitFor` 与 `QSC.quiz.submit`
 *     （用 `tick()` 代替 setTimeout 做轮询）、HUD 读 `info()` 显示节拍。
 *   - 页面：播放页 CourseShow / 资料页 CourseStudy?tabType=materials / 答题页，都在
 *     `degree.qingshuxuetang.com` 下。
 *   - 输入：`on(fn)` 订阅一个无参（或收一拍时间戳）的回调；`tick(ms)` 收毫秒数。
 *   - 输出：`_beat()` 每 500ms 调一次所有订阅者；`info()` 返回节拍数与当前源。
 *   - 失败退回：Worker 起不来（CSP）= 只有主线程 timer；两者都没了 = 只剩 `setTimeout`，
 *     后台会被 Chromium 节流到秒级甚至分钟级 —— 这时播放会卡在「暂停」判据上，
 *     由 `QSC.record` 的补记账兜底，不指望节拍。
 *
 * 实测结论（ego lite 0.6.3.17 / Windows，file:// 受控页，脱离 CDP 后手动最小化）：
 *   - 窗口最小化 46s：currentTime 推进 43.07s / 墙钟 46.5s，timeupdate 最大间隔 280ms
 *   - 切到别的应用 45s（ego 失焦但可见）：推进 43.07s，同上
 *   - setTimeout(500) 实际间隔最大 505ms —— 这两种状态下 timer 也没被节流
 *   - document.visibilityState 全程 'visible'，document.hasFocus() 变 false
 *
 * 所以浏览器层不会掐视频；会掐的只可能是页面自己的脚本。而页面在后台能拿到的
 * 判据只剩三个：visibilityState / hasFocus()+blur / 它自己的 pause 调用。
 * 前两个在这里改掉，第三个在 QSC.player 里堵。
 *
 * 主线程 timer 的节流在别的环境（原生 Chrome 前台 timer 5 分钟规则）仍然存在，
 * 所以续播巡检不靠 setInterval，靠 Worker 里的定时器 —— worker timer 不受标签页节流。
 * 两个源都起，谁先响谁算，_beat() 内部去重。
 */
var QSC = (window.QSC = window.QSC || {});

QSC.vital = {
    // ===== 一、状态与订阅 =====
    // 一拍多长、当前源是哪个、谁在听。

    /**
     * 一拍的长度（毫秒）。
     * 500 是折中：播放续播要「暂停后 0.5 秒内接上」（再慢用户能看出顿挫、平台的
     * 观看判定也可能因为暂停太久而扣时间）；再快就是纯烧 CPU（每拍要读 DOM + 几个计数器）。
     */
    BEAT_MS: 500,
    /** 累计拍了多少下（诊断用，`info()` 读它；也能看出心跳有没有断过） */
    beats: 0,
    /** 当前心跳源：'worker'（只有 worker）/ 'timer'（worker 起不来）/ 'both' / 'idle'（没起） */
    source: 'idle',
    /** 订阅者列表。`_beat()` 每拍遍历一份快照，订阅者在回调里退订也不会漏拍 */
    _subs: [],
    /** Worker 实例（null = 没起来，可能是 CSP 或环境不支持） */
    _worker: null,
    /** 主线程 setInterval 句柄（前台的低延迟来源，也是 worker 不可用时的唯一来源） */
    _timer: null,
    /** 上一拍的时间戳，用来给两个源去重 */
    _lastBeatAt: 0,
    /** 是否已经把可见性伪装装上了（`mask()` 幂等靠它） */
    _masked: false,
    /** 被我们替换掉的原生描述符/方法，`unmask()` 时按这个还原 */
    _orig: {},
    /** 事件拦截开关：true 时 `_swallowFn` 才会真的 stopPropagation */
    _swallow: false,
    /** 捕获阶段的拦截函数（只挂一次） */
    _swallowFn: null,

    /**
     * 订阅心跳，回调每 500ms 一次（去重后）。
     * @param {Function} fn 收一拍时间戳（毫秒）。重复订阅同一个函数不会重复入列。
     * 副作用：改 `_subs`。无返回值。
     */
    on(fn) {
        if (typeof fn === 'function' && QSC.vital._subs.indexOf(fn) < 0) QSC.vital._subs.push(fn);
    },

    /**
     * 退订。没订阅过就什么都不做（播放页反复 lock/unlock 时会重复调）。
     * @param {Function} fn
     */
    off(fn) {
        const i = QSC.vital._subs.indexOf(fn);
        if (i >= 0) QSC.vital._subs.splice(i, 1);
    },

    // ===== 二、把「页面在前台」写死 =====
    // 改读数与截事件必须一起做，只做一半平台照样暂停。

    /**
     * 把「页面认为自己在前台」写死。
     * 三个来源都得堵：DOM 原型上的 getter、document 实例上的自有属性、hasFocus()。
     * 只改 getter 不改方法是最小暴露面 —— 不改任何行为，只改变读数。
     *
     * 副作用：改 `Document.prototype` 上的 hidden / visibilityState / hasFocus，
     * 改 `document` 实例上的同名自有属性，并在 window 捕获阶段挂三个事件拦截器。
     * 原值全部记进 `_orig`，`unmask()` 能原样还回去。
     */
    mask() {
        const V = QSC.vital;
        if (V._masked) return;
        V._masked = true;

        const pin = (obj, key, value, tag) => {
            try {
                const d = Object.getOwnPropertyDescriptor(obj, key);
                if (d && !d.configurable) return;
                V._orig[tag || key] = d;
                Object.defineProperty(obj, key, {
                    configurable: true,
                    enumerable: d ? !!d.enumerable : true,
                    get: () => value,
                });
            } catch (e) {
                /* 忽略：改不动就靠心跳兜底 */
            }
        };

        const P = window.Document && window.Document.prototype;
        if (P) {
            pin(P, 'hidden', false);
            pin(P, 'visibilityState', 'visible');
            try {
                if (typeof P.hasFocus === 'function') {
                    V._orig.hasFocus = P.hasFocus;
                    P.hasFocus = function () {
                        return true;
                    };
                }
            } catch (e) {
                /* 忽略 */
            }
        }
        pin(document, 'hidden', false, 'doc.hidden');
        pin(document, 'visibilityState', 'visible', 'doc.visibilityState');

        // 光改读数不够：实测切标签页时平台**不读** hidden，它只要收到 visibilitychange 就 pause
        // （90 秒里 pause 事件响了 23 次，getter 全是 visible/false）。所以在 window 的捕获阶段
        // 把这两个事件截住，让它们到不了 document 上的监听器。
        // visibilitychange 的 target 是 document，window 捕获阶段早于 document 的监听器，截得住；
        // blur 多挂一条兜底（target 可能就是 window，同一个 target 上排在后面，未必生效）。
        if (!V._swallowFn) {
            V._swallowFn = function (ev) {
                if (QSC.vital._swallow) ev.stopPropagation();
            };
            try {
                window.addEventListener('visibilitychange', V._swallowFn, true);
                window.addEventListener('webkitvisibilitychange', V._swallowFn, true);
                window.addEventListener('blur', V._swallowFn, true);
            } catch (e) {
                /* 忽略 */
            }
        }
        V._swallow = true;
    },

    /**
     * 还原 `mask()` 动过的一切（收工时调：`stop()` 里会带上）。
     * 先关 `_swallow` 再还原 getter：拦截器留着，但不再拦事件。
     * 副作用：改 document / Document.prototype，把 `_orig` 里的描述符写回。
     */
    unmask() {
        const V = QSC.vital;
        if (!V._masked) return;
        V._masked = false;
        V._swallow = false;
        const put = (obj, key, tag) => {
            try {
                const d = V._orig[tag || key];
                if (!d) {
                    delete obj[key];
                    return;
                }
                Object.defineProperty(obj, key, d);
            } catch (e) {
                /* 忽略 */
            }
        };
        const P = window.Document && window.Document.prototype;
        if (P) {
            put(P, 'hidden');
            put(P, 'visibilityState');
            try {
                if (V._orig.hasFocus) P.hasFocus = V._orig.hasFocus;
            } catch (e) {
                /* 忽略 */
            }
        }
        put(document, 'hidden', 'doc.hidden');
        put(document, 'visibilityState', 'doc.visibilityState');
    },

    // ===== 三、心跳源（起停） =====
    // worker 与主线程 timer 双源同响，谁先到算谁。

    /**
     * 起心跳（幂等）。顺手把可见性伪装也装上 —— 两者绑在一起，不会出现
     * 「心跳在跑但页面仍自认后台」的半吊子状态。
     *
     * 副作用：可能建 Worker（blob URL）、建 setInterval、改 LOCK 之外的原型 getter（见 mask）。
     * 无返回值。
     */
    start() {
        const V = QSC.vital;
        V.mask();

        // 源 1：worker（后台不节流）
        if (!V._worker) {
            try {
                const src = `setInterval(function(){postMessage(0)},${V.BEAT_MS});`;
                const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
                const w = new Worker(url);
                w.onmessage = () => V._beat();
                w.onerror = () => {
                    /* CSP 或 worker 被回收：_timer 那一路还在 */
                };
                V._worker = w;
            } catch (e) {
                V._worker = null;
            }
        }

        // 源 2：主线程 timer（worker 不可用时的唯一来源，也是前台时的低延迟来源）
        if (!V._timer) {
            V._timer = setInterval(() => V._beat(), V.BEAT_MS);
        }

        V.source = V._worker ? 'both' : 'timer';
    },

    /**
     * 停心跳并还原可见性伪装。**不能在播放途中调**：停了就没有续播巡检了，
     * 只有 `player.unlock()` / driver 收工 / 阶段切换时才调。
     * 副作用：terminate Worker、clearInterval、`unmask()`。
     */
    stop() {
        const V = QSC.vital;
        if (V._worker) {
            try {
                V._worker.terminate();
            } catch (e) {
                /* 忽略 */
            }
            V._worker = null;
        }
        if (V._timer) {
            clearInterval(V._timer);
            V._timer = null;
        }
        V.source = 'idle';
        V.unmask();
    },

    // ===== 四、心跳驱动的等待 =====
    // 用「拍」代替 setTimeout 做轮询等待。

    /**
     * 等 ms 毫秒，但走心跳（心跳已经起来的时候）。
     *
     * 给「轮询式」等待用：作业页点交卷后等确认框、等题目渲染这些循环本来就是
     * 几百毫秒一拍，用 setTimeout 在后台标签页会被 Chromium 节流成 1 秒甚至 1 分钟一拍。
     * 心跳没启动时退回 setTimeout —— 这时也不用顺手把可见性伪装打开，
     * 免得在无关页面上改变平台行为。
     *
     * @param {number} ms 目标等待毫秒
     * @returns {Promise<void>}
     * 副作用：起/摘一个临时订阅，外加一个 `ms + 3000` 的哨兵定时器。
     */
    tick(ms) {
        const V = QSC.vital;
        if (V.source === 'idle') return new Promise((r) => setTimeout(r, ms));
        return new Promise((resolve) => {
            const t0 = Date.now();
            let done = false;
            const fin = () => {
                if (done) return;
                done = true;
                try {
                    V.off(beat);
                } catch (e) {
                    /* 忽略 */
                }
                resolve();
            };
            const beat = () => {
                if (Date.now() - t0 >= ms) fin();
            };
            V.on(beat);
            // 哨兵：心跳万一在等待期间被 stop() 掉，至少还能醒一次，不会永久挂在 Promise 上。
            // +3000 是「比目标再多给几拍」的余量，正常路径永远走不到这里
            setTimeout(fin, ms + 3000);
            beat();
        });
    },

    // ===== 五、拍一次、看一眼 =====
    // 去重后派发订阅者，再给 HUD 一个摘要。

    /**
     * 两个源同时响的时候只算一次。
     * 去重阈值取 `BEAT_MS * 0.5`（250ms）：worker 与 timer 的相位差通常只有几十毫秒，
     * 250ms 足够吞掉它；再大就会把正经的下一拍也吞掉（等于心跳变成 1 秒一拍）。
     *
     * @param 无（时间自己取 `Date.now()`）
     * 副作用：累加 `beats`、更新 `_lastBeatAt`、逐个调用订阅者（单个抛错不影响别人）。
     */
    _beat() {
        const V = QSC.vital;
        const now = Date.now();
        if (now - V._lastBeatAt < V.BEAT_MS * 0.5) return;
        V._lastBeatAt = now;
        V.beats += 1;
        const subs = V._subs.slice();
        for (let i = 0; i < subs.length; i++) {
            try {
                subs[i](now);
            } catch (e) {
                /* 单个订阅者出错不拖垮心跳 */
            }
        }
    },

    /**
     * 给 HUD / 调试脚本看的摘要。
     * @returns {{beats:number, source:string, masked:boolean, subs:number}}
     * 纯读，无副作用。
     */
    info() {
        const V = QSC.vital;
        return { beats: V.beats, source: V.source, masked: V._masked, subs: V._subs.length };
    },
};
