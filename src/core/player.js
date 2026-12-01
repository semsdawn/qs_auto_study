/**
 * 播放器控制：自动播放 + 阻断自动暂停 + 卡住自愈。
 *
 * 【位置】谁调、哪一页、进出什么、失败怎么退：
 *   - 调用方：`QSC.driver.runVideo()`（播放页 CourseShow，bootShow → advance → runVideo）。
 *     调用顺序固定：`lock(video)` → `setRate(video, rate)` → `play(video)`，收尾 `unlock()` 或 `halt()`。
 *     HUD 只通过 `stats()` 读计数，不改这里的任何状态。
 *   - 页面：`degree.qingshuxuetang.com/…/CourseShow`。视频在 `#playerContainer` 里，但播放器是
 *     异步建的（要等 `getLastPlayerTime` 回来），之后还会整个重建（换清晰度、切节点、进下一节）。
 *   - 输入：一个真的 `HTMLVideoElement`（driver 用 `wait()` 拿到）。拿不到就说明这一节没有视频
 *     （html 课件 / 文字章节），driver 自己跳过，本模块不参与。
 *   - 输出：没有返回值。状态全在 LOCK / AUDIO 里，由 `stats()` 汇总给 HUD。
 *   - 失败退回：钩子挂不上（原型被冻结、被 CSP 拦）→ 只剩心跳巡检那条路续播；音量放不开 →
 *     退回静音，学习记录交给 `QSC.record` 的补记账兜底；`video` 一直不出现 → `wait()` 返回 null。
 *
 * 【机制】页面上会把视频掐掉的来源逐个堵：
 *
 *  1. CoursewarePlayer.pause()          —— 平台自己的暂停入口（防挂机弹窗里 pausePlayer() 调的）
 *  2. videojs player.pause()            —— jsVideo 包装层（**每次 lock 都重试挂载**：这个对象
 *                                          常常比 video 元素晚建，一次性挂载会整条漏掉）
 *  3. HTMLMediaElement.pause()          —— 最底层，任何库最后都会落到这里
 *  4. pause 事件 / 心跳巡检             —— 兜底：只要暂停就立刻续播
 *  5. 卡住自愈                          —— 在播但 currentTime 不推进（缓冲死锁、后台媒体挂起、
 *                                          平台把源摘了又挂，都会长这样）→ 喊 play()，再不行轻推一下
 *
 * 巡检不走 setInterval：交给 QSC.vital 的 worker 心跳，后台被节流也能续上。
 *
 * 只锁「我们正在播的那个 video」，不影响页面其它媒体，也不影响跳转前的正常收尾。
 */
var QSC = (window.QSC = window.QSC || {});

