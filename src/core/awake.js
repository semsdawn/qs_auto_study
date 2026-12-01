/**
 * 不让标签页睡着 —— 脚本这一侧能做、不能做的事情，全在这里。
 *
 * 【位置】谁调、哪一页、进出什么：
 *   - 调用方：`QSC.driver` 每个阶段的入口（bootShow / bootStudy / bootMaterials / bootQuiz）起一次
 *     `QSC.awake.start()`，收工（`D.finish` / `D.fail` / 用户点停止）调 `QSC.awake.stop()`。
 *     HUD 只用 `badge()` 读一个短标记。
 *   - 页面：所有学习页面（播放页 / 资料页 / 答题页），同一域名。
 *   - 输入：无。`start()` 幂等，重复调只会补一次锁。
 *   - 输出：状态字段 + `info()` / `badge()`。
 *   - 失败退回：`navigator.locks` 没有 → 直接跳过 Web Lock，只剩 Wake Lock；
 *     Wake Lock 被拒 3 次 → 不再试。两者都拿不到时**不影响执行**，只是后台更可能被冻，
 *     这时靠 `QSC.player.AUDIO`（有声）+ `QSC.record`（补记账）兜底。
 *
 * 为什么需要它：后台标签页被冻住时，页面里所有 JS 一起停（平台的 2 分钟记账心跳、
 * 我们的巡检、Worker 定时器全部静止），表现为「视频还在播、学习记录一条没有」。
 * 详见 docs/04-userscript/16-record-keepalive.md。
 *
 * 三层手段，从硬到软：
 *
 *   1. Web Lock（主）—— Chromium 的页面冻结策略（PageFreezingPolicy）会跳过「持有 Web Lock」
 *      或「有未提交 IndexedDB 事务」的页面。持锁就是一个永不 resolve 的 promise：
 *      不上 UI、不发请求、不改 DOM，页面自己都看不出来。
 *   2. Wake Lock（辅）—— navigator.wakeLock.request('screen') 只能阻止「屏幕/设备」进入休眠，
 *      而且只在页面可见时有效（切后台会被浏览器自行释放），所以每次回到可见都要重新申请。
 *   3. 有声（见 QSC.player.AUDIO）—— 浏览器与 Edge 的睡眠标签页都排除「正在出声」的页面，
 *      但浏览器只允许有用户手势时放声音，脚本不能伪造。
 *
 * 做不到的：Edge 的「睡眠标签页」是独立于 tab freezing 的另一套机制（默认 30 分钟空闲就睡），
 * 站点没有任何 API 能把自己从里面排除 —— 只有用户在设置里把站点加进「永不睡眠」才能保证。
 */
var QSC = (window.QSC = window.QSC || {});

