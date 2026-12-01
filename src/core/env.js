/**
 * 运行时环境：域名、路径、页面类型判定。
 *
 * 平台把所有页面都挂在 `https://degree.qingshuxuetang.com/<学校代码>/...` 下，
 * 学校代码不硬编码，直接取 pathname 首段（例如 /lnsy/Student/... → 'lnsy'），
 * 换学校/换站点都不用改代码。
 *
 * 本模块只做「看和算」：读 location、解析 query、判页面类型，不发请求、不碰 DOM 结构。
 * `QSC.app.start()` 全靠这几个 is*Page() 决定这一页该干什么。
 */
var QSC = (window.QSC = window.QSC || {});

QSC.env = {
    // ===== 一、站点信息 =====

    /** 学历平台域名（课程页、数据接口都在这个域上） */
    DEGREE_HOST: 'degree.qingshuxuetang.com',

    /**
     * 学校代码：pathname 首段。
     * /lnsy/Student/Course/CourseList → 'lnsy'
     */
    school() {
        const seg = location.pathname.split('/').filter(Boolean);
        return seg.length ? seg[0] : '';
    },

    // ===== 二、页面类型判定（app.start() 的分派依据） =====

    /** 课程详情页 CourseStudy：面板主战场 */
    isCourseStudyPage() {
        return /\/Student\/Course\/CourseStudy\b/i.test(location.pathname);
    },

    /** 课程列表页（CourseList / 课程学习首页），成绩总览的入口 */
    isCourseListPage() {
        return /\/Student\/Course(\/CourseList)?\/?$/i.test(location.pathname);
    },

    /** 单个课件的播放页 CourseShow：执行器在这里推进一格 */
    isCourseShowPage() {
        return /\/Student\/Course\/CourseShow\b/i.test(location.pathname);
    },

    /** 作业答题页 ExercisePaper：逐题作答 + 交卷 */
    isQuizPage() {
        return /\/Student\/ExercisePaper\b/i.test(location.pathname);
    },

    // ===== 三、风控静默页 =====

    /**
     * 平台风控把账号静默了：这一页只有一句倒计时，读不到课程、记不上时长。
     * 命中时除了显示倒计时，什么都不要做（多发一次请求只会加长静默）。
     */
    isFrozenPage() {
        return /\/FrozenAccount\b/i.test(location.pathname);
    },

    /**
     * 从「静默时间：59 分 08 秒」里读出剩余秒数（可能带「时」）。
     * 读不到返回 null，调用方自己要准备好「没有倒计时」的文案。
     */
    frozenLeft(text) {
        const s = String(text == null ? (document.body ? document.body.innerText : '') : text);
        const m = s.match(/静默时间[:：]\s*(?:(\d+)\s*时)?\s*(?:(\d+)\s*分)?\s*(?:(\d+)\s*秒)?/);
        if (!m || (!m[1] && !m[2] && !m[3])) return null;
        const total =
            parseInt(m[1] || '0', 10) * 3600 + parseInt(m[2] || '0', 10) * 60 + parseInt(m[3] || '0', 10);
        return total > 0 ? total : null;
    },

    // ===== 四、query 解析 =====

    /**
     * `?a=1&b=2` → { a: '1', b: '2' }
     * 不用 URLSearchParams：平台的 href 偶尔带未编码的中文和 `+`，这里自己解更稳。
     */
    query(search) {
        const out = {};
        const s = (search || '').replace(/^\?/, '');
        if (!s) return out;
        s.split('&').forEach((pair) => {
            if (!pair) return;
            const i = pair.indexOf('=');
            const k = i < 0 ? pair : pair.slice(0, i);
            const v = i < 0 ? '' : pair.slice(i + 1);
            try {
                out[decodeURIComponent(k)] = decodeURIComponent(v.replace(/\+/g, ' '));
            } catch (e) {
                // 非法的百分号编码：原样保留，总比整条 query 丢掉好
                out[k] = v;
            }
        });
        return out;
    },
};
