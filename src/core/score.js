/**
 * 读取课程成绩：请求 CourseScore 接口并解析返回的 HTML 片段。
 *
 * 平台没有给成绩的 JSON 接口——课程页「成绩」tab 就是把这个片段塞进 DOM 的，
 * 所以这里也照它的样子发同一个请求，再用 DOMParser 在内存里解析（不插进页面）。
 * 一次请求拿到的东西包括：总评 / 平时 / 期末三行汇总，以及平时分下面
 * 「登录得分 / 课件学习 / 网络资料 / 课程作业 …」每个计分项的名称、满分、已得分。
 *
 * 调用方：`QSC.app.readScore()`（课程页面板）和 `QSC.list.detail()`（总览补明细）。
 * 两个调用方都走 `QSC.list.spend()` 的请求预算，本模块自己不再记账。
 */
var QSC = (window.QSC = window.QSC || {});

QSC.score = {
    /** 取文本里的第一个数字（"99分" → 99，"0.5" → 0.5）；取不到返回 null */
    num(text) {
        const m = String(text == null ? '' : text).match(/-?\d+(?:\.\d+)?/);
        return m ? parseFloat(m[0]) : null;
    },

    /** 文本归一：全角空格/换行压成一个半角空格，去首尾空白 */
    tidy(text) {
        return String(text == null ? '' : text)
            .replace(/[\s\u00a0]+/g, ' ')
            .trim();
    },

    /**
     * "登录得分(15分)" / "教学点学习 ( 0分 )" → { name, full }
     */
    splitLabel(text) {
        const s = QSC.score.tidy(text);
        const m = s.match(/^(.+?)\s*[(（]\s*(?:共\s*)?(\d+(?:\.\d+)?)\s*分?\s*[)）]\s*$/);
        if (!m) return { name: s, full: null };
        return { name: QSC.score.tidy(m[1]), full: parseFloat(m[2]) };
    },

    /**
     * 构造成绩接口 URL。
     * 只需要 courseId（有 teachplanCourseId 就一起带上，页面也是这么发的）；
     * `_` / `_t` 是平台自己在用的时间戳去缓存参数，照抄一份免得被 CDN/浏览器缓存住旧分数。
     */
    url(course) {
        if (!course || !course.ids || !course.ids.courseId) return null;
        const tpc = course.ids.teachplanCourseId;
        const school = course.school || QSC.env.school();
        const ts = Date.now();
        const qs = [`courseId=${encodeURIComponent(course.ids.courseId)}`];
        if (tpc) qs.push(`teachplanCourseId=${encodeURIComponent(tpc)}`);
        qs.push(`_=${ts}`, `_t=${ts}`);
        return `https://${QSC.env.DEGREE_HOST}/${school}/Student/Course/CourseScore?${qs.join('&')}`;
    },

    /**
     * 请求原始 HTML（同源 GET，带 Cookie）。
     * 平台靠 Cookie 认人，`credentials: 'include'` 不能省；返回体是片段不是整页。
     */
    async fetchHtml(url) {
        const res = await fetch(url, {
            credentials: 'include',
            headers: {
                accept: '*/*',
                'x-requested-with': 'XMLHttpRequest',
            },
            cache: 'no-store',
        });
        const text = await res.text();
        if (!res.ok) {
            const err = new Error(`HTTP ${res.status}`);
            err.status = res.status;
            throw err;
        }
        return text;
    },

    /**
     * 解析成绩 HTML。
     * 结构（2026-11 实测）：
     *   ul.class-score
     *     li.title-background               分组标题（含满分）
     *     li[id$=SummaryTbl]                .title-class-score 名称(满分) / .study-login 得分
     *     div.usual-score-container         包住 8 个明细 li（HTML 不合法但浏览器保留）
     */
    parse(html) {
        const doc = new DOMParser().parseFromString(html, 'text/html');

        const captionTitleEl = doc.querySelector('.caption .caption-title') || doc.querySelector('.caption-title');
        const scoreEl = captionTitleEl ? captionTitleEl.querySelector('.score') : null;
        const totalText = scoreEl ? QSC.score.tidy(scoreEl.textContent) : null;

        let usual = null;
        let finalScore = null;
        doc.querySelectorAll('.caption p').forEach((p) => {
            const t = QSC.score.tidy(p.textContent);
            if (/平时成绩/.test(t)) {
                usual = QSC.score.num(t);
            } else if (/期末成绩|期末分数/.test(t)) {
                finalScore = QSC.score.num(t);
            }
        });

        const groups = [];
        let current = null;
        const seen = new Set();

        doc.querySelectorAll('ul.class-score li').forEach((li) => {
            const cls = li.getAttribute('class') || '';
            const titleEl = li.querySelector('.title-class-score');

            if (cls.includes('title-background')) {
                const raw = titleEl ? QSC.score.tidy(titleEl.textContent) : '';
                const { name, full } = QSC.score.splitLabel(raw);
                current = { name: name || '未命名分组', full, items: [] };
                groups.push(current);
                return;
            }

            const scoreNode = li.querySelector('.study-login');
            if (!scoreNode) return;

            const raw = titleEl ? QSC.score.tidy(titleEl.textContent) : '';
            const { name, full } = QSC.score.splitLabel(raw);
            const id = li.id || null;
            const score = QSC.score.num(scoreNode.textContent);

            if (!current) {
                current = { name: '未分组', full: null, items: [] };
                groups.push(current);
            }
            // 去重（同一 li 不会被重复遍历，这里防未来结构变化）
            const dedupeKey = id || `${current.name}::${name}`;
            if (seen.has(dedupeKey)) return;
            seen.add(dedupeKey);

            current.items.push({
                id,
                // li 的 id 形如 `LoginSummaryTbl`，去掉后缀就是计分项的 key（login/study/ebook/quiz）
                key: id ? id.replace(/SummaryTbl$/, '') : null,
                name,
                full,
                score,
                // 完成度百分比（0~100，一位小数）；满了就是 100
                ratio: full && score != null ? Math.round((score / full) * 1000) / 10 : null,
            });
        });

        const items = groups.reduce((acc, g) => acc.concat(g.items), []);

        // 空片段分两种：账号未激活（平台明确说了）和纯粹没数据，文案不一样
        if (!groups.length && !totalText) {
            const limited = /暂不开放|未激活|未激活状态/.test(doc.body ? doc.body.textContent : '');
            return {
                ok: false,
                reason: limited ? 'score-locked' : 'empty-score',
                message: limited ? '账号未激活，网上学习记录不开放' : '成绩片段为空',
            };
        }

        /**
         * 返回结构（面板与总览都吃这个）：
         *   total   总评分数（平时×40% + 期末×60%）
         *   usual   平时成绩（0~100），总览里唯一关心的数字
         *   final   期末分数（没考试时是 0）
         *   groups  按平台分组：登录 / 课件学习 / 网络资料 / 课程作业 …
         *   items   上面各组的明细摊平，key 用来对 登录(login)/课件(study)/资料(ebook)/作业(quiz)
         */
        return {
            ok: true,
            total: QSC.score.num(totalText),
            usual,
            final: finalScore,
            groups,
            items,
        };
    },

    /**
     * 读 + 解析，一步到位。
     * 永远不抛：失败也返回 `{ ok:false, reason, message }`，让面板去决定怎么提示。
     * 成功时额外挂 `url` / `fetchedAt`，面板用它显示「上次读取时间」。
     */
    async load(course) {
        const url = QSC.score.url(course);
        if (!url) return { ok: false, reason: 'missing-courseId', message: '缺少 courseId' };
        try {
            const html = await QSC.score.fetchHtml(url);
            const parsed = QSC.score.parse(html);
            parsed.url = url;
            parsed.fetchedAt = new Date().toISOString();
            return parsed;
        } catch (e) {
            return {
                ok: false,
                reason: e.status === 401 || e.status === 403 ? 'unauthorized' : 'request-failed',
                message: e.message,
                url,
                fetchedAt: new Date().toISOString(),
            };
        }
    },
};