QSC.awake = {
    // ===== 一、能力与状态 =====
    // 能力探测 + 两种锁的持有情况，全是只读字段。

    /** 锁名。同源同名锁是互斥的：多个标签页开着时只有一个能持到（其余退化成 Wake Lock） */
    LOCK_NAME: 'qsc-chalk-awake',
    /** Web Lock 是否已持有 */
    locked: false,
    /** 申请过几次锁（失败会重试） */
    requests: 0,
    /** WakeLockSentinel（浏览器给的屏幕唤醒锁句柄；null = 没拿到或已被浏览器释放） */
    wake: null,
    /** 申请过几次屏幕唤醒锁 */
    wakeTries: 0,
    /** 被拒了几次（有些环境直接拒；到 3 次就不再试） */
    wakeDenied: 0,
    /** 上次申请屏幕唤醒锁的时间戳，用于 3 秒限速 */
    lastWakeAt: 0,
    /** 拿到 Web Lock 的时刻（`info().heldSec` 靠它算持有了多久） */
    heldSince: 0,
    /** 让 Web Lock 回调 resolve 的开关 —— 只有 `stop()` 会调它 */
    _release: null,
    /** 那个永不 settle 的 promise（把它从 lock 回调里返回，锁就一直被持有） */
    _hold: null,
    /**
     * 是否已经挂过 visibilitychange 监听。
     * 挂过就不重复挂：这个监听是常驻的（不随 stop 摘除），因为 Wake Lock 会被浏览器
     * 悄悄释放，回到可见时必须补一次。
     */
    _vis: false,

    /**
     * 这个页面能不能用 Web Lock。
     * @returns {boolean} false 时整个模块只能指望 Wake Lock
     */
    supported() {
        return !!(navigator.locks && navigator.locks.request);
    },

    // ===== 二、起（幂等） =====
    // 一次调用把两种锁都申请上，并挂一个常驻的可见性监听。

    /**
     * 起（幂等）。
     *
     * 注意 onVisibility 这条：Wake Lock 只在可见时有效，切走就被浏览器释放，
     * 所以每次回到可见都要再要一次 —— 顺手也就把「持锁」补上了（新文档、异常释放都能自愈）。
     *
     * 副作用：申请 Web Lock、申请屏幕唤醒锁、首次调用时挂一个常驻的 visibilitychange 监听。
     * @returns {{supported:boolean, locked:boolean, heldSec:number, requests:number,
     *            wake:boolean, wakeTries:number, wakeDenied:number}} 同 `info()`
     */
    start() {
        const A = QSC.awake;
        A.holdLock();
        A.wakeLock();
        if (!A._vis) {
            A._vis = true;
            try {
                document.addEventListener('visibilitychange', () => {
                    if (document.visibilityState === 'visible') {
                        A.holdLock();
                        A.wakeLock();
                    }
                });
            } catch (e) {
                /* 忽略 */
            }
        }
        return A.info();
    },

    // ===== 三、Web Lock（主手段） =====
    // 一把永不释放的锁，浏览器据此跳过页面冻结。

    /**
     * 持一把永不释放的 Web Lock（停的时候才主动放）。
     *
     * @returns {boolean} true = 这次真的申请出去了（异步结果看 `locked`）
     * 副作用：改 `locked` / `requests` / `heldSince` / `_hold` / `_release`。
     */
    holdLock() {
        const A = QSC.awake;
        if (A.locked || !A.supported()) return false;
        A.requests += 1;
        try {
            // callback 返回的 promise 决定锁持有多久：这里给一个永不 settle 的，
            // 只有 stop() 才会去 resolve 它 —— 不给页面留任何可见痕迹
            A._hold = new Promise((resolve) => {
                A._release = resolve;
            });
            navigator.locks.request(A.LOCK_NAME, { mode: 'exclusive' }, () => {
                A.locked = true;
                A.heldSince = Date.now();
                return A._hold;
            }).catch(() => {
                // 拿不到锁（同名锁被同源别的页面占着 / API 被禁）就退化成「只有 Wake Lock」
                A.locked = false;
            });
        } catch (e) {
            A.locked = false;
        }
        return A.locked;
    },

    // ===== 四、Wake Lock（辅手段） =====
    // 屏幕不休眠，但只在页面可见时有效，切走就被浏览器释放。

    /**
     * 屏幕唤醒锁：只在可见时有效，失败不重试太多次（有些环境直接拒）。
     *
     * @returns {boolean} 恒为 false —— 申请是异步的，结果看 `info().wake`。
     *         留着返回值只是为了让调用点看起来像「一次尝试」。
     * 副作用：改 `wakeTries` / `wakeDenied` / `lastWakeAt` / `wake`，并给 sentinel 挂 release 监听。
     */
    wakeLock() {
        const A = QSC.awake;
        if (!navigator.wakeLock || typeof navigator.wakeLock.request !== 'function') return false;
        if (A.wake) return true;
        // 3 次：前两次可能是「页面还没可见 / 刚切回来瞬时被拒」，第 3 次之后基本就是环境真不支持，
        // 再试只是每 3 秒一次的无用功
        if (A.wakeDenied >= 3) return false;
        const now = Date.now();
        // 3 秒限速：切标签页回来会连发 visibilitychange，不挡住就是每次抖动都打一次 API
        if (now - (A.lastWakeAt || 0) < 3000) return false;
        A.lastWakeAt = now;
        A.wakeTries += 1;
        try {
            navigator.wakeLock
                .request('screen')
                .then((sentinel) => {
                    A.wake = sentinel;
                    try {
                        sentinel.addEventListener('release', () => {
                            A.wake = null;
                        });
                    } catch (e) {
                        /* 忽略 */
                    }
                })
                .catch(() => {
                    A.wakeDenied += 1;
                });
        } catch (e) {
            A.wakeDenied += 1;
        }
        return false;
    },

    // ===== 五、停与摘要 =====
    // 放锁，以及给 HUD 的一行标记。

    /**
     * 放锁（用户点停止 / 收工时调）。
     * 先 `_release()` 让 Web Lock 回调 resolve，锁才会真的释放；再 release 屏幕唤醒锁。
     * 副作用：改 `locked` / `heldSince` / `wake`，清 `_hold` / `_release`。
     */
    stop() {
        const A = QSC.awake;
        A.locked = false;
        A.heldSince = 0;
        try {
            if (A._release) A._release();
        } catch (e) {
            /* 忽略 */
        }
        A._release = null;
        A._hold = null;
        try {
            if (A.wake && typeof A.wake.release === 'function') A.wake.release();
        } catch (e) {
            /* 忽略 */
        }
        A.wake = null;
    },

    /**
     * 状态摘要，给 HUD / 调试脚本看。
     * @returns {{supported:boolean, locked:boolean, heldSec:number, requests:number,
     *            wake:boolean, wakeTries:number, wakeDenied:number}}
     *         heldSec = 已经持锁多少秒（没持锁时 0）
     * 纯读，无副作用。
     */
    info() {
        const A = QSC.awake;
        return {
            supported: A.supported(),
            locked: A.locked,
            heldSec: A.heldSince ? Math.round((Date.now() - A.heldSince) / 1000) : 0,
            requests: A.requests,
            wake: !!A.wake,
            wakeTries: A.wakeTries,
            wakeDenied: A.wakeDenied,
        };
    },

    /**
     * 一行摘要，给 HUD 用：'不睡' / '不睡·半' / ''
     *   '不睡'   = Web Lock 拿到了（页面不会被冻，最强）
     *   '不睡·半' = 只有屏幕唤醒锁（标签页仍可能被冻，但屏幕不会睡）
     * @returns {string}
     */
    badge() {
        const A = QSC.awake;
        if (A.locked) return '不睡';
        if (A.wake) return '不睡·半';
        return '';
    },
};