QSC.player = {
    // ===== 一、锁与音量的状态 =====
    // 上锁期间的全部计数：拦了几次 pause、续播几次、目标速度与伪装开关。

    /**
     * 上锁状态。所有字段都由 driver 的播放流程驱动，`unlock()` 时只清 on/rate/hide，
     * 其它计数留着给 `stats()` 读（跨节点累加，不重置）。
     */
    LOCK: {
        /** 是否处于上锁状态：true 时我们的钩子会拦 pause、心跳会续播 */
        on: false,
        /** 当前被锁的 video 元素；播放器重建时心跳会把它换成新元素 */
        video: null,
        /**
         * 放行标志。置 true 后自己的钩子不再拦 pause —— 收尾/跳页时让平台自己的
         * 暂停、结算逻辑正常工作（否则它会以为视频还在播，记录结不掉）。
         */
        allow: false,
        /** 累计拦下了多少次 pause（平台 + 库的总和），只作诊断 */
        blocked: 0,
        /** 因检测到暂停（事件或心跳）而重新 play 的次数 */
        replays: 0,
        /** 判定「在播但不推进」并喊 play() 的次数 */
        stalls: 0,
        /** 轻推 currentTime 的次数（只在真卡死时才动，平时绝不碰进度） */
        nudges: 0,
        /** 跟上播放器重建、把锁迁到新 video 上的次数 */
        adopted: 0,
        /** 上一拍看到的 currentTime（-1 = 还没看到过），判定「有没有推进」就靠它 */
        lastCt: -1,
        /** 连续多少拍 currentTime 没动（0 = 正常推进中） */
        idleBeats: 0,
        /** 真实播放速度（我们自己的目标值） */
        rate: 1,
        /** 对外谎报的速度：平台读到的一律是它 */
        report: 1,
        /** 是否在伪装（>1 倍速时才开） */
        hide: false,
    },

    /**
     * 播放时把音量放开到多少。
     *
     * 为什么要放开：Chromium 内核（Edge 的「睡眠标签页」、Chrome 的 tab freezing）
     * 只冻「安静」的标签页。静音自动播放的课件页既不出声、也没有用户点击，
     * 后台十几分钟就会被整页冻住 —— 视频解码会先停后跳（看着像「样式怪但进度条在动」），
     * 而页面里的 JS（平台的 2 分钟记账心跳）全停，学习记录就此断掉。
     * 放开一点点声音（0.08，够被判为 audible，不吵）就能让标签页始终「有声」，
     * 不会被冻、也不会被降级节流。放不出来就退回静音，靠 QSC.record 补记账兜底。
     */
    AUDIO: {
        /** 目标音量。0.08 是「能被判为 audible」的下限量级：再小可能被当静音，大了会吵到用户 */
        want: 0.08,
        /** true = 这一页已经在出声。此后 `play()` 只补速度/播放状态，绝不把声音按回静音 */
        on: false,
        /** 累计尝试放开的次数（诊断用，HUD 的 audioTried） */
        tried: 0,
        /** 连续失败次数。到 3 就停手等用户手势：再试只是空转，还可能把播放打断 */
        failed: 0,
        /** 上次尝试放开的时间戳，用于 10 秒限速（见 `audible()` 里的说明） */
        lastAt: 0,
        /** 有一次「放开后 400ms 复查」在飞行中，防止 play() 连调时堆出成千上万个定时器 */
        _pending: false,
        /** 已经挂过一次性手势监听（pointerdown / keydown / touchstart），不需要再挂 */
        _gesture: false,
    },

    /** 原始 `HTMLMediaElement.prototype.pause`，拦完之后要放行到它 */
    _origPause: null,
    /** 原始 playbackRate 的存取器（真正改速度必须走它，绕过我们自己的包装） */
    _rateDesc: null,

    // ===== 二、装钩子 =====
    // 平台 / 库 / 原型三层 pause 入口逐层挂上，晚出现的入口每次 lock 都补一次。

    /**
     * 装钩子。幂等：每次 lock 都调一遍，晚出现的入口能被补挂上。
     *
     * 副作用：改 `HTMLMediaElement.prototype.pause`（进程内一次）、平台/库对象上的 pause、
     * `playbackRate` 原型存取器。全部带 `__qsc*` 标记，重复调用不会套娃。
     */
    patch() {
        const P = QSC.player;

        // 1) 最底层：HTMLMediaElement.pause
        const proto = window.HTMLMediaElement && window.HTMLMediaElement.prototype;
        if (proto && typeof proto.pause === 'function' && !P._origPause) {
            P._origPause = proto.pause;
            proto.pause = function () {
                const L = P.LOCK;
                if (L.on && L.video && this === L.video && !L.allow) {
                    L.blocked += 1;
                    return;
                }
                return P._origPause.apply(this, arguments);
            };
        }

        // 2) 平台包装层：CoursewarePlayer.pause
        const cp = window.CoursewarePlayer;
        if (cp && typeof cp.pause === 'function' && !cp.__qscPause) {
            const orig = cp.pause;
            cp.pause = function () {
                if (P.LOCK.on) {
                    P.LOCK.blocked += 1;
                    return;
                }
                return orig.apply(cp, arguments);
            };
            cp.__qscPause = true;
        }

        // 3) videojs Player.pause —— 对象晚建，所以每次 lock 都重查
        const vp = cp && cp.videoPlayer;
        const vjs = vp && vp.player;
        if (vjs && typeof vjs.pause === 'function' && !vjs.__qscPause) {
            const orig = vjs.pause;
            vjs.pause = function () {
                if (P.LOCK.on) {
                    P.LOCK.blocked += 1;
                    return;
                }
                return orig.apply(vjs, arguments);
            };
            vjs.__qscPause = true;
        }

        // 4) 「确认是否在观看视频」弹窗：自动点确定，别让它把播放掐掉
        //
        //    平台怪癖：这个弹窗的取消分支会暂停播放器，确认分支只是回调 true。
        //    所以这里不走真弹窗，直接把回调按「用户点了确定」触发掉。
        const dlg = window.QingshuDialog;
        if (dlg && typeof dlg.confirm === 'function' && !dlg.__qscConfirm) {
            const origConfirm = dlg.confirm;
            dlg.confirm = function (opts) {
                if (P.LOCK.on) {
                    const title = opts && opts.title ? String(opts.title) : '';
                    if (/观看|学习|继续/.test(title)) {
                        try {
                            if (opts.callback) opts.callback(true);
                        } catch (e) {
                            /* 忽略 */
                        }
                        return;
                    }
                }
                return origConfirm.apply(dlg, arguments);
            };
            dlg.__qscConfirm = true;
        }

        // 5) 倍速伪装：平台读 playbackRate 时永远看到 1，实际按 LOCK.rate 播。
        //
        //    为什么不在 video 实例上覆盖：平台/播放器下次 `el.playbackRate = 1` 就能把
        //    实例属性连同我们的定义一起换掉；改原型存取器则一直有效，且只对「我们上锁的
        //    那个 video」说谎，页面上其它媒体拿到的是真值。
        //    注意不能在原型上「读」一次 playbackRate 来判断存不存在：原生 getter 的
        //    this 必须是真的媒体元素，拿原型当 this 会抛 Illegal invocation。
        if (proto && !P._rateDesc) {
            const desc = Object.getOwnPropertyDescriptor(proto, 'playbackRate');
            if (desc && desc.get && desc.set) {
                try {
                    Object.defineProperty(proto, 'playbackRate', {
                        configurable: true,
                        enumerable: desc.enumerable,
                        get() {
                            const L = P.LOCK;
                            if (L.hide && this === L.video && !L.allow) return L.report;
                            return desc.get.call(this);
                        },
                        set(v) {
                            const L = P.LOCK;
                            // 平台想把速度按回去（换清晰度、恢复默认、点倍速按钮）
                            // 时，只要还在上锁，就一律翻译成我们的目标速度
                            if (L.hide && this === L.video && !L.allow) return desc.set.call(this, L.rate);
                            return desc.set.call(this, v);
                        },
                    });
                    P._rateDesc = desc;
                } catch (e) {
                    P._rateDesc = null;
                }
            }
        }
    },

    // ===== 三、倍速 =====
    // 只改真实速度、对外一直报 1，且每次续播都要重新压一遍。

    /**
     * 设定播放速度。1 = 原速；2 = 两倍速（对外仍报 1）。
     * 只影响我们上锁的那个 video。
     *
     * @param {HTMLVideoElement|null} video 目标元素；为 null 时只记目标值（`applyRate` 之后补压）
     * @param {number} rate 目标速度，会被夹到 0.5~4
     * 副作用：写 LOCK.rate/report/hide、改 video 的真实速率、把 defaultPlaybackRate 压成 1。
     * 夹在 1.001 是因为 hide 要判断「是不是真的加速了」：1.001 以内视同原速，避免浮点抖动
     * 让伪装莫名其妙打开（对外谎报 1 却把速度压到 1.0001，纯属自找麻烦）。
     */
    setRate(video, rate) {
        const P = QSC.player;
        const L = P.LOCK;
        const v = Math.max(0.5, Math.min(4, Number(rate) || 1));
        L.rate = v;
        L.hide = v > 1.001;
        L.report = 1;
        if (!video) return;
        if (P._rateDesc) {
            try {
                P._rateDesc.set.call(video, v);
            } catch (e) {
                /* 忽略 */
            }
        } else {
            try {
                video.playbackRate = v;
            } catch (e) {
                /* 忽略 */
            }
        }
        // 播放器重建 video 时会按 defaultPlaybackRate 起速，压成 1 免得它把我们带跑
        try {
            if (video.defaultPlaybackRate !== 1) video.defaultPlaybackRate = 1;
        } catch (e) {
            /* 忽略 */
        }
    },

    /**
     * 把当前目标速度重新压到 video 上（续播 / 视频元素被换掉之后必做）。
     *
     * 为什么每次续播都要压：播放器重建元素、切清晰度都会把 playbackRate 打回 1，
     * 而我们的伪装存取器只在 `LOCK.hide && this === L.video` 时生效 —— 新元素上不主动
     * set 一次，就真的按 1 倍速跑了。
     *
     * @param {HTMLVideoElement|null} video
     * 副作用：写 video 的真实速率。无返回值。
     */
    applyRate(video) {
        const P = QSC.player;
        if (!video) return;
        const rate = P.LOCK.rate || 1;
        if (!P._rateDesc) {
            try {
                video.playbackRate = rate;
            } catch (e) {
                /* 忽略 */
            }
            return;
        }
        try {
            P._rateDesc.set.call(video, rate);
        } catch (e) {
            /* 忽略 */
        }
    },

    // ===== 四、找 video、等 video =====
    // 先找元素、再等它就绪；html 课件靠 iframe 提前认输。

    /**
     * 播放区里的 video（播放页才有）。
     * @returns {HTMLVideoElement|null}
     * 先认 `#playerContainer` 里的（正常播放页），再退回 videojs 的 `.vjs-tech`
     * （平台改版、容器 id 变了的时候还有一手）。
     */
    find() {
        const box = document.querySelector('#playerContainer');
        const v = box ? box.querySelector('video') : null;
        if (v) return v;
        return document.querySelector('video.vjs-tech') || null;
    },

    /**
     * 播放区里是不是内嵌了 html 课件（iframe），用来提前判定「本页没有视频」。
     *
     * 平台怪癖：html / 文字章节也走同一个 CourseShow 页面，播放器位置放的是 iframe
     * （视频其实在子文档里，跨域拿不到），这种页面永远等不到 video 元素。
     * @returns {boolean}
     */
    hasFrame() {
        const box = document.querySelector('#playerContainer');
        return !!(box && box.querySelector('iframe'));
    },

    /**
     * 等 video 就绪。
     * 实测：视频页 300~600ms 内出现（要等 getLastPlayerTime 回来才建播放器）；
     * html 课件页永远等不到，看到 iframe 就提前返回 null，省掉无谓等待。
     *
     * @param {number} [timeout=6000] 上限。6 秒是实测「慢页也够」的上限：正常 300~600ms 就出来，
     *        留 10 倍余量；再长就是这页真没视频，多等只是白拖。
     * @returns {Promise<HTMLVideoElement|null>} null = 这一节没有可播的 video
     * 副作用：起 QSC.vital 心跳、挂/摘一个订阅、留一个哨兵定时器。
     */
    wait(timeout) {
        timeout = timeout || 6000;
        return new Promise((resolve) => {
            const t0 = Date.now();
            let done = false;
            const fin = (v) => {
                if (done) return;
                done = true;
                try {
                    QSC.vital.off(tick);
                } catch (e) {
                    /* 忽略 */
                }
                resolve(v);
            };
            const tick = () => {
                if (done) return;
                const v = QSC.player.find();
                // 有 src 就算就绪：duration 常常要等元数据，但只要有源就能起播
                if (v && (v.currentSrc || v.src)) return fin(v);
                // 没 src 但 readyState>=1（HAVE_METADATA）：源是 blob/MSE 时读不到 src，只能看状态。
                // 等 1200ms 才认，免得抓到播放器刚建、还没挂源的半成品元素
                const waited = Date.now() - t0;
                if (v && waited > 1200 && v.readyState >= 1) return fin(v);
                // 没 video 但有 iframe：1500ms 足够播放器插完，还没出现就是 html 课件
                if (!v && QSC.player.hasFrame() && waited > 1500) return fin(null);
                if (waited > timeout) return fin(v || null);
            };
            // 挂在工作心跳上：切标签页时 150ms 的 setTimeout 会被节流成秒级，
            // 6 秒的上限会变成几十秒的「什么都没发生」
            try {
                QSC.vital.start();
                QSC.vital.on(tick);
            } catch (e) {
                /* 忽略：下面的哨兵还能兜住 */
            }
            tick();
            // 哨兵：心跳万一没起来（worker 被 CSP 拦 + timer 被回收），至少还能返回一次。
            // +2000 只是「比上限再宽一点」，不是新的判定时间
            setTimeout(() => fin(QSC.player.find() || null), timeout + 2000);
        });
    },

    // ===== 五、播放与「有声」 =====
    // 起播、放开音量挡标签页冻结；策略不允许就退回静音并等用户手势。

    /**
     * 播放。三步：
     *   1. 已经有声（AUDIO.on）：只补速度/播放状态，绝不把静音按回去；
     *   2. 否则先静音起播（自动播放策略的硬要求），起播成功再放开声音（audible）；
     *   3. 被策略顶掉：退回静音继续播，并挂一次性手势监听，等用户点这一页时再放开。
     *
     * @param {HTMLVideoElement|null} video
     * 副作用：改 muted/volume/playbackRate、调 video.play()、可能挂手势监听与 400ms 定时器。
     * 无返回值（续播是否成功由心跳下一拍再看）。
     */
    play(video) {
        const P = QSC.player;
        const A = P.AUDIO;
        if (!video) return;
        if (A.on) {
            P.applyRate(video);
            if (video.paused) {
                try {
                    video.play();
                } catch (e) {
                    /* 忽略 */
                }
            }
            return;
        }
        // 正在「放开音量」的 400ms 检查窗口里，别再按回静音 —— 自己跟自己打架会多等好几分钟
        if (!A._pending) {
            try {
                video.muted = true;
            } catch (e) {
                /* 忽略 */
            }
        }
        // 速度跟着 setRate 定的目标值走：每次续播都重新压一遍，
        // 因为播放器重建元素、切清晰度都会把 rate 打回 1
        P.applyRate(video);
        let p = null;
        try {
            p = video.play();
        } catch (e) {
            return;
        }
        if (p && typeof p.then === 'function') {
            p.then(() => P.audible(video)).catch(() => {
                A.failed += 1;
                A.on = false;
                P.waitGesture(video);
                try {
                    const p2 = video.play();
                    if (p2 && typeof p2.then === 'function') p2.then(() => {}).catch(() => {});
                } catch (e2) {
                    /* 忽略 */
                }
            });
        } else {
            P.audible(video);
        }
    },

    /**
     * 等一次真实用户手势（点击 / 按键），再放开音量。
     * 自动播放策略只认「用户激活」，脚本造不出来；但用户早晚会点这一页（他自己点进来的时候）。
     * 挂一次性的捕获监听，不拦事件、不阻止默认行为。
     *
     * @param {HTMLVideoElement|null} video
     * 副作用：挂三个 once 的捕获监听；触发时清掉失败计数并强制放开音量。无返回值。
     */
    waitGesture(video) {
        const P = QSC.player;
        const A = P.AUDIO;
        if (A._gesture || !(A.want > 0)) return;
        A._gesture = true;
        const go = () => {
            try {
                A.failed = 0;
                A.lastAt = 0;
                P.audible(video, true);
            } catch (e) {
                /* 忽略 */
            }
        };
        ['pointerdown', 'keydown', 'touchstart'].forEach((k) => {
            try {
                window.addEventListener(k, go, { capture: true, once: true, passive: true });
            } catch (e) {
                /* 忽略 */
            }
        });
    },

    /**
     * 让这一页「有声」——挡浏览器冻结标签页（见 AUDIO 的注释）。
     * force=true 时不走限速、不做 400ms 复查：给心跳用，专门把平台/播放器按回去的静音再放开。
     *
     * @param {HTMLVideoElement|null} video
     * @param {boolean} [force] 心跳/手势路径用：立刻放开，不问结果
     * 副作用：改 muted/volume、可能起一个 400ms 定时器、可能触发 waitGesture + play。
     * 无返回值（成败记在 AUDIO.on/failed 里）。
     */
    audible(video, force) {
        const P = QSC.player;
        const A = P.AUDIO;
        const want = A.want;
        if (!video || !(want > 0)) return;
        if (video.ended) return;
        // 容差 0.001：浮点音量设进去再读回来不会完全相等，用等号会永远判成「还没放开」
        if (!video.muted && Math.abs(video.volume - want) < 0.001) {
            A.on = true;
            return;
        }
        if (force) {
            try {
                video.volume = want;
                video.muted = false;
                // 记成「已经在放声音」：否则下一次 play() 又把它按回静音（自己跟自己打架）
                A.on = true;
            } catch (e) {
                /* 忽略 */
            }
            return;
        }
        if (A.failed >= 3) return; // 试了三次都放不出来：别再折腾播放，等用户手势（waitGesture）来救
        // 限速 10 秒：play() 每次续播都会调进来，不挡住就成了「放开→被掐→再放开」的死循环。
        // 10 秒足够跨过平台一次 pause 周期，又不会让一次失败尝试把后面几十秒都锁死
        const now = Date.now();
        if (now - (A.lastAt || 0) < 10000) return;
        A.lastAt = now;
        // 一次只挂一个「放开后 400ms 看结果」的检查：play() 会连着调很多次，
        // 不挡住就会堆出成千上万个定时器（实测一次能堆到 3000 多个）
        if (A._pending) return;
        A._pending = true;
        try {
            video.volume = want;
            video.muted = false;
        } catch (e) {
            A._pending = false;
            return;
        }
        A.tried += 1;
        // 400ms 后看结果：如果放开声音把播放掐了，说明策略不允许，退回静音。
        // 400 是实测「够策略做出反应、又不至于让人声先响一下再断」的窗口
        setTimeout(() => {
            A._pending = false;
            try {
                if (video.paused && !video.ended) {
                    video.muted = true;
                    A.failed += 1;
                    A.on = false;
                    P.waitGesture(video);
                    P.play(video);
                    return;
                }
                // 播放没被掐 → 说明策略允许放声音。注意这里不能读 video.muted 判定成败：
                // 平台/播放器可能在 400ms 内又把静音按回去，那不代表"不允许"。
                A.on = true;
            } catch (e) {
                /* 忽略 */
            }
        }, 400);
    },

    // ===== 六、上锁 =====
    // 一次 lock 把钩子、心跳、本轮计数全部就位。

    /**
     * 上锁：从现在起这个 video 不许被别处暂停，也不许停着不动。
     *
     * @param {HTMLVideoElement|null} video
     * 副作用：装钩子、起心跳、重置本轮的计数、给 video 挂 pause 监听、注册心跳订阅。
     * 无返回值。
     */
    lock(video) {
        const P = QSC.player;
        const L = P.LOCK;

        P.patch();
        QSC.vital.start();

        L.on = true;
        L.video = video;
        L.allow = false;
        L.blocked = 0;
        L.replays = 0;
        L.stalls = 0;
        L.nudges = 0;
        L.adopted = 0;
        L.lastCt = video ? video.currentTime : -1;
        L.idleBeats = 0;

        if (video && !video.__qscHooked) {
            video.__qscHooked = true;
            video.addEventListener('pause', P.onPause);
        }

        QSC.vital.on(P.onBeat);
    },

    // ===== 七、巡检与收尾 =====
    // pause 事件与 500ms 心跳两条续播路径，以及解锁、停机。

    /**
     * 被暂停 → 立刻续播（事件路径，比心跳快）。
     * 副作用：累加 LOCK.replays、可能立刻 play、再挂两个兜底定时器。
     * this 不用（监听器挂上去的），所以不用箭头函数也不读 this。
     */
    onPause() {
        const P = QSC.player;
        const L = P.LOCK;
        if (!L.on || !L.video) return;
        if (L.video.ended) return;
        L.replays += 1;
        const v = L.video;
        // 立刻喊一次：切标签页时平台可能每几秒就 pause 一次，等到 120ms 才恢复会一直被它压着打
        if (v.paused && !v.ended) P.play(v);
        // 再补两次兜底：play() 有可能被自动播放策略或平台随后的 pause 顶掉。
        // 120ms 是「上一次 play 的 Promise 已经 settle」的量级，400ms 覆盖平台慢一拍的 pause
        [120, 400].forEach((d) =>
            setTimeout(() => {
                const cur = L.video;
                if (L.on && cur && cur.paused && !cur.ended) P.play(cur);
            }, d)
        );
    },

    /**
     * 心跳巡检（500ms 一拍，由 QSC.vital 驱动）：暂停就续播，停在原地就自愈，
     * 播放器换了 video 就跟过去。
     * 三种情况都必须处理，因为它们对应三种不同的后台失效方式。
     *
     * 订阅者，参数由 vital 传入但这里不用（要的是「拍」而不是时间）。
     * 副作用：可能改 LOCK.video / currentTime / muted，可能反复调 play()。
     */
    onBeat() {
        const P = QSC.player;
        const L = P.LOCK;
        if (!L.on) return;

        // 播放器重建：video 元素被换掉，旧引用上的锁等于没有
        const cur = P.find();
        if (cur && cur !== L.video) {
            L.adopted += 1;
            if (L.video && L.video.__qscHooked) {
                L.video.removeEventListener('pause', P.onPause);
                L.video.__qscHooked = false;
            }
            L.video = cur;
            L.lastCt = cur.currentTime;
            L.idleBeats = 0;
            if (!cur.__qscHooked) {
                cur.__qscHooked = true;
                cur.addEventListener('pause', P.onPause);
            }
            P.patch();
            if (cur.paused && !cur.ended) P.play(cur);
            else P.applyRate(cur);
            if (P.AUDIO.on) P.audible(cur, true);
            return;
        }

        const v = L.video;
        if (!v) return;
        if (v.ended) return;

        // 平台/播放器把静音按回去（切清晰度、重播都会）→ 立刻再放开。
        // 「这一页有声」正是挡住浏览器冻结标签页的唯一办法，断了就等于记录会断。
        if (P.AUDIO.on && v.muted) P.audible(v, true);

        if (v.paused) {
            L.replays += 1;
            L.lastCt = v.currentTime;
            L.idleBeats = 0;
            P.play(v);
            return;
        }

        // 在播（paused=false）但进度不推进：缓冲死锁 / 后台媒体被挂起 / 源被摘
        // 注意倒退：循环播放回绕、平台自己 seek 都会让 currentTime 变小，那不是卡住
        if (v.currentTime < L.lastCt - 0.5) {
            // 0.5 秒倒退才认：正常播放的两次采样之间 currentTime 偶尔会有毫秒级抖动
            L.lastCt = v.currentTime;
            L.idleBeats = 0;
            return;
        }
        if (v.currentTime > L.lastCt + 0.05) {
            // 0.05 秒 = 整拍 500ms 里的「至少推进了一点」。门槛再小会把缓冲期的微小推进
            // 也算成正常，卡住就永远判不出来；再大则会误判慢速/低码率片段
            L.lastCt = v.currentTime;
            L.idleBeats = 0;
            return;
        }

        L.idleBeats += 1;
        // 3 秒没动（6 拍 × 500ms）：先喊一声 play()
        if (L.idleBeats === 6) {
            L.stalls += 1;
            P.play(v);
            return;
        }
        // 10 秒还没动（20 拍）：轻推 0.3s。只作故障恢复，平时绝不碰 currentTime。
        // 0.3 秒足以让解码器重新拿到数据，又小到不会影响「学习进度」的门槛计算
        if (L.idleBeats >= 20) {
            L.nudges += 1;
            L.idleBeats = 0;
            try {
                const dur = isFinite(v.duration) ? v.duration : 0;
                const next = v.currentTime + 0.3;
                // 留 0.2 秒尾巴：推到 duration 上会直接触发 ended，学习记录可能来不及结算
                v.currentTime = dur > 0 ? Math.min(next, Math.max(dur - 0.2, 0)) : next;
            } catch (e) {
                /* 忽略 */
            }
            P.play(v);
        }
    },

    /**
     * 解锁（离开页面前调用，让平台自己的收尾逻辑正常工作）。
     * 副作用：摘掉心跳订阅、清 video 上的 pause 监听、把速度还回 1、停心跳（会把可见性伪装一起还原）。
     * 无返回值。
     */
    unlock() {
        const P = QSC.player;
        const L = P.LOCK;
        QSC.vital.off(P.onBeat);
        L.allow = true;
        if (L.video && L.video.__qscHooked) {
            L.video.removeEventListener('pause', P.onPause);
            L.video.__qscHooked = false;
        }
        // 收尾阶段把速度还回 1：平台的记录逻辑、我们自己的播放结束判定都按原速走
        if (L.video && P._rateDesc) {
            try {
                P._rateDesc.set.call(L.video, 1);
            } catch (e) {
                /* 忽略 */
            }
        }
        L.rate = 1;
        L.hide = false;
        L.on = false;
        QSC.vital.stop();
    },

    /**
     * 解锁 + 真的把视频停下来（用户点「停止」/ 执行器收工时用）。
     * 必须先 unlock 再暂停：`allow` 没置 true 的时候调 pause 会被自己的钩子拦掉。
     * 副作用：同 `unlock()`，外加一次真 pause。无返回值。
     */
    halt() {
        const v = QSC.player.LOCK.video;
        QSC.player.unlock();
        if (v && !v.ended) {
            try {
                if (QSC.player._origPause) QSC.player._origPause.call(v);
                else v.pause();
            } catch (e) {
                /* 忽略 */
            }
        }
    },

    // ===== 八、对外摘要 =====
    // 只读快照，给 HUD 与调试脚本看。

    /**
     * 给 HUD / 调试脚本看的一行摘要。
     * @returns {{blocked:number, replays:number, stalls:number, nudges:number, adopted:number,
     *            rate:number, sound:boolean, audioTried:number, audioFailed:number}}
     * 纯读，无副作用。
     */
    stats() {
        const L = QSC.player.LOCK;
        const A = QSC.player.AUDIO;
        return {
            blocked: L.blocked,
            replays: L.replays,
            stalls: L.stalls,
            nudges: L.nudges,
            adopted: L.adopted,
            rate: L.rate,
            sound: A.on,
            audioTried: A.tried,
            audioFailed: A.failed,
        };
    },
};
