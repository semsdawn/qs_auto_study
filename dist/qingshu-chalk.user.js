// ==UserScript==
// @name         青书学习面板 · Chalk
// @namespace    super_study.qingshu.chalk
// @version      0.16.0
// @description  青书学堂学习面板：课程数据一览、成绩总览（只看平时分）、课件/资料/作业进度状态牌与自动推进
// @author       YG
// @license      MIT
// @match        *://*.qingshuxuetang.com/*
// @grant        none
// @run-at       document-idle
// @noframes
// ==/UserScript==

(function () {
    'use strict';

/* ===== src/core/env.js ===== */
var QSC = (window.QSC = window.QSC || {});

QSC.env = {

    DEGREE_HOST: 'degree.qingshuxuetang.com',

    school() {
        const seg = location.pathname.split('/').filter(Boolean);
        return seg.length ? seg[0] : '';
    },

    isCourseStudyPage() {
        return /\/Student\/Course\/CourseStudy\b/i.test(location.pathname);
    },

    isCourseListPage() {
        return /\/Student\/Course(\/CourseList)?\/?$/i.test(location.pathname);
    },

    isCourseShowPage() {
        return /\/Student\/Course\/CourseShow\b/i.test(location.pathname);
    },

    isQuizPage() {
        return /\/Student\/ExercisePaper\b/i.test(location.pathname);
    },

    isFrozenPage() {
        return /\/FrozenAccount\b/i.test(location.pathname);
    },

    frozenLeft(text) {
        const s = String(text == null ? (document.body ? document.body.innerText : '') : text);
        const m = s.match(/静默时间[:：]\s*(?:(\d+)\s*时)?\s*(?:(\d+)\s*分)?\s*(?:(\d+)\s*秒)?/);
        if (!m || (!m[1] && !m[2] && !m[3])) return null;
        const total =
            parseInt(m[1] || '0', 10) * 3600 + parseInt(m[2] || '0', 10) * 60 + parseInt(m[3] || '0', 10);
        return total > 0 ? total : null;
    },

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
                out[k] = v;
            }
        });
        return out;
    },
};

/* ===== src/core/course.js ===== */
var QSC = (window.QSC = window.QSC || {});

QSC.course = {
    tidy(text) {
        return String(text == null ? '' : text)
            .replace(/[\s\u00a0]+/g, ' ')
            .trim();
    },

    readIds(doc, loc) {
        const q = QSC.env.query(loc.search || location.search);
        const ids = {
            courseId: q.courseId || null,
            teachPlanId: q.teachPlanId || q.teachplanId || null,
            periodId: q.periodId || null,
            classId: q.classId || null,
            teachplanCourseId: q.teachplanCourseId || null,
        };

        if (!ids.teachplanCourseId) {
            const anchors = Array.from(doc.querySelectorAll('a[href]'));
            for (const a of anchors) {
                const href = a.getAttribute('href') || '';
                const m = href.match(/[?&]teachplanCourseId=(\d+)/i);
                if (m) {
                    ids.teachplanCourseId = m[1];
                    break;
                }
            }
        }
        return ids;
    },

    readIdentity(doc) {
        const nameEl = doc.querySelector('.course-name .name') || doc.querySelector('.course-name');
        const labelEl = doc.querySelector('.course-name .label');
        const name = nameEl ? QSC.course.tidy(nameEl.textContent) : null;
        const status = labelEl ? QSC.course.tidy(labelEl.textContent) : null;
        return { name: name || null, status };
    },

    readFields(doc) {
        const KEYMAP = {
            课程类别: 'category',
            课程时长: 'duration',
            课程学分: 'credit',
            开课时间: 'startDate',
            结课时间: 'endDate',
            课程性质: 'nature',
        };
        const out = {};
        doc.querySelectorAll('.course-detail').forEach((box) => {
            const label = QSC.course.tidy(box.querySelector('span')?.textContent || '');
            const value = QSC.course.tidy(box.querySelector('p')?.textContent || '');
            if (!label && !value) return;
            out[KEYMAP[label] || label] = value;
        });
        return out;
    },

    read(doc, loc) {
        doc = doc || document;
        loc = loc || location;
        if (!QSC.env.isCourseStudyPage()) {
            return { ok: false, reason: 'not-course-study-page', path: loc.pathname };
        }

        const ids = QSC.course.readIds(doc, loc);
        if (!ids.courseId) {
            return { ok: false, reason: 'missing-courseId', ids };
        }

        const identity = QSC.course.readIdentity(doc);
        const fields = QSC.course.readFields(doc);

        return {
            ok: true,
            school: QSC.env.school(),
            ids,
            idList: [
                { key: 'courseId', label: '课程 ID', value: ids.courseId },
                { key: 'teachplanCourseId', label: '教学计划课程 ID', value: ids.teachplanCourseId },
                { key: 'teachPlanId', label: '教学计划 ID', value: ids.teachPlanId },
                { key: 'periodId', label: '学期批次 ID', value: ids.periodId },
                { key: 'classId', label: '班级 ID', value: ids.classId },
            ].filter((x) => x.value),
            info: {
                name: identity.name,
                status: identity.status,
                category: fields.category || null,
                duration: fields.duration || null,
                credit: fields.credit || null,
                startDate: fields.startDate || null,
                endDate: fields.endDate || null,
            },
        };
    },
};

/* ===== src/core/score.js ===== */
var QSC = (window.QSC = window.QSC || {});

QSC.score = {
    num(text) {
        const m = String(text == null ? '' : text).match(/-?\d+(?:\.\d+)?/);
        return m ? parseFloat(m[0]) : null;
    },

    tidy(text) {
        return String(text == null ? '' : text)
            .replace(/[\s\u00a0]+/g, ' ')
            .trim();
    },

    splitLabel(text) {
        const s = QSC.score.tidy(text);
        const m = s.match(/^(.+?)\s*[(（]\s*(?:共\s*)?(\d+(?:\.\d+)?)\s*分?\s*[)）]\s*$/);
        if (!m) return { name: s, full: null };
        return { name: QSC.score.tidy(m[1]), full: parseFloat(m[2]) };
    },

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
            const dedupeKey = id || `${current.name}::${name}`;
            if (seen.has(dedupeKey)) return;
            seen.add(dedupeKey);

            current.items.push({
                id,
                key: id ? id.replace(/SummaryTbl$/, '') : null,
                name,
                full,
                score,
                ratio: full && score != null ? Math.round((score / full) * 1000) / 10 : null,
            });
        });

        const items = groups.reduce((acc, g) => acc.concat(g.items), []);

        if (!groups.length && !totalText) {
            const limited = /暂不开放|未激活|未激活状态/.test(doc.body ? doc.body.textContent : '');
            return {
                ok: false,
                reason: limited ? 'score-locked' : 'empty-score',
                message: limited ? '账号未激活，网上学习记录不开放' : '成绩片段为空',
            };
        }

        return {
            ok: true,
            total: QSC.score.num(totalText),
            usual,
            final: finalScore,
            groups,
            items,
        };
    },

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

/* ===== src/core/list.js ===== */
var QSC = (window.QSC = window.QSC || {});

QSC.list = {

    CACHE_MS: 60 * 1000,
    BAR_KEY: 'qsc-chalk-term-bar',
    BAR_TTL: 30 * 24 * 3600 * 1000,
    _cache: null,
    _at: 0,

    num(value) {
        if (value == null) return null;
        if (typeof value === 'number') return isNaN(value) ? null : value;
        const m = String(value).match(/-?\d+(?:\.\d+)?/);
        return m ? parseFloat(m[0]) : null;
    },

    round1(value) {
        return value == null || isNaN(value) ? null : Math.round(value * 10) / 10;
    },

    endpoint() {
        return `https://${QSC.env.DEGREE_HOST}/${QSC.env.school()}/Student/Course/CourseData`;
    },

    readTermBar(doc) {
        const el = (doc || document).querySelector('.current-semester-bar');
        const text = el ? QSC.course.tidy(el.textContent) : '';
        const m = text.match(/当前学期[:：]\s*(\d{4})\s*年第\s*(\d)\s*学期/);
        if (m) {
            const bar = { name: `${m[1]}年第${m[2]}学期`, year: parseInt(m[1], 10), seq: parseInt(m[2], 10) };
            try {
                localStorage.setItem(QSC.list.BAR_KEY, JSON.stringify(Object.assign({ at: Date.now() }, bar)));
            } catch (e) {
            }
            return bar;
        }
        try {
            const saved = JSON.parse(localStorage.getItem(QSC.list.BAR_KEY) || 'null');
            if (saved && saved.year && saved.seq && Date.now() - saved.at < QSC.list.BAR_TTL) {
                return { name: saved.name, year: saved.year, seq: saved.seq };
            }
        } catch (e) {
        }
        return null;
    },

    termLabel(term, ctx) {
        if (!term) return '';
        const bar = ctx && ctx.bar;
        const currentTerm = ctx && ctx.currentTerm;
        if (!bar || !currentTerm) return `第${term}学期`;
        const anchor = bar.year * 2 + (bar.seq - 1);
        const abs = anchor + (term - currentTerm);
        const year = Math.floor(abs / 2);
        const seq = (((abs % 2) + 2) % 2) + 1;
        return `${year}年第${seq}学期`;
    },

    norm(c) {
        const n = QSC.list.num;
        const usual = n(c.usualScore);
        const other = n(c.otherScore);
        const wU = n(c.usualScoreWeight) || 0;
        const wO = n(c.otherScoreWeight) || 0;
        const noUsual = !!c.withoutUsualScore;
        const notStarted = (c.learnStatusName || '') === '未修';
        const recoverable =
            noUsual || notStarted ? 0 : QSC.list.round1((wU * (100 - (usual || 0)) + wO * (100 - (other || 0))) / 100);
        return {
            courseId: c.courseId == null ? null : String(c.courseId),
            name: c.courseName || '未命名课程',
            tpc: c.teachingPlanCourseId == null ? null : String(c.teachingPlanCourseId),
            teachPlanId: c.teachPlanId || null,
            periodId: c.periodId || null,
            term: c.term || 0,
            termLabel: '',
            status: c.learnStatusName || '',
            isCurrent: !!c.isCurrent,
            noUsual,
            credit: n(c.courseClassCredit),
            usual,
            recoverable,
        };
    },

    build(courses, ctx) {
        ctx = ctx || {};
        const rows = (courses || []).map(QSC.list.norm);
        const cur = rows.find((r) => r.isCurrent) || null;
        const currentTerm = ctx.currentTerm != null ? ctx.currentTerm : cur ? cur.term : null;
        const base = { bar: ctx.bar || null, currentTerm };
        rows.forEach((r) => {
            r.termLabel = QSC.list.termLabel(r.term, base);
        });

        const byTerm = {};
        rows.forEach((r) => {
            (byTerm[r.term] = byTerm[r.term] || []).push(r);
        });

        const groups = Object.keys(byTerm)
            .map(Number)
            .sort((a, b) => b - a)
            .map((term) => {
                const list = byTerm[term];
                const scored = list.filter((r) => r.status === '已通过' && !r.noUsual && r.usual != null);
                return {
                    term,
                    label: QSC.list.termLabel(term, base),
                    courses: list,
                    count: list.length,
                    current: term === currentTerm,
                    studying: list.filter((r) => r.status === '在修').length,
                    avg: scored.length ? QSC.list.round1(scored.reduce((a, r) => a + r.usual, 0) / scored.length) : null,
                };
            });

        const withUsual = rows.filter((r) => !r.noUsual && r.usual != null && r.status !== '未修');
        const summary = {
            total: rows.length,
            pending: rows.filter((r) => r.status === '未修').length,
            noUsual: rows.filter((r) => r.noUsual).length,
            usualFull: withUsual.filter((r) => r.usual >= 100).length,
            underfull: withUsual.filter((r) => r.usual < 100 && r.status !== '未修').length,
            avg: withUsual.length ? QSC.list.round1(withUsual.reduce((a, r) => a + r.usual, 0) / withUsual.length) : null,
            credit: QSC.list.round1(rows.reduce((a, r) => a + (r.credit || 0), 0)),
        };

        const RANK = { 在修: 3, 未修: 2, 已通过: 1 };
        const pool = rows.filter((r) => !r.noUsual && r.usual != null && r.usual < 100);
        pool.sort(
            (a, b) =>
                (b.recoverable || 0) - (a.recoverable || 0) ||
                (RANK[b.status] || 0) - (RANK[a.status] || 0) ||
                b.term - a.term ||
                a.usual - b.usual ||
                String(a.name).localeCompare(String(b.name))
        );

        return {
            ok: true,
            rows,
            groups,
            current: groups.find((g) => g.current) || null,
            candidates: pool,
            summary,
            currentTerm,
            bar: base.bar,
            fetchedAt: null,
        };
    },

    BUDGET_KEY: 'qsc-chalk-req',
    BUDGET_MAX: 5,
    BUDGET_WINDOW: 10 * 60 * 1000,

    reqLog() {
        try {
            const arr = JSON.parse(localStorage.getItem(QSC.list.BUDGET_KEY) || '[]');
            return Array.isArray(arr) ? arr.filter((t) => typeof t === 'number') : [];
        } catch (e) {
            return [];
        }
    },

    budgetLeft() {
        const now = Date.now();
        const recent = QSC.list.reqLog().filter((t) => now - t < QSC.list.BUDGET_WINDOW);
        return Math.max(0, QSC.list.BUDGET_MAX - recent.length);
    },

    spend() {
        const now = Date.now();
        const recent = QSC.list.reqLog().filter((t) => now - t < QSC.list.BUDGET_WINDOW);
        if (recent.length >= QSC.list.BUDGET_MAX) return false;
        recent.push(now);
        try {
            localStorage.setItem(QSC.list.BUDGET_KEY, JSON.stringify(recent));
        } catch (e) {
        }
        return true;
    },

    ITEMS_KEY: 'qsc-chalk-items',
    ITEMS_TTL: 6 * 3600 * 1000,

    itemsCache() {
        try {
            const o = JSON.parse(localStorage.getItem(QSC.list.ITEMS_KEY) || '{}');
            return o && typeof o === 'object' ? o : {};
        } catch (e) {
            return {};
        }
    },

    itemsOf(course) {
        if (!course || !course.courseId) return null;
        const hit = QSC.list.itemsCache()[course.courseId];
        if (!hit || !Array.isArray(hit.items) || !hit.items.length) return null;
        if (Date.now() - (hit.at || 0) > QSC.list.ITEMS_TTL) return null;
        return hit.items;
    },

    saveItems(course, items) {
        const all = QSC.list.itemsCache();
        all[course.courseId] = { at: Date.now(), items };
        try {
            const keys = Object.keys(all);
            if (keys.length > 30) {
                keys.sort((a, b) => (all[a].at || 0) - (all[b].at || 0))
                    .slice(0, keys.length - 30)
                    .forEach((k) => delete all[k]);
            }
            localStorage.setItem(QSC.list.ITEMS_KEY, JSON.stringify(all));
        } catch (e) {
        }
    },

    async detail(course) {
        const cached = QSC.list.itemsOf(course);
        if (cached) return { ok: true, items: cached, cached: true };
        if (!course || !course.tpc) return { ok: false, reason: 'no-tpc' };
        if (!QSC.list.spend()) return { ok: false, reason: 'budget' };
        const res = await QSC.score.load({
            ids: { courseId: course.courseId, teachplanCourseId: course.tpc },
            school: QSC.env.school(),
        });
        if (!res || !res.ok) return { ok: false, reason: (res && res.reason) || 'failed' };
        const items = (res.items || [])
            .filter((it) => it.full > 0)
            .map((it) => ({ name: it.name, score: it.score == null ? 0 : it.score, full: it.full }));
        if (!items.length) return { ok: false, reason: 'no-items' };
        QSC.list.saveItems(course, items);
        return { ok: true, items };
    },

    async load(ctx, force) {
        const now = Date.now();
        if (!force && QSC.list._cache && now - QSC.list._at < QSC.list.CACHE_MS) return QSC.list._cache;

        if (!QSC.list.spend()) {
            return {
                ok: false,
                reason: 'budget',
                message: '10 分钟内已经抓过 5 次了，先歇一会儿（平台有风控）',
                fetchedAt: new Date(),
            };
        }

        const url = QSC.list.endpoint();
        let payload = null;
        try {
            const res = await fetch(url, {
                method: 'POST',
                credentials: 'include',
                headers: {
                    accept: 'application/json, text/javascript, */*; q=0.01',
                    'x-requested-with': 'XMLHttpRequest',
                },
                cache: 'no-store',
            });
            if (!res.ok) {
                const err = new Error(`HTTP ${res.status}`);
                err.status = res.status;
                throw err;
            }
            payload = await res.json();
        } catch (e) {
            return {
                ok: false,
                reason: e.status === 401 || e.status === 403 ? 'unauthorized' : 'request-failed',
                message: e.message,
                url,
                fetchedAt: new Date(),
            };
        }

        if (!payload || payload.hr !== 0 || !Array.isArray(payload.data)) {
            return {
                ok: false,
                reason: 'bad-response',
                message: (payload && (payload.msg || payload.message)) || '接口没有返回课程列表',
                url,
                fetchedAt: new Date(),
            };
        }
        if (!payload.data.length) {
            return { ok: false, reason: 'empty', message: '本教学计划下没有课程', url, fetchedAt: new Date() };
        }

        const built = QSC.list.build(payload.data, ctx || {});
        built.fetchedAt = new Date();
        built.url = url;
        QSC.list._cache = built;
        QSC.list._at = now;
        return built;
    },
};

/* ===== src/core/planner.js ===== */
var QSC = (window.QSC = window.QSC || {});

QSC.planner = {

    POLICY: {
        LOGIN_BRIDGE_THRESHOLD_MIN: 15,
        LOGIN_BRIDGE_JITTER_MIN: 2,
        LOGIN_BRIDGE_MAX: null,

        RATE: {
            login: 1,
            study: 0.1,
            ebook: 2 / 5,
        },
    },

    ORDER: [
        { key: 'study', kind: 'courseware', label: '课件学习', action: '播放课件' },
        { key: 'ebook', kind: 'ebook', label: '网络资料学习', action: '打开网络资料' },
        { key: 'quiz', kind: 'quiz', label: '课程作业', action: '提交作业' },
    ],

    DEFERRED: ['sign', 'material', 'forum', 'schedule'],

    metric(score, key) {
        const items = (score && score.ok && score.items) || [];
        const hit = items.find((it) => it.key === key);
        if (!hit) {
            return { key, present: false, trackable: false, name: key, full: null, score: null, gap: 0, done: true };
        }
        const trackable = typeof hit.full === 'number' && hit.full > 0;
        const have = typeof hit.score === 'number' ? hit.score : 0;
        const gap = trackable ? Math.max(0, Math.round((hit.full - have) * 10) / 10) : 0;
        return {
            key,
            present: true,
            trackable,
            name: hit.name,
            full: hit.full,
            score: hit.score,
            gap,
            done: trackable ? gap <= 0 : true,
        };
    },

    build(course, score) {
        if (!course || !course.ok) {
            return { ok: false, reason: 'no-course', steps: [] };
        }
        if (!score || !score.ok) {
            return { ok: false, reason: 'no-score', steps: [] };
        }

        const metrics = {};
        ['login', 'study', 'ebook', 'quiz'].forEach((k) => (metrics[k] = QSC.planner.metric(score, k)));

        const steps = [];
        QSC.planner.ORDER.forEach((def) => {
            const m = metrics[def.key];
            if (!m || !m.trackable || m.done) return;
            steps.push({
                key: def.key,
                kind: def.kind,
                label: def.label,
                action: def.action,
                metric: def.key,
                gap: m.gap,
                have: m.score,
                full: m.full,
                reason: `${m.score}/${m.full}，还差 ${m.gap} 分`,
            });
        });

        const login = metrics.login;
        const hasCourseware = steps.some((s) => s.kind === 'courseware');
        const threshold = QSC.planner.POLICY.LOGIN_BRIDGE_THRESHOLD_MIN;
        const jitter = QSC.planner.POLICY.LOGIN_BRIDGE_JITTER_MIN;

        const loginBridge = {
            enabled: !!(login && login.trackable && login.gap > 0 && hasCourseware),
            checkpoint: 'before-video-switch',
            thresholdMinutes: threshold,
            jitterMinutes: jitter,
            thresholdRange: [threshold, threshold + jitter],
            resetOnTrigger: true,
            missing: login && login.trackable ? login.gap : 0,
            maxTriggers: 0,
            usedTriggers: 0,
            note: '',
        };

        if (loginBridge.enabled) {
            const cap =
                QSC.planner.POLICY.LOGIN_BRIDGE_MAX == null
                    ? loginBridge.missing
                    : Math.min(loginBridge.missing, QSC.planner.POLICY.LOGIN_BRIDGE_MAX);
            loginBridge.maxTriggers = cap;
            const range = jitter > 0 ? `${threshold}~${threshold + jitter}` : `${threshold}`;
            loginBridge.note =
                `每次切到下一个视频前检查一次：累计观看满 ${range} 分钟就打卡，打卡后计时清零；` +
                `登录分还差 ${cap} 次，补满即止`;
        } else if (login && login.trackable && login.gap <= 0) {
            loginBridge.note = '登录得分已满分，课件学习期间不打卡';
        } else if (!hasCourseware) {
            loginBridge.note = '本轮不跑课件学习，没有检查点';
        }

        const deferred = QSC.planner.DEFERRED.map((k) => metrics[k] || QSC.planner.metric(score, k)).filter(
            (m) => m && m.trackable && !m.done
        );

        return {
            ok: true,
            status: steps.length ? 'pending' : 'done',
            courseKey: `${course.ids.courseId}:${course.ids.teachplanCourseId}`,
            courseName: course.info ? course.info.name : null,
            createdAt: new Date().toISOString(),
            metrics,
            steps,
            loginBridge,
            deferred: deferred.map((m) => ({
                key: m.key,
                name: m.name,
                gap: m.gap,
                reason: `${m.name} ${m.score}/${m.full}，本轮不处理`,
            })),
        };
    },

    describe(plan) {
        if (!plan || !plan.ok) return ['计划不可用：' + (plan ? plan.reason : 'unknown')];
        if (!plan.steps.length) return ['所有纳入计划的计分项都已满分，本轮无任务'];

        const lines = [];
        let i = 0;
        plan.steps.forEach((s) => {
            i += 1;
            lines.push(`${i}. ${s.label} 未满分（${s.have}/${s.full}）→ ${s.action}`);
            if (s.kind === 'courseware' && plan.loginBridge.enabled) {
                lines.push(`   └ ${plan.loginBridge.note}`);
            }
        });
        if (plan.deferred.length) {
            lines.push(`（不处理：${plan.deferred.map((d) => d.name).join('、')}）`);
        }
        return lines;
    },
};

/* ===== src/core/store.js ===== */
var QSC = (window.QSC = window.QSC || {});

QSC.store = {
    KEY: 'qsc-chalk-driver',
    VERSION: 5,

    migrate(obj) {
        if (!obj || typeof obj !== 'object') return null;
        if (obj.v === 1) {
            obj.v = 2;
            if (!obj.phase) obj.phase = 'study';
            if (!obj.ebook) obj.ebook = null;
        }
        if (obj.v === 2) {
            obj.v = 3;
            if (!obj.quiz) obj.quiz = QSC.store.emptyQuiz();
        }
        if (obj.v === 3) {
            obj.v = 4;
            if (!obj.seen || typeof obj.seen !== 'object') obj.seen = {};
            obj.pass = obj.pass | 0 || 1;
            obj.skips = obj.skips | 0;
        }
        if (obj.v === 4) {
            obj.v = 5;
            if (!obj.novid || typeof obj.novid !== 'object') obj.novid = {};
            if (!obj.durs || typeof obj.durs !== 'object') obj.durs = {};
            if ((obj.pass | 0) !== 2 && (obj.round | 0) > 1) obj.round = 1;
        }
        return obj;
    },

    emptyQuiz() {
        return {
            total: 0,
            done: 0,
            current: null,
            attempts: {},
            waitUntil: 0,
            waitKind: '', // 'start' | 'switch'
            waitedAt: 0,
            lastSubmit: null,
            submitted: [],
            failReason: '',
        };
    },

    read() {
        try {
            const raw = localStorage.getItem(QSC.store.KEY);
            if (!raw) return null;
            const obj = QSC.store.migrate(JSON.parse(raw));
            if (!obj || obj.v !== QSC.store.VERSION) return null;
            return obj;
        } catch (e) {
            return null;
        }
    },

    write(state) {
        try {
            state.v = QSC.store.VERSION;
            localStorage.setItem(QSC.store.KEY, JSON.stringify(state));
        } catch (e) {
        }
        return state;
    },

    patch(patch) {
        const s = QSC.store.read() || { v: QSC.store.VERSION };
        Object.assign(s, patch);
        return QSC.store.write(s);
    },

    clear() {
        try {
            localStorage.removeItem(QSC.store.KEY);
        } catch (e) {
        }
    },

    running(courseId) {
        const s = QSC.store.read();
        if (!s || !s.active) return null;
        if (courseId != null && String(s.ids && s.ids.courseId) !== String(courseId)) return null;
        return s;
    },
};

/* ===== src/core/courseware.js ===== */
var QSC = (window.QSC = window.QSC || {});

QSC.courseware = {

    TTL: 12 * 3600 * 1000,

    tree() {
        const raw = window.coursewareMedias;
        return Array.isArray(raw) && raw.length ? raw : null;
    },

    secOf(node) {
        if (!node) return 0;
        const cands = [node.duration, node.timeLength, node.time, node.length, node.videoTime, node.sec];
        for (let i = 0; i < cands.length; i++) {
            const s = QSC.courseware.secVal(cands[i]);
            if (s > 0) return s;
        }
        return 0;
    },

    secVal(v) {
        if (typeof v === 'number' && isFinite(v) && v > 0) {
            return v > 10000 ? Math.round(v / 1000) : Math.round(v);
        }
        if (typeof v === 'string') {
            const t = v.trim();
            const hms = t.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
            if (hms) {
                if (hms[3]) return +hms[1] * 3600 + +hms[2] * 60 + +hms[3];
                return +hms[1] * 60 + +hms[2];
            }
            const num = parseFloat(t);
            if (isFinite(num) && num > 0) return Math.round(num);
        }
        return 0;
    },

    progOf(node) {
        if (!node) return -1;
        const C = QSC.courseware;

        const pctFields = [
            'progress',
            'percent',
            'studyPercent',
            'learnPercent',
            'progressPercent',
            'finishPercent',
            'progressRate',
            'studyRate',
            'finishRate',
        ];
        const timeFields = [
            'studyTime',
            'studySecond',
            'studyDuration',
            'learnTime',
            'learnSecond',
            'playTime',
            'playSecond',
            'watchedTime',
            'lastTime',
            'currentTime',
        ];

        const pctIn = (o) => {
            if (!o || typeof o !== 'object') return -1;
            for (let i = 0; i < pctFields.length; i++) {
                const p = C.pctVal(o[pctFields[i]]);
                if (p >= 0) return p;
            }
            return -1;
        };
        const sec = C.secOf(node);

        const direct = pctIn(node);
        if (direct >= 0) return direct;

        const subs = ['studyRecord', 'record', 'studyInfo', 'stat', 'progressInfo', 'watch'];
        for (let i = 0; i < subs.length; i++) {
            const p = pctIn(node[subs[i]]);
            if (p >= 0) return p;
        }

        if (sec > 0) {
            let hit = -1;
            for (let i = 0; i < timeFields.length && hit <= 0; i++) {
                hit = C.secVal(node[timeFields[i]]);
                if (hit <= 0) {
                    for (let k = 0; k < subs.length && hit <= 0; k++) {
                        const sub = node[subs[k]];
                        if (sub && typeof sub === 'object') hit = C.secVal(sub[timeFields[i]]);
                    }
                }
            }
            if (hit > 0) return Math.max(0, Math.min(1, hit / sec));
        }

        const flags = [node.finished, node.isFinished, node.completed, node.isCompleted, node.studied];
        for (let i = 0; i < flags.length; i++) {
            if (flags[i] === true) return 1;
        }
        return -1;
    },

    pctVal(v) {
        if (typeof v === 'number' && isFinite(v) && v >= 0) {
            if (v > 100) return -1;
            return v > 1.0001 ? Math.min(1, v / 100) : v;
        }
        if (typeof v === 'string') {
            const t = v.trim();
            const pct = t.match(/^(\d+(?:\.\d+)?)\s*%$/);
            if (pct) return Math.min(1, parseFloat(pct[1]) / 100);
            const f = parseFloat(t);
            if (isFinite(f) && f >= 0 && f <= 100) return f > 1.0001 ? Math.min(1, f / 100) : f;
        }
        return -1;
    },

    flatten(tree) {
        const out = [];
        const walk = (nodes, chapter) => {
            (nodes || []).forEach((n) => {
                const chap = n.type === 'chapter' ? n.name || chapter : chapter;
                if (n.nodes && n.nodes.length) {
                    walk(n.nodes, chap);
                } else if (n.id) {
                    out.push({
                        id: String(n.id),
                        name: n.name || String(n.id),
                        type: n.type || '',
                        chapter: chap || '',
                        sec: QSC.courseware.secOf(n),
                        prog: QSC.courseware.progOf(n),
                    });
                }
            });
        };
        walk(tree, '');
        return out;
    },

    fromDom() {
        const out = [];
        const seen = new Set();
        document.querySelectorAll('[onclick*="clickNode"]').forEach((el) => {
            const m = (el.getAttribute('onclick') || '').match(/clickNode\(\s*['"]([^'"]+)['"]\s*\)/);
            if (!m || seen.has(m[1])) return;
            seen.add(m[1]);
            const txt = (el.innerText || '').trim().replace(/\s+/g, ' ');
            const tm = txt.match(/(\d{1,2}:\d{2}(?::\d{2})?)\s*$/);
            out.push({
                id: m[1],
                name: txt || m[1],
                type: '',
                chapter: '',
                sec: tm ? QSC.courseware.secVal(tm[1]) : 0,
                prog: QSC.courseware.rowProg(el, txt),
            });
        });
        return out;
    },

    rowProg(el, txt) {
        const C = QSC.courseware;
        const text = txt != null ? txt : (el.innerText || '').replace(/\s+/g, ' ');
        const m = text.match(/(\d{1,3})\s*%/);
        if (m) return Math.min(1, parseInt(m[1], 10) / 100);
        const bar = el.querySelector('[style*="width"], [class*="progress"] > *, [class*="progress-bar"]');
        if (bar) {
            const w = (bar.getAttribute('style') || '').match(/width\s*:\s*([\d.]+)%/);
            if (w) return Math.min(1, parseFloat(w[1]) / 100);
        }
        const mark = el.className + ' ' + text;
        if (/已完成|已学完|已看完|已播放|\bfinished\b|\bcompleted\b|\bis-done\b/i.test(mark)) return 1;
        return -1;
    },

    load() {
        const tree = QSC.courseware.tree();
        if (tree) {
            const nodes = QSC.courseware.flatten(tree);
            if (nodes.length) return { ok: true, source: 'coursewareMedias', nodes };
        }
        const dom = QSC.courseware.fromDom();
        if (dom.length) return { ok: true, source: 'dom', nodes: dom };
        return { ok: false, reason: 'empty', nodes: [] };
    },

    fresh(state) {
        if (!state || !Array.isArray(state.nodes) || !state.nodes.length) return false;
        return Date.now() - (state.nodesAt || 0) < QSC.courseware.TTL;
    },

    index(nodes, id) {
        if (!Array.isArray(nodes) || id == null) return -1;
        for (let i = 0; i < nodes.length; i++) {
            if (String(nodes[i].id) === String(id)) return i;
        }
        return -1;
    },

    count(nodes) {
        const out = { total: 0, video: 0, other: 0 };
        (nodes || []).forEach((n) => {
            out.total += 1;
            if (n.type === 'video') out.video += 1;
            else out.other += 1;
        });
        return out;
    },

    plays(node) {
        if (!node) return false;
        const t = String(node.type || '').toLowerCase();
        if (!t) return true;
        return t === 'video';
    },

    playables(nodes) {
        return (nodes || []).filter((n) => QSC.courseware.plays(n));
    },
};

/* ===== src/core/ebook.js ===== */
var QSC = (window.QSC = window.QSC || {});

QSC.ebook = {

    POLICY: {
        TICK_MINUTES: 5,
        POINTS_PER_TICK: 2,
        TICKS_PER_SEG: 2,
        SEG_JITTER_MINUTES: 0.6,
        CLOSE_CONFIRM_MS: 1000,
        MAX_NO_GAIN: 3,
        MAX_EXTRA_SEGS: 3,
        KEEPALIVE_MS: 130000,
    },

    CONTENT_TYPE: 12,
    DETAIL_PATH: '/Student/Course/EbookDetail',
    LIST_PATH: '/Student/Course/CourseEbooks',

    host() {
        return `https://${QSC.env.DEGREE_HOST}/${QSC.env.school()}`;
    },

    targetMs(gap) {
        const P = QSC.ebook.POLICY;
        const perTick = P.POINTS_PER_TICK;
        const ticksLeft = Math.max(1, Math.ceil((Number(gap) || perTick * P.TICKS_PER_SEG) / perTick));
        const ticks = Math.min(P.TICKS_PER_SEG, ticksLeft);
        const jitter = 0.1 + Math.random() * Math.max(0, P.SEG_JITTER_MINUTES - 0.1);
        return Math.round((ticks * P.TICK_MINUTES + jitter) * 60000);
    },

    needSegments(gap) {
        const P = QSC.ebook.POLICY;
        const perSeg = P.POINTS_PER_TICK * P.TICKS_PER_SEG;
        return Math.max(0, Math.ceil((Number(gap) || 0) / perSeg));
    },

    async list(course) {
        const cid = (course && course.ids ? course.ids.courseId : null) || (course || {}).courseId;
        if (!cid) return { ok: false, reason: 'missing-courseId' };
        const ts = Date.now();
        const url =
            QSC.ebook.host() +
            QSC.ebook.LIST_PATH +
            `?order=asc&offset=0&limit=10&courseId=${encodeURIComponent(cid)}&_=${ts}&_t=${ts}`;
        try {
            const res = await fetch(url, {
                credentials: 'include',
                headers: {
                    accept: 'application/json, text/javascript, */*; q=0.01',
                    'x-requested-with': 'XMLHttpRequest',
                },
                cache: 'no-store',
            });
            const json = await res.json();
            if (!json || json.hr !== 0 || !json.data || !json.data.data) {
                return { ok: false, reason: 'bad-response', message: json && json.message, url };
            }
            return { ok: true, rows: json.data.data.rows || [], total: json.data.data.total, url };
        } catch (e) {
            return { ok: false, reason: 'request-failed', message: e.message, url };
        }
    },

    pick(rows) {
        for (const row of rows || []) {
            if (!row) continue;
            return {
                materialId: row.materialId,
                resId: row.resId,
                title: row.fileName || row.text || row.name || '未命名资料',
                author: row.author || '',
                publisher: row.publisher || '',
                source: (row.extraSources && row.extraSources[0] && row.extraSources[0].sourceName) || '',
                hasUrl: !!(row.extraSources && row.extraSources.some((s) => s && s.url)),
            };
        }
        return null;
    },

    async detail(resId) {
        if (!resId) return { ok: false, reason: 'missing-resId' };
        const url = `${QSC.ebook.host()}${QSC.ebook.DETAIL_PATH}?id=${encodeURIComponent(resId)}`;
        try {
            const res = await fetch(url, {
                credentials: 'include',
                headers: { accept: 'application/json, text/javascript, */*; q=0.01', 'x-requested-with': 'XMLHttpRequest' },
                cache: 'no-store',
            });
            const json = await res.json();
            if (!json || json.hr !== 0 || !json.data) {
                return { ok: false, reason: 'bad-response', message: json && json.message, url };
            }
            const first = (json.data.extraSources || []).find((s) => s && s.url);
            return { ok: true, url: first ? first.url : null, source: first ? first.sourceName : null, raw: json.data };
        } catch (e) {
            return { ok: false, reason: 'request-failed', message: e.message, url };
        }
    },

    findTableRow() {
        const tr = document.querySelector('#courseEbooks tbody tr[data-uniqueid]');
        if (!tr) return null;
        const nameEl = tr.querySelector('.clickable-material-name');
        return {
            materialId: tr.getAttribute('data-uniqueid'),
            title: nameEl ? (nameEl.textContent || '').trim() : '',
            el: nameEl,
        };
    },

    async ensureTable(timeoutMs) {
        if (QSC.ebook.findTableRow()) return { ok: true, row: QSC.ebook.findTableRow() };

        const tab = Array.from(document.querySelectorAll('.ebook-item')).find((el) => /网络资料/.test(el.textContent || ''));
        if (tab) tab.click();

        const t0 = Date.now();
        while (Date.now() - t0 < (timeoutMs || 8000)) {
            await new Promise((r) => setTimeout(r, 250));
            const row = QSC.ebook.findTableRow();
            if (row) return { ok: true, row };
        }
        return { ok: false, reason: 'table-not-ready' };
    },

    begin(materialId) {
        const E = QSC.ebook;
        E._args = { contentId: materialId, contentType: E.CONTENT_TYPE };
        E._expectBegin = true;
        try {
            if (typeof window.uploadStudyRecordBegin === 'function') {
                window.uploadStudyRecordBegin(materialId, QSC.ebook.CONTENT_TYPE);
                return { ok: true, via: 'uploadStudyRecordBegin' };
            }
        } catch (e) {
            E._expectBegin = false;
            return { ok: false, reason: 'threw', message: e.message };
        }
        E._expectBegin = false;
        return { ok: false, reason: 'no-native-fn' };
    },

    alive() {
        try {
            if (typeof window.uploaded === 'function') return !!window.uploaded();
        } catch (e) {
        }
        return null;
    },

    end() {
        try {
            if (window.StudyRecordService && typeof window.StudyRecordService.studyEnd === 'function') {
                window.StudyRecordService.studyEnd(true);
                return { ok: true };
            }
        } catch (e) {
            return { ok: false, message: e.message };
        }
        return { ok: false, reason: 'no-study-end' };
    },

    track() {
        const E = QSC.ebook;
        if (E._net) return E._net;
        const log = (E._net = { t0: Date.now(), begin: 0, cont: 0, end: 0, lastAt: 0, restarts: 0, at: [] });
        try {
            const XO = XMLHttpRequest.prototype.open;
            const XS = XMLHttpRequest.prototype.send;
            if (!XMLHttpRequest.prototype.__qscTracked) {
                XMLHttpRequest.prototype.__qscTracked = true;
                XMLHttpRequest.prototype.open = function (m, u) {
                    try {
                        this.__qscUrl = String(u || '');
                    } catch (e) {
                    }
                    return XO.apply(this, arguments);
                };
                XMLHttpRequest.prototype.send = function () {
                    const E2 = QSC.ebook;
                    const log2 = E2._net;
                    const u = this.__qscUrl || '';
                    if (log2 && /UploadStudyRecord/i.test(u)) {
                        const kind = /Continue/i.test(u) ? 'cont' : /End/i.test(u) ? 'end' : 'begin';
                        log2[kind] += 1;
                        log2.lastAt = Date.now();
                        if (kind === 'begin') {
                            if (!E2._expectBegin) log2.restarts += 1;
                            E2._expectBegin = false;
                        }
                        if (log2.at.length < 60) log2.at.push(kind + '@' + Math.round((Date.now() - log2.t0) / 1000));
                    }
                    return XS.apply(this, arguments);
                };
            }
        } catch (e) {
        }
        return log;
    },

    sinceLast() {
        const net = QSC.ebook._net;
        if (!net || !net.lastAt) return Infinity;
        return Date.now() - net.lastAt;
    },

    poke(st) {
        const E = QSC.ebook;
        const S = window.StudyRecordService;
        if (!S || typeof S.resume !== 'function' || !E._args) return false;
        const now = Date.now();
        const last = Math.min(QSC.ebook.sinceLast(), now - (E._lastPokeAt || 0));
        if (last < E.POLICY.KEEPALIVE_MS) return false;
        const ids = (st && st.ids) || {};
        try {
            E._lastPokeAt = now;
            S.resume(
                ids.classId || ids.teachPlanId,
                ids.courseId,
                E._args.contentId,
                E._args.contentType,
                ids.periodId
            );
            E._pokes = (E._pokes | 0) + 1;
            return true;
        } catch (e) {
            return false;
        }
    },

    netStats() {
        const net = QSC.ebook._net;
        const pokes = QSC.ebook._pokes | 0;
        if (!net) return pokes ? { pokes: pokes } : null;
        return {
            begin: net.begin,
            cont: net.cont,
            end: net.end,
            restarts: net.restarts,
            pokes: pokes,
            spanSec: Math.round((Date.now() - net.t0) / 1000),
            at: net.at.slice(-12),
        };
    },

    async open(entry) {
        const materialId = entry.materialId;

        try {
            const row = QSC.ebook.findTableRow();
            const canNative =
                row &&
                String(row.materialId) === String(materialId) &&
                typeof window.openNewPage === 'function' &&
                window.jQuery;
            if (canNative) {
                const win = window.openNewPage(null, '6', materialId, QSC.ebook.CONTENT_TYPE);
                const pages = window.openedNewPages;
                const opened = pages && pages.length ? pages[pages.length - 1] : null;
                if (opened) return { mode: 'native', win: opened, materialId };
            }
        } catch (e) {
        }

        let url = entry.url || null;
        if (!url) {
            const d = await QSC.ebook.detail(entry.resId);
            if (d.ok && d.url) url = d.url;
        }
        let win = null;
        if (url) {
            try {
                win = window.open(url, '_blank');
            } catch (e) {
                win = null;
            }
        }
        const rec = QSC.ebook.begin(materialId);
        if (win) return { mode: 'manual', win, materialId, url, record: rec };
        return { mode: 'windowless', win: null, materialId, url, record: rec };
    },

    closeWin(handle) {
        try {
            if (handle && handle.win && !handle.win.closed && typeof handle.win.close === 'function') {
                handle.win.close();
                return true;
            }
        } catch (e) {
        }
        return false;
    },

    closed(handle) {
        if (!handle || !handle.win) return true;
        try {
            return !!handle.win.closed;
        } catch (e) {
            return true;
        }
    },
};

/* ===== src/core/record.js ===== */
var QSC = (window.QSC = window.QSC || {});

QSC.record = {

    CONTENT_TYPE: 11,
    STALE_MS: 175000,
    POKE_MIN_MS: 25000,

    log: null,
    _installed: false,
    _lastPokeAt: 0,
    pokes: 0,
    attempts: 0,
    lastPoke: null,

    install() {
        const R = QSC.record;
        if (R._installed) return R.log;
        R._installed = true;

        const log = (R.log = { begin: 0, cont: 0, end: 0, other: 0, lastAt: 0, firstAt: 0 });
        const kindOf = (u) => (/Continue/i.test(u) ? 'cont' : /End/i.test(u) ? 'end' : /Begin/i.test(u) ? 'begin' : 'other');
        const note = (kind) => {
            const now = Date.now();
            log[kind] += 1;
            log.lastAt = now;
            if (!log.firstAt) log.firstAt = now;
        };

        try {
            const XO = XMLHttpRequest.prototype.open;
            const XS = XMLHttpRequest.prototype.send;
            XMLHttpRequest.prototype.open = function (m, u) {
                try {
                    this.__qscRecUrl = String(u || '');
                } catch (e) {
                }
                return XO.apply(this, arguments);
            };
            XMLHttpRequest.prototype.send = function () {
                try {
                    const u = this.__qscRecUrl || '';
                    if (/UploadStudyRecord/i.test(u)) note(kindOf(u));
                } catch (e) {
                }
                return XS.apply(this, arguments);
            };
        } catch (e) {
        }

        try {
            const of = window.fetch;
            if (typeof of === 'function' && !of.__qscRecorded) {
                const wf = function (input) {
                    try {
                        const s = String((input && input.url) || input || '');
                        if (/UploadStudyRecord/i.test(s)) note(kindOf(s));
                    } catch (e) {
                    }
                    return of.apply(this, arguments);
                };
                wf.__qscRecorded = true;
                window.fetch = wf;
            }
        } catch (e) {
        }

        return log;
    },

    age() {
        const log = QSC.record.log;
        if (!log || !log.lastAt) return -1;
        return Date.now() - log.lastAt;
    },

    status() {
        const R = QSC.record;
        const log = R.log;
        return {
            age: R.age(),
            begin: log ? log.begin : 0,
            cont: log ? log.cont : 0,
            end: log ? log.end : 0,
            pokes: R.pokes,
            attempts: R.attempts,
            lastPoke: R.lastPoke,
        };
    },

    guard(st, nodeId, why, force) {
        const R = QSC.record;
        if (!st || st.active === false) return null;
        const id = nodeId != null ? String(nodeId) : '';
        if (!id) return null;

        const now = Date.now();
        if (now - (R._lastPokeAt || 0) < R.POKE_MIN_MS) return null;
        const age = R.age();
        if (age >= 0 && age < R.STALE_MS && !force) return null;

        R._lastPokeAt = now;
        R.attempts += 1;

        let via = '';
        try {
            if (typeof window.uploadStudyRecordBegin === 'function') {
                window.uploadStudyRecordBegin(id);
                via = 'uploadStudyRecordBegin';
            } else if (window.StudyRecordService && typeof window.StudyRecordService.resume === 'function') {
                const ids = st.ids || {};
                window.StudyRecordService.resume(
                    ids.classId || ids.teachPlanId || '',
                    ids.courseId || '',
                    id,
                    R.CONTENT_TYPE,
                    ids.teachPlanId || '',
                    null,
                );
                via = 'resume';
            } else {
                via = 'none';
            }
        } catch (e) {
            via = 'err:' + (e && e.message ? e.message : e);
        }

        R.lastPoke = { at: now, why: why || '', via, age };
        if (via === 'uploadStudyRecordBegin' || via === 'resume') {
            R.pokes += 1;
            if (R.log) R.log.lastAt = now;
        }
        return R.lastPoke;
    },
};

/* ===== src/core/quiz.js ===== */
var QSC = (window.QSC = window.QSC || {});

QSC.quiz = {

    POLICY: {
        DELAY_MIN_MS: 10000,
        DELAY_MAX_MS: 15000,
        PER_Q_MIN_MS: 10000,
        PER_Q_MAX_MS: 15000,
        SUBMIT_CONFIRM_MS: 8000,
        VERIFY_TIMEOUT_MS: 20000,
        MAX_ATTEMPTS: 2,
    },

    STATUS: {
        NOT_STARTED: 0,
        IN_PROGRESS: 1,
        SUBMITTED: 2,
        AUTO_REVIEWED: 3,
        REVIEWED: 4,
    },

    LIST_PATH: '/Student/Course/AssignmentData',
    DETAIL_PATH: '/Student/DetailData',
    PAPER_PATH: '/Student/ExercisePaper',

    host() {
        return `https://${QSC.env.DEGREE_HOST}/${QSC.env.school()}`;
    },

    isDone(status) {
        return (status | 0) >= QSC.quiz.STATUS.SUBMITTED;
    },

    isPending(status) {
        const s = status | 0;
        return s === QSC.quiz.STATUS.NOT_STARTED || s === QSC.quiz.STATUS.IN_PROGRESS;
    },

    async list(course) {
        const ids = (course && course.ids) || {};
        const tpc = ids.teachplanCourseId;
        if (!tpc) return { ok: false, reason: 'missing-teachplanCourseId' };
        const ts = Date.now();
        const url =
            QSC.quiz.host() +
            QSC.quiz.LIST_PATH +
            `?offset=0&limit=50&teachplanCourseId=${encodeURIComponent(tpc)}&_=${ts}&_t=${ts}`;
        try {
            const res = await fetch(url, {
                credentials: 'include',
                headers: {
                    accept: 'application/json, text/javascript, */*; q=0.01',
                    'x-requested-with': 'XMLHttpRequest',
                },
                cache: 'no-store',
            });
            const json = await res.json();
            const box = (json && (json.rows ? json : json.data)) || {};
            if (!json || (json.hr != null && json.hr !== 0)) {
                return { ok: false, reason: 'bad-response', message: json && json.message, url };
            }
            const rows = box.rows || [];
            return { ok: true, rows, total: box.total != null ? box.total : rows.length, url };
        } catch (e) {
            return { ok: false, reason: 'request-failed', message: e.message, url };
        }
    },

    pick(rows) {
        const pend = (rows || []).filter((r) => r && QSC.quiz.isPending(r.status));
        if (!pend.length) return null;
        const hit = pend.find((r) => (r.status | 0) === QSC.quiz.STATUS.IN_PROGRESS) || pend[0];
        return {
            quizId: hit.exerciseId,
            title: hit.exerciseName || '未命名作业',
            status: hit.status | 0,
            totalScore: hit.totalScore,
            passScore: hit.passScore,
        };
    },

    async detail(quizId) {
        if (!quizId) return { ok: false, reason: 'missing-quizId' };
        const ts = Date.now();
        const url = `${QSC.quiz.host()}${QSC.quiz.DETAIL_PATH}?quizId=${encodeURIComponent(quizId)}&_=${ts}`;
        try {
            const res = await fetch(url, {
                credentials: 'include',
                headers: {
                    accept: 'application/json, text/javascript, */*; q=0.01',
                    'x-requested-with': 'XMLHttpRequest',
                },
                cache: 'no-store',
            });
            const json = await res.json();
            if (!json || json.hr !== 0 || !json.data) {
                return { ok: false, reason: 'bad-response', message: json && json.message, url };
            }
            const d = json.data;
            const pd = d.paperDetail || {};
            const uq = d.userQuiz || null;
            return {
                ok: true,
                url,
                quizId,
                title: pd.title || d.title || '',
                totalTime: d.totalTime,
                autoSubmit: d.autoSubmit,
                timeRemainingLimit: d.timeRemainingLimit,
                userQuizId: uq ? uq.userQuizId : null,
                userStatus: uq ? uq.status : null,
                timeSpend: uq ? uq.timeSpend : 0,
                userScore: uq ? uq.totalScore : null,
                objectiveScore: uq ? uq.objectiveScore : null,
                objectiveCorrect: uq ? uq.objectiveCorrectCount : null,
                objectiveCount: pd.objectiveQuestionCount | 0,
                subjectiveCount: pd.subjectiveQuestionCount | 0,
                totalScore: pd.totalScore,
                questions: pd.questions || [],
            };
        } catch (e) {
            return { ok: false, reason: 'request-failed', message: e.message, url };
        }
    },

    answers(detail) {
        const qs = (detail && detail.questions) || [];
        const out = [];
        for (const q of qs) {
            const raw = String(q.solution == null ? '' : q.solution).toUpperCase().replace(/[^A-Z]/g, '');
            out.push({
                questionId: q.questionId,
                typeId: q.typeId | 0,
                typeDesc: q.typeDesc || '',
                score: q.score,
                sequence: q.sequence,
                solution: q.solution,
                letters: raw.split(''),
                hasAnswer: raw.length > 0,
            });
        }
        return out;
    },

    blockers(detail, plans) {
        const out = [];
        if (!detail || !detail.ok) return ['试卷读取失败'];
        if ((detail.subjectiveCount | 0) > 0) out.push(`含 ${detail.subjectiveCount} 道主观题`);
        const missing = (plans || []).filter((p) => !p.hasAnswer);
        if (missing.length) out.push(`${missing.length} 题没有答案`);
        return out;
    },

    paperUrl(quizId) {
        return `${QSC.quiz.host()}${QSC.quiz.PAPER_PATH}?quizId=${encodeURIComponent(quizId)}`;
    },

    selectAnswer(questionId, letters) {
        const want = new Set(letters || []);
        const inputs = Array.from(document.querySelectorAll(`input[id^="${questionId}_"]`));
        if (!inputs.length) return { ok: false, reason: 'options-not-found' };
        let changed = 0;
        for (const el of inputs) {
            const label = String(el.value || '').toUpperCase();
            const should = want.has(label);
            if (should && !el.checked) {
                el.click();
                changed += 1;
            } else if (!should && el.checked) {
                el.click();
                changed += 1;
            }
        }
        return { ok: true, changed, total: inputs.length };
    },

    next() {
        const btn = document.querySelector('.switch_btn.next');
        if (!btn || /disabled/.test(btn.className || '')) return false;
        btn.click();
        return true;
    },

    answered() {
        const t = String((document.body && document.body.innerText) || '');
        const m = t.match(/答题卡\s*\(\s*(\d+)\s*\/\s*(\d+)\s*\)/);
        if (m) return { answered: parseInt(m[1], 10), total: parseInt(m[2], 10) };
        const m2 = t.match(/已答\s*(\d+)\s*题[^\d]{0,4}(\d+)\s*题/);
        if (m2) return { answered: parseInt(m2[1], 10), total: parseInt(m2[1], 10) + parseInt(m2[2], 10) };
        return { answered: 0, total: 0 };
    },

    ready() {
        if (document.querySelector('.question-detail-container')) return true;
        if (document.querySelector('.submit_btn')) return true;
        return false;
    },

    async submit(clickIt) {
        const btn = document.querySelector('.submit_btn');
        if (!btn) return { ok: false, reason: 'no-submit-btn' };
        btn.click();
        if (clickIt) return { ok: true, confirmed: true };

        const t0 = Date.now();
        while (Date.now() - t0 < QSC.quiz.POLICY.SUBMIT_CONFIRM_MS) {
            const ok = QSC.quiz.findConfirm();
            if (ok) return { ok: true, confirmed: true, el: ok };
            await QSC.vital.tick(220);
        }
        return { ok: true, confirmed: false };
    },

    findConfirm() {
        const panes = Array.from(document.querySelectorAll('.ui-dialog-buttonpane, .dialog-btn, .dialog-footer'));
        for (const p of panes) {
            const btns = Array.from(p.querySelectorAll('button, a'));
            const hit = btns.find((b) => /确认提交|确定提交|确认/.test(String(b.innerText || '').trim()));
            if (hit) return hit;
        }
        const all = Array.from(document.querySelectorAll('button'));
        return all.find((b) => /确认提交/.test(String(b.innerText || '').trim())) || null;
    },

    delayMs(kind) {
        const P = QSC.quiz.POLICY;
        return Math.round(P.DELAY_MIN_MS + Math.random() * (P.DELAY_MAX_MS - P.DELAY_MIN_MS));
    },

    perQuestionMs() {
        const P = QSC.quiz.POLICY;
        return Math.round(P.PER_Q_MIN_MS + Math.random() * (P.PER_Q_MAX_MS - P.PER_Q_MIN_MS));
    },

    delayText() {
        const P = QSC.quiz.POLICY;
        return `${Math.round(P.DELAY_MIN_MS / 1000)}~${Math.round(P.DELAY_MAX_MS / 1000)} 秒`;
    },
};

/* ===== src/core/vital.js ===== */
var QSC = (window.QSC = window.QSC || {});

QSC.vital = {

    BEAT_MS: 500,
    beats: 0,
    source: 'idle',
    _subs: [],
    _worker: null,
    _timer: null,
    _lastBeatAt: 0,
    _masked: false,
    _orig: {},
    _swallow: false,
    _swallowFn: null,

    on(fn) {
        if (typeof fn === 'function' && QSC.vital._subs.indexOf(fn) < 0) QSC.vital._subs.push(fn);
    },

    off(fn) {
        const i = QSC.vital._subs.indexOf(fn);
        if (i >= 0) QSC.vital._subs.splice(i, 1);
    },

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
            }
        }
        pin(document, 'hidden', false, 'doc.hidden');
        pin(document, 'visibilityState', 'visible', 'doc.visibilityState');

        if (!V._swallowFn) {
            V._swallowFn = function (ev) {
                if (QSC.vital._swallow) ev.stopPropagation();
            };
            try {
                window.addEventListener('visibilitychange', V._swallowFn, true);
                window.addEventListener('webkitvisibilitychange', V._swallowFn, true);
                window.addEventListener('blur', V._swallowFn, true);
            } catch (e) {
            }
        }
        V._swallow = true;
    },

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
            }
        };
        const P = window.Document && window.Document.prototype;
        if (P) {
            put(P, 'hidden');
            put(P, 'visibilityState');
            try {
                if (V._orig.hasFocus) P.hasFocus = V._orig.hasFocus;
            } catch (e) {
            }
        }
        put(document, 'hidden', 'doc.hidden');
        put(document, 'visibilityState', 'doc.visibilityState');
    },

    start() {
        const V = QSC.vital;
        V.mask();

        if (!V._worker) {
            try {
                const src = `setInterval(function(){postMessage(0)},${V.BEAT_MS});`;
                const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
                const w = new Worker(url);
                w.onmessage = () => V._beat();
                w.onerror = () => {
                };
                V._worker = w;
            } catch (e) {
                V._worker = null;
            }
        }

        if (!V._timer) {
            V._timer = setInterval(() => V._beat(), V.BEAT_MS);
        }

        V.source = V._worker ? 'both' : 'timer';
    },

    stop() {
        const V = QSC.vital;
        if (V._worker) {
            try {
                V._worker.terminate();
            } catch (e) {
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
                }
                resolve();
            };
            const beat = () => {
                if (Date.now() - t0 >= ms) fin();
            };
            V.on(beat);
            setTimeout(fin, ms + 3000);
            beat();
        });
    },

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
            }
        }
    },

    info() {
        const V = QSC.vital;
        return { beats: V.beats, source: V.source, masked: V._masked, subs: V._subs.length };
    },
};

/* ===== src/core/awake.js ===== */
var QSC = (window.QSC = window.QSC || {});

QSC.awake = {

    LOCK_NAME: 'qsc-chalk-awake',
    locked: false,
    requests: 0,
    wake: null,
    wakeTries: 0,
    wakeDenied: 0,
    lastWakeAt: 0,
    heldSince: 0,
    _release: null,
    _hold: null,
    _vis: false,

    supported() {
        return !!(navigator.locks && navigator.locks.request);
    },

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
            }
        }
        return A.info();
    },

    holdLock() {
        const A = QSC.awake;
        if (A.locked || !A.supported()) return false;
        A.requests += 1;
        try {
            A._hold = new Promise((resolve) => {
                A._release = resolve;
            });
            navigator.locks.request(A.LOCK_NAME, { mode: 'exclusive' }, () => {
                A.locked = true;
                A.heldSince = Date.now();
                return A._hold;
            }).catch(() => {
                A.locked = false;
            });
        } catch (e) {
            A.locked = false;
        }
        return A.locked;
    },

    wakeLock() {
        const A = QSC.awake;
        if (!navigator.wakeLock || typeof navigator.wakeLock.request !== 'function') return false;
        if (A.wake) return true;
        if (A.wakeDenied >= 3) return false;
        const now = Date.now();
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

    stop() {
        const A = QSC.awake;
        A.locked = false;
        A.heldSince = 0;
        try {
            if (A._release) A._release();
        } catch (e) {
        }
        A._release = null;
        A._hold = null;
        try {
            if (A.wake && typeof A.wake.release === 'function') A.wake.release();
        } catch (e) {
        }
        A.wake = null;
    },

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

    badge() {
        const A = QSC.awake;
        if (A.locked) return '不睡';
        if (A.wake) return '不睡·半';
        return '';
    },
};

/* ===== src/core/player.js ===== */
var QSC = (window.QSC = window.QSC || {});

QSC.player = {

    LOCK: {
        on: false,
        video: null,
        allow: false,
        blocked: 0,
        replays: 0,
        stalls: 0,
        nudges: 0,
        adopted: 0,
        lastCt: -1,
        idleBeats: 0,
        rate: 1,
        report: 1,
        hide: false,
    },

    AUDIO: {
        want: 0.08,
        on: false,
        tried: 0,
        failed: 0,
        lastAt: 0,
        _pending: false,
        _gesture: false,
    },

    _origPause: null,
    _rateDesc: null,

    patch() {
        const P = QSC.player;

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
                        }
                        return;
                    }
                }
                return origConfirm.apply(dlg, arguments);
            };
            dlg.__qscConfirm = true;
        }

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
            }
        } else {
            try {
                video.playbackRate = v;
            } catch (e) {
            }
        }
        try {
            if (video.defaultPlaybackRate !== 1) video.defaultPlaybackRate = 1;
        } catch (e) {
        }
    },

    applyRate(video) {
        const P = QSC.player;
        if (!video) return;
        const rate = P.LOCK.rate || 1;
        if (!P._rateDesc) {
            try {
                video.playbackRate = rate;
            } catch (e) {
            }
            return;
        }
        try {
            P._rateDesc.set.call(video, rate);
        } catch (e) {
        }
    },

    find() {
        const box = document.querySelector('#playerContainer');
        const v = box ? box.querySelector('video') : null;
        if (v) return v;
        return document.querySelector('video.vjs-tech') || null;
    },

    hasFrame() {
        const box = document.querySelector('#playerContainer');
        return !!(box && box.querySelector('iframe'));
    },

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
                }
                resolve(v);
            };
            const tick = () => {
                if (done) return;
                const v = QSC.player.find();
                if (v && (v.currentSrc || v.src)) return fin(v);
                const waited = Date.now() - t0;
                if (v && waited > 1200 && v.readyState >= 1) return fin(v);
                if (!v && QSC.player.hasFrame() && waited > 1500) return fin(null);
                if (waited > timeout) return fin(v || null);
            };
            try {
                QSC.vital.start();
                QSC.vital.on(tick);
            } catch (e) {
            }
            tick();
            setTimeout(() => fin(QSC.player.find() || null), timeout + 2000);
        });
    },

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
                }
            }
            return;
        }
        if (!A._pending) {
            try {
                video.muted = true;
            } catch (e) {
            }
        }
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
                }
            });
        } else {
            P.audible(video);
        }
    },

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
            }
        };
        ['pointerdown', 'keydown', 'touchstart'].forEach((k) => {
            try {
                window.addEventListener(k, go, { capture: true, once: true, passive: true });
            } catch (e) {
            }
        });
    },

    audible(video, force) {
        const P = QSC.player;
        const A = P.AUDIO;
        const want = A.want;
        if (!video || !(want > 0)) return;
        if (video.ended) return;
        if (!video.muted && Math.abs(video.volume - want) < 0.001) {
            A.on = true;
            return;
        }
        if (force) {
            try {
                video.volume = want;
                video.muted = false;
                A.on = true;
            } catch (e) {
            }
            return;
        }
        if (A.failed >= 3) return;
        const now = Date.now();
        if (now - (A.lastAt || 0) < 10000) return;
        A.lastAt = now;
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
                A.on = true;
            } catch (e) {
            }
        }, 400);
    },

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

    onPause() {
        const P = QSC.player;
        const L = P.LOCK;
        if (!L.on || !L.video) return;
        if (L.video.ended) return;
        L.replays += 1;
        const v = L.video;
        if (v.paused && !v.ended) P.play(v);
        [120, 400].forEach((d) =>
            setTimeout(() => {
                const cur = L.video;
                if (L.on && cur && cur.paused && !cur.ended) P.play(cur);
            }, d)
        );
    },

    onBeat() {
        const P = QSC.player;
        const L = P.LOCK;
        if (!L.on) return;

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

        if (P.AUDIO.on && v.muted) P.audible(v, true);

        if (v.paused) {
            L.replays += 1;
            L.lastCt = v.currentTime;
            L.idleBeats = 0;
            P.play(v);
            return;
        }

        if (v.currentTime < L.lastCt - 0.5) {
            L.lastCt = v.currentTime;
            L.idleBeats = 0;
            return;
        }
        if (v.currentTime > L.lastCt + 0.05) {
            L.lastCt = v.currentTime;
            L.idleBeats = 0;
            return;
        }

        L.idleBeats += 1;
        if (L.idleBeats === 6) {
            L.stalls += 1;
            P.play(v);
            return;
        }
        if (L.idleBeats >= 20) {
            L.nudges += 1;
            L.idleBeats = 0;
            try {
                const dur = isFinite(v.duration) ? v.duration : 0;
                const next = v.currentTime + 0.3;
                v.currentTime = dur > 0 ? Math.min(next, Math.max(dur - 0.2, 0)) : next;
            } catch (e) {
            }
            P.play(v);
        }
    },

    unlock() {
        const P = QSC.player;
        const L = P.LOCK;
        QSC.vital.off(P.onBeat);
        L.allow = true;
        if (L.video && L.video.__qscHooked) {
            L.video.removeEventListener('pause', P.onPause);
            L.video.__qscHooked = false;
        }
        if (L.video && P._rateDesc) {
            try {
                P._rateDesc.set.call(L.video, 1);
            } catch (e) {
            }
        }
        L.rate = 1;
        L.hide = false;
        L.on = false;
        QSC.vital.stop();
    },

    halt() {
        const v = QSC.player.LOCK.video;
        QSC.player.unlock();
        if (v && !v.ended) {
            try {
                if (QSC.player._origPause) QSC.player._origPause.call(v);
                else v.pause();
            } catch (e) {
            }
        }
    },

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

/* ===== src/core/driver.js ===== */
var QSC = (window.QSC = window.QSC || {});

QSC.driver = {
    SKIP_RATIO: 0.95,

    NOVID_TRIES: 2,

    localMs: 0,
    leaving: false,
    score: null,
    progRate: 1,
    vRatio: -1,
    vNodeId: '',
    live: null,
    _beatCb: null,
    _beatAt: 0,
    segHandle: null,
    segStart: 0,
    vCounted: false,
    scoreFails: 0,
    wdAt: 0,
    seenAt: 0,
    lastBeat: 0,
    recAt: 0,
    progCt: null,
    stuckSince: 0,

    rand(a, b) {
        return a + Math.random() * (b - a);
    },

    _tick(ms, onBeat) {
        const D = QSC.driver;
        return new Promise((resolve) => {
            const t0 = Date.now();
            let done = false;
            let guard = null;
            const fin = () => {
                if (done) return;
                done = true;
                try {
                    QSC.vital.off(beat);
                } catch (e) {
                }
                if (guard) clearTimeout(guard);
                resolve();
            };
            const beat = () => {
                if (D.live && D.live.active === false) return fin();
                const el = Date.now() - t0;
                if (onBeat) {
                    try {
                        onBeat(el);
                    } catch (e) {
                    }
                }
                if (el >= ms) fin();
            };
            try {
                QSC.vital.start();
                QSC.vital.on(beat);
            } catch (e) {
            }
            guard = setTimeout(fin, ms + 8000);
            beat();
        });
    },

    sleep(ms) {
        return QSC.driver._tick(ms, null);
    },

    wait(ms, label, onTick) {
        const D = QSC.driver;
        const st = D.live || QSC.store.read();
        return D._tick(ms, (el) => {
            if (onTick) return onTick(el, ms);
            QSC.hud.waitTick(st, el, ms, label);
        });
    },

    fmtMs(ms) {
        const s = Math.max(0, Math.round((ms || 0) / 1000));
        const m = Math.floor(s / 60);
        const r = s % 60;
        return `${m}:${String(r).padStart(2, '0')}`;
    },

    thresholdMs() {
        const P = QSC.planner.POLICY;
        const base = P.LOGIN_BRIDGE_THRESHOLD_MIN;
        const jitter = P.LOGIN_BRIDGE_JITTER_MIN;
        return Math.round((base + Math.random() * jitter) * 60000);
    },

    host() {
        return `https://${QSC.env.DEGREE_HOST}/${QSC.env.school()}`;
    },

    speedOf(st) {
        return (st && (st.pass | 0) === 2) ? 1 : 2;
    },

    seedSeen(st) {
        if (!st) return 0;
        st.seen = st.seen && typeof st.seen === 'object' ? st.seen : {};
        let n = 0;
        (st.nodes || []).forEach((node) => {
            if (!node || node.id == null) return;
            const p = typeof node.prog === 'number' ? node.prog : -1;
            if (p < 0) return;
            const id = String(node.id);
            if (!(st.seen[id] >= p)) {
                st.seen[id] = p;
                n += 1;
            }
        });
        return n;
    },

    ratioOf(st, node) {
        if (!node) return -1;
        const id = String(node.id);
        const saved = st && st.seen && typeof st.seen[id] === 'number' ? st.seen[id] : -1;
        const listed = typeof node.prog === 'number' ? node.prog : -1;
        if (saved < 0) return listed;
        if (listed < 0) return saved;
        return Math.max(saved, listed);
    },

    noteRatio(st, nodeId, ratio) {
        if (!st || nodeId == null || !(ratio >= 0)) return;
        st.seen = st.seen && typeof st.seen === 'object' ? st.seen : {};
        const id = String(nodeId);
        const cur = typeof st.seen[id] === 'number' ? st.seen[id] : -1;
        if (ratio > cur) st.seen[id] = Math.min(1, ratio);
    },

    nextIndex(st, from) {
        const D = QSC.driver;
        const nodes = (st && st.nodes) || [];
        const n = nodes.length;
        if (!n) return 0;
        const cur = from == null ? Math.max(0, Math.min(n - 1, st.index | 0)) : from;
        if ((st.pass | 0) === 2) {
            for (let k = 1; k <= n; k++) {
                const j = (((cur + k) % n) + n) % n;
                if (!D.isDead(st, nodes[j])) return j;
            }
            return -1;
        }

        const fresh = [];
        const half = [];
        for (let k = 1; k <= n; k++) {
            const j = (((cur + k) % n) + n) % n;
            if (from == null && n > 1 && j === (st.index | 0)) continue;
            if (D.isDead(st, nodes[j])) continue;
            const r = D.ratioOf(st, nodes[j]);
            if (r < 0.02) fresh.push(j);
            else if (r < D.SKIP_RATIO) half.push(j);
        }
        if (fresh.length) return fresh[0];
        if (half.length) return half[0];
        return -1;
    },

    isDead(st, node) {
        if (!node) return true;
        const id = String(node.id || '');
        if (!id) return true;
        if (st && st.broken && st.broken[id]) return true;
        const nv = st && st.novid && st.novid[id];
        if (nv && nv.bad) return true;
        return !QSC.courseware.plays(node);
    },

    aliveIndexes(st) {
        const D = QSC.driver;
        const out = [];
        ((st && st.nodes) || []).forEach((node, i) => {
            if (!D.isDead(st, node)) out.push(i);
        });
        return out;
    },

    counts(st) {
        const D = QSC.driver;
        const nodes = (st && st.nodes) || [];
        const alive = D.aliveIndexes(st);
        return { total: nodes.length, playable: alive.length, dead: nodes.length - alive.length };
    },

    markNoVideo(st, node, why, quiet) {
        const D = QSC.driver;
        if (!st || !node) return false;
        const id = String(node.id || '');
        if (!id) return false;
        st.novid = st.novid && typeof st.novid === 'object' ? st.novid : {};
        const rec = st.novid[id] || { n: 0 };
        rec.n = (rec.n | 0) + 1;
        rec.why = why || '';
        rec.at = Date.now();
        if (why === 'type' || rec.n >= D.NOVID_TRIES) rec.bad = 1;
        st.novid[id] = rec;
        QSC.store.write(st);
        if (rec.bad && !quiet) {
            const idx = QSC.courseware.index(st.nodes, id);
            const name = node.name || id;
            QSC.hud.msg(`第 ${idx + 1} 个「${name}」没有视频 · 已标记，以后不再进`);
            QSC.hud.notice('warn', '无视频章节', `${name} · 已标记，循环时跳过`, { key: 'novid-' + id });
        }
        return !!rec.bad;
    },

    startPass2(st) {
        const D = QSC.driver;
        const alive = D.aliveIndexes(st);
        st.pass = 2;
        st.speed = 1;
        st.round = 2;
        st.index = alive.length ? alive[0] : 0;
        QSC.store.write(st);
        const n = alive.length;
        const dead = (st.nodes || []).length - n;
        if (!n) {
            QSC.hud.msg('没有可播的视频课件 · 停在原处');
            return st;
        }
        QSC.hud.msg(`全部 ${n} 个可播课件都已看过 95% 以上 · 从第 ${st.index + 1} 个开始 1 倍速复看`);
        QSC.hud.notice(
            'go',
            '首轮扫完',
            `${n} 个可播课件都看过了${dead ? ` · 另有 ${dead} 个无视频/打不开` : ''} · 转 1 倍速复看`,
            { key: 'pass2' }
        );
        return st;
    },

    probeRatio(video) {
        if (!video) return -1;
        const dur = isFinite(video.duration) ? video.duration : 0;
        if (!(dur > 0)) return -1;
        if (video.ended) return 1;
        let pos = video.currentTime > 0 ? video.currentTime : 0;
        const cands = [];
        try {
            if (typeof window.getLastPlayerTime === 'function') cands.push(window.getLastPlayerTime());
        } catch (e) {
        }
        try {
            const cp = window.CoursewarePlayer;
            if (cp && typeof cp.getLastPlayerTime === 'function') cands.push(cp.getLastPlayerTime());
            if (cp && typeof cp.lastTime !== 'undefined') cands.push(cp.lastTime);
        } catch (e) {
        }
        cands.forEach((v) => {
            let s = Number(v);
            if (!isFinite(s) || s <= 0) return;
            if (s > dur * 1.5) s = s / 1000;
            if (s > dur * 1.02) return;
            if (s > pos) pos = s;
        });
        return Math.max(0, Math.min(1, pos / dur));
    },

    showUrl(st, index) {
        const ids = st.ids || {};
        const node = (st.nodes || [])[index] || {};
        const q = [
            `teachPlanId=${encodeURIComponent(ids.teachPlanId || '')}`,
            `periodId=${encodeURIComponent(ids.periodId || '')}`,
            `courseId=${encodeURIComponent(ids.courseId || '')}`,
            `nodeId=${encodeURIComponent(node.id || '')}`,
        ];
        return `${QSC.driver.host()}/Student/Course/CourseShow?${q.join('&')}`;
    },

    studyUrl(st) {
        const ids = st.ids || {};
        const q = [
            `classId=${encodeURIComponent(ids.classId || '')}`,
            `courseId=${encodeURIComponent(ids.courseId || '')}`,
            `teachPlanId=${encodeURIComponent(ids.teachPlanId || '')}`,
            `periodId=${encodeURIComponent(ids.periodId || '')}`,
            'tabType=score',
        ];
        return `${QSC.driver.host()}/Student/Course/CourseStudy?${q.join('&')}`;
    },

    punchUrl(st) {
        return QSC.driver.studyUrl(st).replace(/tabType=score$/, 'tabType=home');
    },

    leave(url, note) {
        QSC.driver.leaving = true;
        if (note) QSC.hud.msg(note);
        setTimeout(() => window.location.assign(url), 260);
    },

    start() {
        const D = QSC.driver;
        const course = QSC.app.course;
        if (!course || !course.ok) return { ok: false, message: '不在课程详情页' };

        const score = QSC.app.score;
        const mStudy = QSC.planner.metric(score, 'study');
        const mEbook = QSC.planner.metric(score, 'ebook');
        const mQuiz = QSC.planner.metric(score, 'quiz');
        const mLogin = QSC.planner.metric(score, 'login');

        const needStudy = mStudy.trackable && !mStudy.done;
        const needEbook = mEbook.trackable && !mEbook.done;
        const needQuiz = mQuiz.trackable && !mQuiz.done;
        if (!needStudy && !needEbook && !needQuiz) return { ok: false, message: '课件学习、网络资料与课程作业都已满分' };

        let found = { ok: false, nodes: [], source: 'skipped' };
        if (needStudy) {
            found = QSC.courseware.load();
            if (!found.ok) return { ok: false, message: '读不到课件列表' };
            const pl = QSC.courseware.playables(found.nodes);
            if (!pl.length) return { ok: false, message: '课件目录里没有可播的视频（都是课程简介 / 教学大纲这类文字章节）' };
        }

        const st = {
            v: 5,
            active: true,
            phase: needStudy ? 'study' : needEbook ? 'ebook' : 'quiz',
            startedAt: Date.now(),
            school: course.school || QSC.env.school(),
            ids: {
                courseId: course.ids.courseId,
                teachplanCourseId: course.ids.teachplanCourseId || null,
                teachPlanId: course.ids.teachPlanId,
                periodId: course.ids.periodId,
                classId: course.ids.classId || '',
            },
            nodes: found.nodes,
            nodesAt: Date.now(),
            nodeSource: found.source,
            index: 0,
            round: 1,
            pass: 1,
            speed: 2,
            seen: {},
            novid: {},
            durs: {},
            skips: 0,
            watchMs: 0,
            thresholdMs: D.thresholdMs(),
            punches: 0,
            loginGap: mLogin.trackable ? mLogin.gap : 0,
            loginScore: mLogin.trackable ? mLogin.score : 0,
            loginFull: mLogin.trackable ? mLogin.full : 0,
            videoSecSum: 0,
            videoCount: 0,
            studyScore: mStudy.score,
            studyFull: mStudy.full,
            ebookScore: mEbook.trackable ? mEbook.score : 0,
            ebookFull: mEbook.trackable ? mEbook.full : 0,
            ebook: {
                state: 'idle',
                materialId: null,
                resId: null,
                title: null,
                url: null,
                segs: 0,
                segStartedAt: 0,
                segTargetMs: 0,
                scoreAtSegStart: mEbook.trackable ? mEbook.score : 0,
                noGain: 0,
                popup: 'ok',
                mode: null,
                lastSegMs: 0,
                interrupted: 0,
                failReason: '',
            },
            quiz: Object.assign(QSC.store.emptyQuiz(), {
                score: mQuiz.trackable ? mQuiz.score : 0,
                full: mQuiz.trackable ? mQuiz.full : 0,
                gap: mQuiz.trackable ? mQuiz.gap : 0,
                trackable: mQuiz.trackable,
            }),
            punch: { pending: false, returnIndex: 0, at: 0 },
            note: '',
        };

        const old = QSC.store.read();
        if (old && String(old.ids && old.ids.courseId) !== String(st.ids.courseId)) {
            QSC.store.clear();
        } else if (old) {
            if (old.seen && typeof old.seen === 'object') st.seen = Object.assign({}, old.seen);
            if (old.novid && typeof old.novid === 'object') st.novid = Object.assign({}, old.novid);
            if (old.durs && typeof old.durs === 'object') st.durs = Object.assign({}, old.durs);
            st.pass = (old.pass | 0) || 1;
            st.skips = old.skips | 0;
            st.round = (old.round | 0) || 1;
            if ((st.pass | 0) !== 2 && st.round > 1) st.round = 1;
            if ((old.videoSecSum | 0) > 0) st.videoSecSum = old.videoSecSum | 0;
            if ((old.videoCount | 0) > 0) st.videoCount = old.videoCount | 0;
        }
        if (needStudy) {
            D.seedSeen(st);
            st.speed = D.speedOf(st);
            (st.nodes || []).forEach((node) => {
                if (!QSC.courseware.plays(node)) D.markNoVideo(st, node, 'type', true);
            });
        }

        D.scoreFails = 0;
        D.wdAt = 0;

        QSC.store.write(st);
        try {
            QSC.hud.mount();
            QSC.hud.sync(st, score);
            const gaps = [];
            if (needStudy) gaps.push(`课件 ${mStudy.gap}`);
            if (needEbook) gaps.push(`资料 ${mEbook.gap}`);
            if (needQuiz) gaps.push(`作业 ${mQuiz.gap}`);
            QSC.hud.notice('go', '开始自动学习', `要补：${gaps.join(' · ')}`, { key: 'start' });
        } catch (e) {
        }

        if (needStudy) {
            const total = st.nodes.length;
            let first = D.nextIndex(st, total - 1);
            if (first < 0) {
                D.startPass2(st);
                first = st.index | 0;
            }
            st.index = first;
            QSC.store.write(st);
            const alive = D.aliveIndexes(st);
            const ord = Math.max(0, alive.indexOf(first));
            const skipped = total - alive.length;
            const tail = skipped ? ` · 跳过 ${skipped} 个无视频章节` : '';
            D.leave(
                D.showUrl(st, first),
                (st.pass === 2
                    ? `共 ${alive.length} 个可播课件都已看过 · 从第 ${ord + 1} 个开始 1 倍速复看`
                    : `共 ${alive.length} 个可播课件 · 从第 ${ord + 1} 个开始 · ${st.speed} 倍速`) + tail
            );
        } else if (needEbook) {
            D.leave(D.materialsUrl(st), `课件已满分 · 去补网络资料（还差 ${mEbook.gap} 分）`);
        } else {
            D.enterQuiz(st, 'start', `前两项已满分 · 去交课程作业（还差 ${mQuiz.gap} 分）`);
        }
        return { ok: true, state: st };
    },

    stop() {
        const D = QSC.driver;
        D.leaving = true;
        D.detachBeat();
        QSC.player.halt();
        QSC.vital.stop();
        QSC.awake.stop();

        const h = D.segHandle;
        if (h) {
            try {
                QSC.ebook.closeWin(h);
                QSC.ebook.end();
            } catch (e) {
            }
            D.segHandle = null;
        }

        const live = D.live;
        if (live) {
            live.active = false;
            live.note = '手动停止';
            live.stoppedAt = Date.now();
            if (live.ebook && /^(reading|closing|opening)$/.test(live.ebook.state || '')) {
                live.ebook.state = 'idle';
                live.ebook.closeReason = 'stopped';
            }
            QSC.store.write(live);
        } else {
            const st = QSC.store.read();
            if (st) {
                st.active = false;
                st.note = '手动停止';
                st.stoppedAt = Date.now();
                if (st.ebook && /^(reading|closing|opening)$/.test(st.ebook.state || '')) {
                    st.ebook.state = 'idle';
                    st.ebook.closeReason = 'stopped';
                }
                QSC.store.write(st);
            }
        }
        D.live = null;
        QSC.hud.done('已停止');
        QSC.hud.notice('warn', '已手动停止', '', { key: 'stop' });
    },

    finish(st, reason) {
        if (!st || (st.phase === 'done' && st.active === false)) return;
        st.active = false;
        st.phase = 'done';
        st.note = reason;
        st.finishedAt = Date.now();
        if (st.quiz) {
            st.quiz.current = null;
            st.quiz.waitUntil = 0;
        }
        QSC.store.write(st);
        QSC.driver.detachBeat();
        QSC.player.halt();
        QSC.vital.stop();
        QSC.awake.stop();
        QSC.hud.done(reason);
        QSC.hud.notice('done', '全部完成', reason, { key: 'finish' });
        Promise.resolve()
            .then(() => QSC.driver.refreshAfterFinish(st))
            .catch((e) => console.warn('[chalk] 收工后刷新成绩失败', e));
    },

    async refreshAfterFinish(st) {
        if (!st || !st.ids) return null;
        const score = await QSC.score.load({ ids: st.ids, school: st.school, ok: true });
        if (!score || !score.ok) return null;
        QSC.driver.score = score;
        if (QSC.app) QSC.app.score = score;
        QSC.hud.sync(st, score);
        if (QSC.app && QSC.app.course && QSC.panel && QSC.panel.render) {
            let plan = null;
            try {
                plan = QSC.planner.build(QSC.app.course, score);
                QSC.app.plan = plan;
            } catch (e) { }
            QSC.panel.render(QSC.app.course, score, plan);
        }
        return score;
    },

    ensureTpc(st) {
        if (st.ids.teachplanCourseId) return;
        const html = String(document.documentElement.innerHTML || '');
        const m = html.match(/teachplanCourseId["']?\s*[:=]\s*["']?(\d+)/);
        if (m) {
            st.ids.teachplanCourseId = m[1];
            QSC.store.write(st);
        }
    },

    allDone(st) {
        if (!st) return false;
        const seg = [
            [st.studyScore, st.studyFull],
            [st.ebookScore, st.ebookFull],
            [st.quiz ? st.quiz.score : null, st.quiz ? st.quiz.full : null],
        ];
        let any = false;
        for (let i = 0; i < seg.length; i++) {
            const full = seg[i][1];
            if (typeof full === 'number' && full > 0) {
                any = true;
                if ((Number(seg[i][0]) || 0) < full - 0.05) return false;
            }
        }
        return any;
    },

    maybeFinish(st, why) {
        const D = QSC.driver;
        if (!st || st.active === false) return false;
        if (!D.allDone(st)) return false;
        const num = QSC.hud.num;
        const detail =
            `课件 ${num(st.studyScore)}/${num(st.studyFull)} · ` +
            `资料 ${num(st.ebookScore)}/${num(st.ebookFull)} · ` +
            `作业 ${num(st.quiz ? st.quiz.score : 0)}/${num(st.quiz ? st.quiz.full : 0)}`;
        D.finish(st, why ? `${why}（${detail}）` : `全部满分 · ${detail}`);
        return true;
    },

    async readScore(st) {
        QSC.driver.ensureTpc(st);
        const score = await QSC.score.load({ ids: st.ids, school: st.school, ok: true });
        QSC.driver.score = score;
        if (score.ok) {
            const s = QSC.planner.metric(score, 'study');
            const l = QSC.planner.metric(score, 'login');
            const e = QSC.planner.metric(score, 'ebook');
            const q = QSC.planner.metric(score, 'quiz');
            st.studyScore = s.score;
            st.studyFull = s.full;
            st.loginGap = l.trackable ? l.gap : 0;
            st.loginScore = l.trackable ? l.score : 0;
            st.loginFull = l.trackable ? l.full : 0;
            st.ebookScore = e.trackable ? e.score : 0;
            st.ebookFull = e.trackable ? e.full : 0;
            if (st.ebook) {
                st.ebook.score = st.ebookScore;
                st.ebook.gap = e.trackable ? e.gap : 0;
                st.ebook.trackable = e.trackable;
            }
            if (st.quiz) {
                st.quiz.score = q.trackable ? q.score : 0;
                st.quiz.full = q.trackable ? q.full : 0;
                st.quiz.gap = q.trackable ? q.gap : 0;
                st.quiz.trackable = q.trackable;
            }
            QSC.store.write(st);
            QSC.driver.maybeFinish(st, '全部满分');
        }
        return score;
    },

    async bootStudy() {
        const D = QSC.driver;
        const st = QSC.store.read();
        if (!st || !st.active) return;
        const q = QSC.env.query(location.search);
        if (String(q.courseId || '') !== String(st.ids.courseId)) return;

        QSC.hud.mount();
        QSC.driver.live = st;
        QSC.awake.start();
        if (st.punch && st.punch.pending) return D.doPunch(st);

        if (st.phase === 'quiz') return D.resumeQuiz(st);

        QSC.hud.idle(st);
    },

    async bootShow() {
        const D = QSC.driver;
        const st = QSC.store.read();
        if (!st || !st.active) return;
        const q = QSC.env.query(location.search);
        if (String(q.courseId || '') !== String(st.ids.courseId)) return;

        QSC.hud.mount();
        QSC.hud.sync(st, null);
        QSC.driver.live = st;
        QSC.awake.start();

        QSC.record.install();

        const settleNow = () => {
            try {
                D.settle(st);
            } catch (e) {
            }
        };
        window.addEventListener('beforeunload', settleNow);
        window.addEventListener('pagehide', settleNow);

        try {
            await D.onShow(st, q.nodeId);
        } catch (e) {
            QSC.hud.msg('异常：' + (e && e.message ? e.message : e));
        }
    },

    async onShow(st, nodeId) {
        const D = QSC.driver;

        let idx = QSC.courseware.index(st.nodes, nodeId);
        if (idx < 0) {
            idx = Math.max(0, Math.min(st.index | 0, st.nodes.length - 1));
            QSC.hud.node(idx, st, '定位到列表第 ' + (idx + 1) + ' 个');
            return D.leave(D.showUrl(st, idx));
        }

        st.index = idx;
        QSC.store.write(st);

        const here = st.nodes[idx] || {};
        if (!QSC.courseware.plays(here)) {
            D.markNoVideo(st, here, 'type');
            QSC.hud.node(idx, st, '无视频章节 · 跳过');
            await D.wait(D.rand(1200, 1800), `无视频章节「${here.name || here.id}」· 跳过`);
            return D.advance(st);
        }

        if (st.phase === 'ebook') return D.enterEbook(st, '课件已满分 · 去网络资料');
        if (st.phase === 'quiz') return D.enterQuiz(st, 'start', '课件已满分 · 去课程作业');

        QSC.hud.node(idx, st, '读取成绩…');

        const score = await D.readScore(st);
        if (st.active === false) return;
        QSC.hud.sync(st, score);

        if (!score || !score.ok) {
            D.scoreFails = (D.scoreFails | 0) + 1;
            QSC.hud.msg(`成绩读不到（连续 ${D.scoreFails} 次）· 先继续播`, true);
            if (D.scoreFails >= 4) return D.fail(st, `连续 ${D.scoreFails} 次读不到成绩 · 无法判断是否满分`);
        } else {
            D.scoreFails = 0;
        }

        if (score && score.ok) {
            const m = QSC.planner.metric(score, 'study');
            if (m.trackable && m.done) {
                const e = QSC.planner.metric(score, 'ebook');
                const q = QSC.planner.metric(score, 'quiz');
                return D.goAfterStudy(st, m, e, q);
            }
        }

        const node = st.nodes[idx] || {};
        const known = D.ratioOf(st, node);
        if ((st.pass | 0) !== 2 && known >= D.SKIP_RATIO) return D.skipNode(st, idx, known);

        const tWait = Date.now();
        const watching = () => QSC.hud.waitTick(st, Math.min(6000, Date.now() - tWait), 6000, '等播放器就绪…');
        QSC.vital.on(watching);
        const video = await QSC.player.wait(6000);
        QSC.vital.off(watching);
        if (!video) {
            const dead = D.markNoVideo(st, node, 'runtime');
            QSC.hud.msg(
                dead
                    ? `第 ${idx + 1} 个「${node.name || node.id}」确实没有视频 · 已标记跳过`
                    : '本页没等到播放器 · 下一轮再来一次'
            );
            await D.wait(D.rand(5000, 6500), '本页没有视频 · 跳下一个');
            return D.advance(st);
        }

        if ((st.pass | 0) !== 2) {
            let p = D.probeRatio(video);
            if (p < D.SKIP_RATIO && video.readyState < 2) {
                await D.sleep(700);
                p = D.probeRatio(video);
            }
            if (p >= D.SKIP_RATIO) return D.skipNode(st, idx, p);
        }

        D.runVideo(st, video);
    },

    async skipNode(st, idx, ratio) {
        const D = QSC.driver;
        const node = st.nodes[idx] || {};
        const p = Math.max(0, Math.min(100, Math.round((ratio || 0) * 100)));
        D.noteRatio(st, node.id, ratio);
        st.skips = (st.skips | 0) + 1;
        QSC.store.write(st);
        QSC.hud.msg(`这一节已看过 ${p}% · 跳过`);
        await D.wait(D.rand(900, 1500), `已看过 ${p}% · 跳过这一节`);
        D.advance(st);
    },

    reload() {
        window.location.reload();
    },

    healPage(st, nodeId, why) {
        const D = QSC.driver;
        const id = String(nodeId || (st.nodes[st.index | 0] || {}).id || '');
        st.reloads = st.reloads && typeof st.reloads === 'object' ? st.reloads : {};
        const n = (st.reloads[id] | 0) + 1;
        st.reloads[id] = n;
        st.heal = { at: Date.now(), why: why || '', id, n };
        QSC.store.write(st);

        D.leaving = true;
        D.detachBeat();
        try {
            D.settle(st);
        } catch (e) {
        }
        QSC.player.unlock();

        if (n <= 1) {
            QSC.hud.msg(`${why} · 重载本页重试`);
            QSC.hud.notice('warn', why, '重载本页再试一次', { key: 'heal-' + id + '-' + n });
            setTimeout(() => D.reload(), 900);
            return;
        }

        st.broken = st.broken && typeof st.broken === 'object' ? st.broken : {};
        st.broken[id] = Date.now();
        QSC.store.write(st);
        QSC.hud.msg(`${why} · 这一节先跳过（第 ${n} 次失败）`);
        QSC.hud.notice('warn', '这一节打不开', `${id} · 已跳过，收工时会在报告里列出`, { key: 'broken-' + id });
        D.leaving = false;
        D.advance(st);
    },

    runVideo(st, video) {
        const D = QSC.driver;

        const rate = D.speedOf(st);
        st.speed = rate;
        D.progRate = rate;
        D.vNodeId = ((st.nodes[st.index | 0] || {}).id) || '';
        D.vRatio = -1;
        D.seenAt = 0;
        D.lastBeat = Date.now();
        D.recAt = 0;
        D.progCt = null;
        D.stuckSince = 0;

        QSC.player.lock(video);
        QSC.player.setRate(video, rate);
        QSC.player.play(video);

        const dur = isFinite(video.duration) ? video.duration : 0;
        QSC.hud.msg(`播放中 0:00 / ${D.fmtMs(dur * 1000)}${rate > 1 ? ` · ${rate}×` : ''}`);
        D.vCounted = false;

        D.localMs = 0;
        D._beatAt = Date.now();
        D.detachBeat();
        D._beatCb = (now) => {
            if (st.active === false || D.leaving) return;
            const gap = now - D._beatAt;
            D._beatAt = now;

            const beatGap = now - (D.lastBeat || 0);
            D.lastBeat = now;
            if (beatGap > 90000) {
                const r = QSC.record.guard(st, D.vNodeId, '页面冻醒后补记账', true);
                QSC.player.play(video);
                QSC.hud.notice(
                    'warn',
                    '页面被冻住过',
                    `断档 ${Math.round(beatGap / 1000)} 秒 · ${r ? '已补记账' : '记账仍在'} · 已续播`,
                    { key: 'frozen-' + Math.round(now / 60000) },
                );
            }

            if (now - (D.recAt || 0) > 60000) {
                D.recAt = now;
                const r2 = QSC.record.guard(st, D.vNodeId);
                if (r2) {
                    const mins = r2.age >= 0 ? Math.round(r2.age / 60000) : 0;
                    QSC.hud.notice('gain', '记账断了 · 已补', mins > 0 ? `停了 ${mins} 分钟` : '重新开始记账', {
                        key: 'rec-' + D.recAt,
                    });
                }
            }

            if (!video.paused && !video.ended && gap > 0 && gap < 6000) D.localMs += gap * rate;
            if (!D.vCounted && isFinite(video.duration) && video.duration > 0) {
                D.vCounted = true;
                st.videoSecSum = Math.round((st.videoSecSum || 0) + video.duration);
                st.videoCount = (st.videoCount | 0) + 1;
                st.durs = st.durs && typeof st.durs === 'object' ? st.durs : {};
                if (D.vNodeId) st.durs[String(D.vNodeId)] = Math.round(video.duration);
                QSC.store.write(st);
            }
            if (isFinite(video.duration) && video.duration > 0) {
                D.vRatio = Math.min(1, video.currentTime / video.duration);
                if (now - (D.seenAt || 0) > 15000) {
                    D.seenAt = now;
                    D.noteRatio(st, D.vNodeId, D.vRatio);
                    QSC.store.write(st);
                }
            }
            if (now - (D.wdAt || 0) > 6000) {
                D.wdAt = now;
                if (QSC.driver.maybeFinish(st, '全部满分')) return;
                if (
                    (st.phase || 'study') === 'study' &&
                    (st.studyFull | 0) > 0 &&
                    (st.studyScore || 0) >= (st.studyFull | 0)
                ) {
                    const it = QSC.hud.items(st);
                    return D.goAfterStudy(st, it.study, it.ebook, it.quiz);
                }
            }

            const ct = video.currentTime;
            const prev = D.progCt;
            const moved = prev == null || Math.abs(ct - prev) > 0.05;
            D.progCt = ct;
            if (!video.paused && moved) {
                D.stuckSince = 0;
            } else if (!D.stuckSince) {
                D.stuckSince = now;
            }
            if (D.stuckSince && now - D.stuckSince > (video.paused ? 45000 : 90000)) {
                const why = video.paused ? '播放器一直没起来' : '进度不动了';
                D.stuckSince = 0;
                return D.healPage(st, D.vNodeId, why);
            }

            QSC.hud.tick(st, D.localMs, video);
        };
        QSC.vital.on(D._beatCb);

        video.addEventListener('play', () => {
            D._beatAt = Date.now();
        });

        video.addEventListener('ended', async () => {
            if (D.leaving || st.active === false) return;
            D.leaving = true;
            D.detachBeat();
            QSC.player.unlock();
            D.settle(st);
            QSC.hud.msg('播放完成 · 下一个');
            await D.wait(D.rand(2000, 3200), '播放完成 · 跳下一个');
            D.advance(st);
        });

        video.addEventListener('error', async () => {
            if (D.leaving || st.active === false) return;
            D.leaving = true;
            D.detachBeat();
            QSC.player.unlock();
            D.settle(st);
            QSC.hud.msg('视频加载失败 · 下一个');
            await D.wait(D.rand(5000, 6500), '视频加载失败 · 跳下一个');
            D.advance(st);
        });
    },

    detachBeat() {
        const D = QSC.driver;
        if (D._beatCb) {
            QSC.vital.off(D._beatCb);
            D._beatCb = null;
        }
    },

    settle(st) {
        const D = QSC.driver;
        if (!st || st.active === false) return st;
        if (D.vRatio >= 0 && D.vNodeId) D.noteRatio(st, D.vNodeId, D.vRatio);
        if (D.localMs > 0) {
            st.watchMs = Math.round((st.watchMs || 0) + D.localMs);
            D.localMs = 0;
        }
        QSC.store.write(st);
        return st;
    },

    advance(st) {
        const D = QSC.driver;
        if (!st || st.active === false) return;
        if (D.maybeFinish(st, '全部满分')) return;

        if (st.phase === 'ebook') return D.enterEbook(st, '课件学完 · 进入网络资料学习');
        if (st.phase === 'quiz') return D.enterQuiz(st, 'start', '课件学完 · 进入课程作业');

        let nextIndex = D.nextIndex(st);
        if (nextIndex < 0) {
            const live = D.aliveIndexes(st);
            if (!live.length) return D.fail(st, '本课程没有可播的视频课件（目录里都是文字章节或打不开的）');
            D.startPass2(st);
            nextIndex = st.index | 0;
        }

        if ((st.watchMs || 0) >= (st.thresholdMs || 0) && (st.loginGap | 0) > 0) {
            return D.punch(st, nextIndex);
        }

        const prev = st.index | 0;
        if ((st.pass | 0) !== 2 && nextIndex < prev) st.round = (st.round | 0) + 1;
        st.index = nextIndex;
        QSC.store.write(st);

        const node = st.nodes[nextIndex] || {};
        const alive = D.aliveIndexes(st);
        const ord = Math.max(0, alive.indexOf(nextIndex));
        const label =
            (st.pass | 0) === 2
                ? `复看轮 · 第 ${ord + 1}/${alive.length} 个`
                : `第 ${st.round | 0 || 1} 轮 · 第 ${ord + 1}/${alive.length} 个`;
        D.leave(D.showUrl(st, nextIndex), `${label} → ${node.name || node.id || ''}`);
    },

    punch(st, returnIndex) {
        const D = QSC.driver;
        st.watchMs = 0;
        st.thresholdMs = D.thresholdMs();
        st.punch = { pending: true, returnIndex, at: Date.now(), before: st.loginScore | 0 };
        QSC.store.write(st);
        QSC.hud.msg(`已累计 ${Math.round(st.thresholdMs / 60000)} 分钟 · 去打卡`);
        D.leave(D.punchUrl(st));
    },

    async doPunch(st) {
        const D = QSC.driver;
        const before = (st.punch && st.punch.before) | 0;
        QSC.hud.msg('打卡中 · 等待登录得分入账');

        let score = null;
        for (let i = 0; i < 4; i++) {
            await D.wait(D.rand(6000, 8000), '打卡中 · 等登录分入账');
            score = await D.readScore(st);
            if (st.active === false) return;
            if ((st.loginScore | 0) > before) break;
        }
        const got = (st.loginScore | 0) > before;
        st.punches = (st.punches | 0) + 1;
        const back = st.punch && st.punch.returnIndex ? st.punch.returnIndex | 0 : 0;
        st.punch.pending = false;
        st.punch.doneAt = Date.now();
        st.watchMs = 0;
        QSC.store.write(st);

        QSC.hud.sync(st, score);
        if (got) {
            QSC.hud.msg(`第 ${st.punches} 次打卡完成 · 登录分 ${st.loginScore}/${st.loginFull}`);
            QSC.hud.notice('gain', '打卡 +1', `登录分 ${st.loginScore}/${st.loginFull}`, { key: 'punch-' + st.punches });
        } else {
            QSC.hud.msg(`第 ${st.punches} 次打卡没入账 · 登录分还是 ${st.loginScore}/${st.loginFull}`);
            QSC.hud.notice('warn', '打卡没入账', '课程学习页打开了但没记登录分 · 先继续跑', { key: 'punch-miss-' + st.punches });
        }

        await D.wait(D.rand(1400, 2400), '打卡完成 · 回课件');
        D.leave(D.showUrl(st, back), '返回课件继续');
    },

    materialsUrl(st, cacheBust) {
        const ids = st.ids || {};
        const q = [
            `classId=${encodeURIComponent(ids.classId || '')}`,
            `courseId=${encodeURIComponent(ids.courseId || '')}`,
            `teachPlanId=${encodeURIComponent(ids.teachPlanId || '')}`,
            `periodId=${encodeURIComponent(ids.periodId || '')}`,
            'tabType=materials',
        ];
        if (cacheBust) q.push('_=' + Date.now());
        return `${QSC.driver.host()}/Student/Course/CourseStudy?${q.join('&')}`;
    },

    goAfterStudy(st, m, e, q) {
        const D = QSC.driver;
        if (!st || st.active === false) return;
        const needEbook = !!(e && e.full > 0 && e.gap > 0);
        const needQuiz = !!(q && q.full > 0 && q.gap > 0);
        if (!needEbook && !needQuiz) return D.finish(st, `课件学习已满分 ${m.score}/${m.full}`);

        const tag = needEbook ? '网络资料' : '课程作业';
        QSC.hud.msg(`课件学习已满分 ${m.score}/${m.full} · 立刻转${tag}`);
        QSC.hud.notice('done', '课件学习满分', `${m.score}/${m.full} · 转${tag}`, { key: 'study-done' });

        D.leaving = true;
        D.detachBeat();
        try {
            QSC.player.halt();
        } catch (err) {
        }
        try {
            D.settle(st);
        } catch (err) {
        }
        QSC.player.unlock();
        QSC.vital.stop();
        QSC.awake.stop();

        if (needEbook) return D.enterEbook(st, `课件学习满分 ${m.score}/${m.full} · 去网络资料`);
        return D.enterQuiz(st, 'start', `课件学习满分 ${m.score}/${m.full} · 去课程作业`);
    },

    enterEbook(st, note) {
        const D = QSC.driver;
        if (!st || st.active === false) return;
        st.phase = 'ebook';
        st.ebook = st.ebook || { state: 'idle', segs: 0, noGain: 0, popup: 'ok' };
        st.ebook.state = 'idle';
        st.punch = { pending: false, returnIndex: 0, at: 0 };
        st.watchMs = 0;
        QSC.store.write(st);
        D.leave(D.materialsUrl(st), note || '进入网络资料学习');
    },

    async bootMaterials() {
        const D = QSC.driver;
        const E = QSC.ebook;
        const st = QSC.store.read();
        if (!st || !st.active) return;
        const q = QSC.env.query(location.search);
        if (String(q.courseId || '') !== String(st.ids.courseId)) return;
        if (st.phase !== 'ebook') return; // 课件阶段路过资料页：不接管

        QSC.hud.mount();
        QSC.hud.sync(st, null);
        QSC.driver.live = st;
        QSC.awake.start();

        QSC.vital.start();
        E.track();

        const eb = (st.ebook = st.ebook || { state: 'idle', segs: 0, noGain: 0, popup: 'ok' });

        if (eb.state === 'reading' || eb.state === 'closing' || eb.state === 'opening') {
            eb.interrupted = (eb.interrupted | 0) + 1;
        }
        eb.state = 'idle';
        QSC.store.write(st);

        let score = null;
        for (let i = 0; i < 3; i++) {
            score = await D.readScore(st);
            if (score && score.ok) break;
            QSC.hud.msg(`成绩读取失败（第 ${i + 1} 次）${score && score.reason ? '：' + score.reason : ''}`, true);
            await D.sleep(2500);
            if (st.active === false) return;
        }
        if (!score || !score.ok) {
            const r = score ? score.reason : 'unknown';
            if (r === 'score-locked' || r === 'unauthorized') return D.fail(st, `成绩不可读：${r}`);
            QSC.hud.msg('成绩一直读不到 · 停在本页等手动处理', true);
            return;
        }
        if (st.active === false) return;
        QSC.hud.sync(st, score);

        const mE = QSC.planner.metric(score, 'ebook');
        if (!mE.trackable) return D.fail(st, '本课程没有网络资料学习分');
        if (mE.done) return D.afterEbook(st, score, mE);
        eb.score = mE.score;
        eb.gap = mE.gap;
        eb.full = mE.full;
        eb.need = E.needSegments(mE.gap);
        eb.needTotal = Math.max(eb.needTotal | 0, (eb.segs | 0) + eb.need);

        if (!eb.materialId) {
            QSC.hud.msg('读取网络资料清单…');
            const list = await QSC.ebook.list({ ids: st.ids });
            if (!list.ok) return D.fail(st, `网络资料清单读取失败：${list.reason || 'unknown'}`);
            const entry = QSC.ebook.pick(list.rows);
            if (!entry) return D.fail(st, '本课程没有可打开的网络资料');
            eb.materialId = entry.materialId;
            eb.resId = entry.resId;
            eb.title = entry.title;
        }
        QSC.store.write(st);

        QSC.hud.msg(
            `《${eb.title || '资料'}》 还差 ${mE.gap} 分 · 约 ${eb.need} 段（每段 5 分钟 2 分）`
        );
        await D.wait(D.rand(800, 1600), '准备打开资料…');
        D.openSegment(st);
    },

    async openSegment(st) {
        const D = QSC.driver;
        const E = QSC.ebook;
        const eb = st.ebook;
        if (!st || st.active === false || !eb) return;
        if (eb.state === 'opening' || eb.state === 'reading') return;

        eb.state = 'opening';
        eb.segStartedAt = Date.now();
        eb.segTargetMs = E.targetMs(eb.gap != null ? eb.gap : eb.full || 25);
        eb.scoreAtSegStart = eb.score != null ? eb.score : 0;
        QSC.store.write(st);
        QSC.hud.segment(st, 0, eb.segTargetMs, '打开资料…');

        const table = await E.ensureTable(8000);
        if (st.active === false) return;

        let handle;
        try {
            handle = await E.open(eb);
        } catch (e) {
            handle = { mode: 'windowless', win: null, error: e && e.message };
        }
        if (st.active === false) {
            try {
                E.end();
            } catch (e) {
            }
            return;
        }

        eb.mode = handle.mode;
        eb.popup = handle.mode === 'windowless' ? 'blocked' : 'ok';
        if (handle.url) eb.url = handle.url;
        eb.tableRow = table && table.ok ? 'ok' : 'missing';
        eb.state = 'reading';
        QSC.store.write(st);

        D.segHandle = handle;
        D.segStart = eb.segStartedAt;

        const label =
            handle.mode === 'native'
                ? '已打开资料（原生）'
                : handle.mode === 'manual'
                  ? '已打开资料（自开）'
                  : '窗口没打开 · 只记账（弹窗被拦）';
        const segDone = eb.segs | 0;
        const segTotal = segDone + (eb.need | 0);
        QSC.hud.msg(`第 ${segDone + 1}${segTotal ? '/' + segTotal : ''} 段 · ${label}`);

        const why = await D.waitSegment(st, handle);
        if (st.active === false) {
            try {
                if (handle && handle.mode !== 'windowless') E.closeWin(handle);
            } catch (e) {
            }
            return;
        }
        await D.closeSegment(st, why);
        if (st.active === false) return;
        await D.verifySegment(st);
    },

    waitSegment(st, handle) {
        const D = QSC.driver;
        const E = QSC.ebook;
        const eb = st.ebook;
        const start = D.segStart || Date.now();
        const target = eb.segTargetMs || 300000;

        return new Promise((resolve) => {
            let done = false;
            let wd = null;
            const stop = (why) => {
                if (done) return;
                done = true;
                if (wd) clearInterval(wd);
                QSC.vital.off(beat);
                resolve(why);
            };
            const beat = () => {
                if (st.active === false) return stop('stopped');
                const now = Date.now();
                if (now - (D.wdAt || 0) > 6000) {
                    D.wdAt = now;
                    if (QSC.driver.maybeFinish(st, '全部满分')) return stop('finished');
                }
                const elapsed = now - start;
                QSC.hud.segment(st, elapsed, target, null);
                if (eb.state === 'reading') E.poke(st);
                if (handle && handle.mode !== 'windowless' && elapsed > 5000 && E.closed(handle)) {
                    return stop('window-closed');
                }
                if (elapsed >= target) return stop('timeout');
            };
            wd = setInterval(() => {
                if (st.active === false) stop('stopped');
            }, 1000);
            QSC.vital.start();
            QSC.vital.on(beat);
            beat();
        });
    },

    async closeSegment(st, why) {
        const D = QSC.driver;
        const E = QSC.ebook;
        const eb = st.ebook;
        eb.state = 'closing';
        eb.closeReason = why;
        if (why === 'window-closed') {
            QSC.hud.notice('warn', '资料窗口被关掉', '本段可能白跑 · 继续下一段', { key: 'win-' + (eb.segs | 0) });
        }
        QSC.store.write(st);
        QSC.hud.segment(st, eb.segTargetMs, eb.segTargetMs, '结算中…');

        const h = D.segHandle;
        if (h && h.mode !== 'windowless') {
            QSC.ebook.closeWin(h);
            await D.sleep(E.POLICY.CLOSE_CONFIRM_MS);
        }
        const alive = E.alive();
        if (alive !== false) E.end();
        D.segHandle = null;
        eb.net = E.netStats();
        QSC.store.write(st);

        await D.wait(D.rand(2000, 3000), '结算本段…');
    },

    ebookOverrun(eb) {
        const E = QSC.ebook;
        const extra = (E && E.POLICY ? E.POLICY.MAX_EXTRA_SEGS : 3) | 0;
        return ((eb && eb.segs) | 0) > (((eb && eb.needTotal) | 0) + extra);
    },

    async verifySegment(st) {
        const D = QSC.driver;
        const E = QSC.ebook;
        const eb = st.ebook;
        const before = eb.scoreAtSegStart || 0;
        eb.state = 'verifying';
        eb.lastSegMs = D.segStart ? Date.now() - D.segStart : 0;
        QSC.store.write(st);

        let score = null;
        for (let i = 0; i < 3; i++) {
            score = await D.readScore(st);
            if (score && score.ok) break;
            await D.sleep(900);
            if (st.active === false) return;
        }

        if (!score || !score.ok) {
            eb.noGain = (eb.noGain | 0) + 1;
            QSC.store.write(st);
            QSC.hud.msg(`本段结束 · 分数没读到（${score ? score.reason : 'unknown'}）`, true);
            if (eb.noGain >= E.POLICY.MAX_NO_GAIN) return D.fail(st, `连续 ${eb.noGain} 段拿不到成绩`);

            return D.nextSegment(st);
        }
        if (st.active === false) return;

        const m = QSC.planner.metric(score, 'ebook');
        eb.score = m.score;
        eb.gap = m.gap;
        eb.need = E.needSegments(m.gap);
        const delta = Math.round(((m.score || 0) - before) * 10) / 10;
        eb.lastDelta = delta;

        if (delta > 0) {
            eb.segs = (eb.segs | 0) + 1;
            eb.noGain = 0;
        } else {
            eb.noGain = (eb.noGain | 0) + 1;
        }
        QSC.store.write(st);
        QSC.hud.sync(st, score);

        if (m.trackable && m.done) return D.afterEbook(st, score, m);
        if (eb.noGain >= E.POLICY.MAX_NO_GAIN) return D.fail(st, `连续 ${eb.noGain} 段分数未增长`);
        if (D.ebookOverrun(eb)) {
            return D.fail(st, `已跑 ${eb.segs} 段（预计 ${eb.needTotal | 0} 段）仍有 ${m.gap} 分缺口`);
        }

        QSC.hud.msg(`第 ${eb.segs} 段完成 · 资料 ${m.score}/${m.full}（本段 +${delta}）`);
        if (delta > 0) {
            QSC.hud.notice('gain', `资料 +${Math.round(delta * 10) / 10}`, `${m.score}/${m.full} · 第 ${eb.segs} 段`, {
                key: 'ebook-' + m.score,
            });
        }
        D.nextSegment(st);
    },

    nextSegment(st) {
        const D = QSC.driver;
        const eb = st.ebook;
        if (!st || st.active === false || !eb) return;
        eb.state = 'idle';
        QSC.store.write(st);

        if ((st.loginGap | 0) > 0) {
            QSC.hud.msg(`登录分还差 ${st.loginGap} · 重载补一次`);
            D.leave(D.materialsUrl(st, true), '重载补登录分');
            return;
        }
        D.wait(D.rand(1500, 2600), '准备下一段…').then(() => {
            if (st.active === false) return;
            D.openSegment(st);
        });
    },

    fail(st, reason) {
        st.active = false;
        st.note = reason;
        st.stoppedAt = Date.now();
        if (st.ebook && st.phase !== 'quiz') {
            st.ebook.state = 'failed';
            st.ebook.failReason = reason;
            st.ebook.failedAt = Date.now();
        }
        if (st.quiz) {
            st.quiz.failReason = reason;
            st.quiz.waitUntil = 0;
        }
        QSC.store.write(st);
        QSC.driver.live = null;
        QSC.vital.stop();
        QSC.awake.stop();
        QSC.hud.done('已停止：' + reason);
        QSC.hud.notice('warn', '任务停止', reason, { key: 'fail-' + reason });
    },

    afterEbook(st, score, mE) {
        const D = QSC.driver;
        const q = QSC.planner.metric(score, 'quiz');
        const note = `网络资料已满分 ${mE.score}/${mE.full}`;
        QSC.hud.notice('done', '网络资料满分', `${mE.score}/${mE.full}`, { key: 'ebook-done' });
        if (q.trackable && !q.done) {
            QSC.hud.msg(`${note} · 转课程作业（还差 ${q.gap} 分）`);
            return D.enterQuiz(st, 'start', `${note} · 转课程作业`);
        }
        return D.finish(st, note);
    },

    async hold(st, ms, label) {
        const D = QSC.driver;
        const qz = st.quiz;
        if (!qz) return false;
        qz.waitUntil = Date.now() + ms;
        qz.waitedAt = Date.now();
        QSC.store.write(st);
        await D.wait(ms, label || '等待中');
        qz.waitUntil = 0;
        QSC.store.write(st);
        return st.active !== false;
    },

    async holdUntil(st, label) {
        const D = QSC.driver;
        const qz = st.quiz;
        if (!qz || !qz.waitUntil) return st.active !== false;
        const ms = Math.max(0, qz.waitUntil - Date.now());
        await D.wait(ms, label || '等待中');
        qz.waitUntil = 0;
        QSC.store.write(st);
        return st.active !== false;
    },

    async enterQuiz(st, kind, note) {
        const D = QSC.driver;
        const Q = QSC.quiz;
        if (!st || st.active === false) return;
        const qz = (st.quiz = st.quiz || QSC.store.emptyQuiz());

        st.phase = 'quiz';
        st.punch = { pending: false, returnIndex: 0, at: 0 };
        QSC.store.write(st);
        QSC.hud.mount();
        QSC.hud.sync(st, null);
        QSC.driver.live = st;
        QSC.awake.start();
        QSC.vital.start();
        if (note) QSC.hud.msg(note);

        if (qz.current && qz.waitUntil > Date.now()) {
            const left = await D.holdUntil(st, '等待开始作答');
            if (!left) return;
            return D.leave(Q.paperUrl(qz.current.quizId), `进入作业：${qz.current.title}`);
        }

        const score = D.score || QSC.app.score;
        const mQ = QSC.planner.metric(score, 'quiz');
        if (mQ.trackable && mQ.done) {
            qz.score = mQ.score;
            qz.full = mQ.full;
            qz.gap = mQ.gap;
            qz.trackable = true;
            const l2 = await Q.list({ ids: st.ids });
            if (l2.ok) {
                const rows = l2.rows || [];
                qz.total = l2.total | 0 || qz.total;
                qz.done = rows.filter((r) => r && Q.isDone(r.status)).length;
                if (!qz.lastSubmit || qz.lastSubmit.pending) {
                    const doneRows = rows.filter((r) => r && Q.isDone(r.status));
                    const hit = qz.lastSubmit
                        ? rows.find((r) => r && String(r.exerciseId) === String(qz.lastSubmit.quizId))
                        : doneRows.sort((a, b) => (b.submitTime | 0) - (a.submitTime | 0))[0];
                    if (hit) {
                        qz.lastSubmit = {
                            quizId: hit.exerciseId,
                            title: hit.exerciseName,
                            score: hit.takenScore,
                            at: hit.submitTime || Date.now(),
                            pending: false,
                        };
                    }
                }
            }
            QSC.store.write(st);
            return D.finish(st, `课程作业已满分 ${mQ.score}/${mQ.full}`);
        }

        QSC.hud.msg('读取作业清单…');
        const list = await Q.list({ ids: st.ids });
        if (!list.ok) return D.fail(st, `作业清单读取失败：${list.reason}`);
        if (st.active === false) return;

        qz.total = list.total | 0;
        qz.done = (list.rows || []).filter((r) => r && Q.isDone(r.status)).length;
        qz.score = mQ.trackable ? mQ.score : qz.score;
        qz.full = mQ.trackable ? mQ.full : qz.full;
        qz.gap = mQ.trackable ? mQ.gap : qz.gap;
        QSC.store.write(st);

        const entry = Q.pick(list.rows);
        if (!entry) {
            if (mQ.trackable && mQ.done) return D.finish(st, `课程作业已满分 ${mQ.score}/${mQ.full}`);
            return D.finish(st, '没有待提交的作业（可能已全部提交）');
        }

        qz.attempts = qz.attempts || {};
        const n = (qz.attempts[entry.quizId] | 0) + 1;
        qz.attempts[entry.quizId] = n;
        if (n > Q.POLICY.MAX_ATTEMPTS) {
            return D.fail(st, `《${entry.title}》已尝试 ${n - 1} 次仍未交成`);
        }

        qz.current = { quizId: entry.quizId, title: entry.title, status: entry.status, openedAt: 0 };
        QSC.store.write(st);

        const label = `第 ${(qz.done | 0) + 1}/${qz.total || '?'} 份：${entry.title}`;
        QSC.hud.msg(`${label} · 等待 ${Q.delayText()}后开考`);
        const ok = await D.hold(st, Q.delayMs(kind), `等待开始作答`);
        if (!ok) return;
        D.leave(Q.paperUrl(entry.quizId), `进入作业：${entry.title}`);
    },

    async resumeQuiz(st) {
        const D = QSC.driver;
        if (!st || st.active === false) return;
        QSC.hud.mount();
        QSC.driver.live = st;
        QSC.awake.start();
        QSC.hud.sync(st, null);

        if (!D.score) {
            const s = await D.readScore(st);
            if (st.active === false) return;
            if (!s || !s.ok) {
                QSC.hud.msg('成绩读不到 · 稍后重试', true);
                await D.sleep(2500);
                if (st.active === false) return;
            }
        }

        const qz = (st.quiz = st.quiz || QSC.store.emptyQuiz());
        if (qz.lastSubmit && Date.now() - (qz.lastSubmit.at || 0) < 60000) {
            QSC.hud.msg(`上一份已交：${qz.lastSubmit.score} 分`);
            await D.wait(D.rand(2000, 3200), '核对上一份成绩…');
            if (st.active === false) return;
        }
        const kind = (qz.done | 0) > 0 ? 'switch' : 'start';
        return D.enterQuiz(st, kind, null);
    },

    async bootQuiz() {
        const D = QSC.driver;
        const Q = QSC.quiz;
        const st = QSC.store.read();
        if (!st || !st.active) return;
        if (st.phase !== 'quiz') return; // 不是作业阶段：路过不接管

        const q = QSC.env.query(location.search);
        const quizId = q.quizId;
        if (!quizId) return;
        const qz = (st.quiz = st.quiz || QSC.store.emptyQuiz());

        QSC.hud.mount();
        QSC.hud.sync(st, null);
        QSC.driver.live = st;
        QSC.awake.start();
        QSC.vital.start();

        if (!qz.current || String(qz.current.quizId) !== String(quizId)) {
            qz.current = { quizId, title: qz.current ? qz.current.title : '', status: 0, openedAt: 0 };
            QSC.store.write(st);
        }

        if (qz.waitUntil && Date.now() < qz.waitUntil) {
            const ok = await D.holdUntil(st, '等待开始作答');
            if (!ok) return;
        }

        const ready = await QSC.app.waitFor(() => Q.ready(), 20000);
        if (st.active === false) return;
        if (!ready) {
            QSC.hud.msg('答题页没有渲染出题目 · 10 秒后重试', true);
            await D.wait(10000, '答题页没渲染出题目 · 10 秒后重载');
            if (st.active === false) return;
            return D.leave(Q.paperUrl(quizId), '重载答题页');
        }

        QSC.hud.msg('读取试卷与答案…');
        const detail = await Q.detail(quizId);
        if (st.active === false) return;
        if (!detail.ok) return D.fail(st, `试卷读取失败：${detail.reason}`);

        if (Q.isDone(detail.userStatus)) {
            qz.current = null;
            QSC.store.write(st);
            QSC.hud.msg('这份已经交过了 · 返回课程页');
            await D.wait(D.rand(1600, 2600), '这份已交过 · 回课程页');
            return D.leave(D.studyUrl(st), '已提交过 · 回课程页');
        }

        const plans = Q.answers(detail);
        const blockers = Q.blockers(detail, plans);
        if (blockers.length) {
            const why = blockers.join('；');
            qz.current = null;
            qz.failReason = why;
            QSC.store.write(st);
            QSC.hud.msg(`跳过这份：${why}`, true);
            await D.wait(D.rand(2200, 3400), '跳过这份 · 回课程页');
            return D.leave(D.studyUrl(st), '跳过：' + why);
        }

        qz.current.openedAt = Date.now();
        qz.current.qCount = plans.length;
        qz.current.title = detail.title || qz.current.title;
        QSC.store.write(st);

        const scorable = (detail.totalScore || 0) > 0 ? detail.totalScore : 100;
        QSC.hud.msg(`《${qz.current.title || '作业'}》 ${plans.length} 题 / ${scorable} 分 · 开始作答`);

        const answered = await D.answerAll(st, plans);
        if (st.active === false) return;
        if (!answered.ok) return D.fail(st, answered.reason);

        let card = Q.answered();
        if (card.total && card.answered < card.total) {
            QSC.hud.msg(`答题卡 ${card.answered}/${card.total} · 补答一轮`, true);
            await D.answerAll(st, plans, true);
            if (st.active === false) return;
            card = Q.answered();
            if (card.total && card.answered < card.total) {
                return D.fail(st, `答题卡未答满 ${card.answered}/${card.total}，未交卷`);
            }
        }

        return D.submitPaper(st, quizId);
    },

    async answerAll(st, plans, silent) {
        const D = QSC.driver;
        const Q = QSC.quiz;
        const total = plans.length;
        let filled = 0;
        for (let i = 0; i < total; i++) {
            if (st.active === false) return { ok: false, reason: 'stopped' };
            const p = plans[i];
            const sel = Q.selectAnswer(p.questionId, p.letters);
            if (!sel.ok) {
                let moved = 0;
                while (moved < total && !Q.selectAnswer(p.questionId, p.letters).ok) {
                    if (!Q.next()) break;
                    moved += 1;
                }
                if (!Q.selectAnswer(p.questionId, p.letters).ok) {
                    return { ok: false, reason: `第 ${i + 1} 题找不到选项` };
                }
            }
            filled += 1;

            const tag = p.typeDesc || '题目';
            const wait = silent ? 600 : Q.perQuestionMs();
            await D.wait(wait, '', (el) => {
                const left = Math.max(0, wait - el);
                QSC.hud.quizAnswer(
                    st,
                    i + 1,
                    total,
                    `作答 ${i + 1}/${total} · ${tag} ${p.letters.join('')} · 本题 ${Math.ceil(left / 1000)}s`
                );
            });
            if (st.active === false) return { ok: false, reason: 'stopped' };

            if (i < total - 1) Q.next();
        }
        QSC.hud.quizAnswer(st, total, total, `已作答 ${filled}/${total} 题`);
        return { ok: true, filled };
    },

    async submitPaper(st, quizId) {
        const D = QSC.driver;
        const Q = QSC.quiz;
        const qz = st.quiz;

        QSC.hud.msg('交卷…');
        const sub = await Q.submit(false);
        if (!sub.ok) return D.fail(st, '找不到交卷按钮');
        if (!sub.confirmed || !sub.el) return D.fail(st, '没等到交卷确认框');

        await D.sleep(D.rand(700, 1600));
        sub.el.click();

        qz.submitted = (qz.submitted || []).concat([quizId]);
        qz.lastSubmit = {
            quizId,
            title: (qz.current && qz.current.title) || '',
            score: null,
            pending: true,
            at: Date.now(),
        };
        qz.current = null;
        qz.waitUntil = 0;
        QSC.store.write(st);

        QSC.hud.msg('已点确认提交 · 等待回执…');

        const t0 = Date.now();
        let last = null;
        while (Date.now() - t0 < Q.POLICY.VERIFY_TIMEOUT_MS) {
            if (st.active === false) return;
            await D.wait(
                1200,
                '等待交卷回执…',
                () => {
                    QSC.hud.quizWait(
                        st,
                        Date.now() - t0,
                        Q.POLICY.VERIFY_TIMEOUT_MS,
                        '等待交卷回执…'
                    );
                }
            );
            const d = await Q.detail(quizId);
            if (d.ok && Q.isDone(d.userStatus)) {
                last = d;
                break;
            }
        }
        if (!last) {
            QSC.hud.msg('回执没等到 · 回课程页核对', true);
            await D.wait(D.rand(1200, 2000), '回执未确认 · 回课程页核对');
            return D.leave(D.studyUrl(st), '回执未确认 · 回课程页核对');
        }

        qz.current = null;
        qz.waitUntil = 0;
        qz.done = (qz.done | 0) + 1;
        if ((qz.submitted || []).indexOf(quizId) < 0) qz.submitted = (qz.submitted || []).concat([quizId]);
        qz.lastSubmit = {
            quizId,
            title: last.title,
            score: last.userScore,
            objective: last.objectiveScore,
            correct: last.objectiveCorrect,
            at: Date.now(),
            pending: false,
        };
        qz.failReason = '';
        QSC.store.write(st);

        QSC.hud.msg(`交卷完成 · ${last.userScore == null ? '—' : last.userScore} 分`);
        QSC.hud.notice('gain', '作业已交', `${last.title || ''} · ${last.userScore == null ? '—' : last.userScore} 分`, {
            key: 'quiz-' + quizId,
        });
        await D.wait(D.rand(2400, 3600), '交卷完成 · 回课程页核对');
        if (st.active === false) return;
        return D.leave(D.studyUrl(st), '交卷完成 · 回课程页核对成绩');
    },

};

/* ===== src/ui/styles.js ===== */
var QSC = (window.QSC = window.QSC || {});

QSC.css = `
:host {
    --board: #16211D;
    --ink: #E9EDE4;
    --ink-dim: rgba(233, 237, 228, .55);
    --ink-faint: rgba(233, 237, 228, .3);
    --chalk-y: #E6C36A;
    --chalk-g: #8FD3A8;
    --chalk-r: #EBA294;
    --chalk-b: #9DC4E4;
    --chalk-p: #C3A6D8;
    --rule: rgba(233, 237, 228, .12);
    --mono: ui-monospace, "SF Mono", Menlo, Consolas, monospace;

    position: fixed;
    right: 26px;
    bottom: 96px;
    z-index: 2147483647;
    font-family: -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif;
    color: var(--ink);
    -webkit-font-smoothing: antialiased;
}

* { box-sizing: border-box; margin: 0; padding: 0; }

button {
    font: inherit;
    color: inherit;
    background: none;
    border: 0;
    cursor: pointer;
}

button:focus-visible {
    outline: 1px solid rgba(230, 195, 106, .75);
    outline-offset: 2px;
}

@media (prefers-reduced-motion: reduce) {
    .board { animation: none; }
    .seg > span > i { transition: none; }
    .mod-bar > i { transition: none; }
}

.board {
    width: 360px;
    max-height: min(720px, 82vh);
    display: flex;
    flex-direction: column;
    background:
        radial-gradient(120% 80% at 15% 0%, rgba(255,255,255,.035), transparent 60%),
        var(--board);
    border: 1px solid rgba(233, 237, 228, .16);
    border-radius: 3px;
    box-shadow:
        0 18px 48px rgba(0, 0, 0, .48),
        0 2px 0 rgba(255, 255, 255, .04) inset;
    overflow: hidden;
    position: relative;
    animation: qs-in .22s ease-out;
}

.board::before {
    content: "";
    position: absolute;
    inset: 0 0 auto 0;
    height: 1px;
    background: linear-gradient(90deg, transparent, rgba(230, 195, 106, .5), transparent);
}

@keyframes qs-in {
    from { opacity: 0; transform: translateY(8px) scale(.98); }
    to   { opacity: 1; transform: none; }
}

.hd {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    padding: 14px 14px 10px;
    border-bottom: 1px dashed var(--rule);
}

.titles { flex: 1; min-width: 0; }

.course {
    font-family: "Kaiti SC", KaiTi, STKaiti, "楷体", "KaiTi_GB2312", "SimSun", "宋体", Georgia, serif;
    font-size: 18px;
    line-height: 1.3;
    letter-spacing: .02em;
    color: var(--ink);
    word-break: break-all;
}

.meta {
    margin-top: 6px;
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 11px;
    color: var(--ink-dim);
}

.chip {
    padding: 1px 7px;
    border-radius: 999px;
    border: 1px solid currentColor;
    font-size: 10px;
    line-height: 1.6;
    letter-spacing: .04em;
}
.chip[data-s="在修"]     { color: var(--chalk-y); }
.chip[data-s="已通过"]   { color: var(--chalk-g); }
.chip[data-s="未修"]     { color: var(--ink-faint); }
.chip[data-s="已完成"]   { color: var(--chalk-b); }

.sep { color: var(--ink-faint); }

.acts { display: flex; gap: 2px; flex-shrink: 0; }
.acts button {
    width: 22px; height: 22px;
    border-radius: 3px;
    color: var(--ink-dim);
    font-size: 14px;
    line-height: 1;
    display: grid;
    place-items: center;
    transition: background .15s, color .15s;
}
.acts button:hover { background: rgba(233, 237, 228, .1); color: var(--ink); }
.acts button[data-act="close"]:hover { background: rgba(235, 162, 148, .18); color: var(--chalk-r); }

.scores {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    padding: 12px 14px;
    gap: 1px;
    background: var(--rule);
    border-bottom: 1px solid var(--rule);
}
.sc {
    background: var(--board);
    padding: 6px 2px;
    text-align: center;
}
.sc b {
    display: block;
    font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
    font-size: 26px;
    font-weight: 600;
    line-height: 1.1;
    color: var(--chalk-y);
    font-variant-numeric: tabular-nums;
}
.sc:nth-child(2) b { color: var(--chalk-g); }
.sc:nth-child(3) b { color: var(--chalk-b); }
.sc b[data-empty="1"] { color: var(--ink-faint); font-size: 20px; }
.sc span {
    display: block;
    margin-top: 3px;
    font-size: 10px;
    letter-spacing: .12em;
    color: var(--ink-dim);
}

.sec { padding: 10px 14px; }
.sec + .sec { border-top: 1px dashed var(--rule); }

.sec-grow {
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
    padding-bottom: 6px;
}

.sec-title {
    font-size: 10px;
    letter-spacing: .16em;
    color: var(--ink-faint);
    text-transform: uppercase;
    margin-bottom: 7px;
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
}
.sec-title::after {
    content: "";
    flex: 1;
    height: 1px;
    background: var(--rule);
}

.ids { display: grid; grid-template-columns: 1fr 1fr; gap: 5px 10px; }
.id-row {
    display: flex;
    align-items: baseline;
    gap: 6px;
    font-size: 11px;
    cursor: pointer;
    border-radius: 2px;
    padding: 1px 3px;
    margin: -1px -3px;
    transition: background .15s;
}
.id-row:hover { background: rgba(233, 237, 228, .07); }
.id-row i {
    font-style: normal;
    color: var(--ink-dim);
    flex-shrink: 0;
}
.id-row em {
    font-style: normal;
    font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
    color: var(--chalk-y);
    font-variant-numeric: tabular-nums;
    margin-left: auto;
}
.id-row[data-copied="1"] em { color: var(--chalk-g); }

.mods {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    padding-right: 2px;
    scrollbar-width: thin;
    scrollbar-color: rgba(233,237,228,.2) transparent;
}
.mods::-webkit-scrollbar { width: 5px; }
.mods::-webkit-scrollbar-thumb { background: rgba(233,237,228,.2); border-radius: 3px; }

.mod {
    display: grid;
    grid-template-columns: 1fr auto auto;
    align-items: center;
    gap: 8px;
    padding: 4px 0;
    font-size: 12px;
}
.mod-name { color: var(--ink); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mod-bar {
    width: 54px;
    height: 3px;
    border-radius: 2px;
    background: rgba(233, 237, 228, .13);
    overflow: hidden;
    align-self: center;
}
.mod-bar > i {
    display: block;
    height: 100%;
    background: var(--chalk-g);
    border-radius: 2px;
    transition: width .5s ease;
}
.mod[data-state="part"] .mod-bar > i { background: var(--chalk-y); }
.mod[data-state="zero"] .mod-bar > i { background: rgba(235, 162, 148, .8); }
.mod-score {
    font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
    font-size: 11px;
    color: var(--ink-dim);
    font-variant-numeric: tabular-nums;
    min-width: 52px;
    text-align: right;
}
.mod-score b { color: var(--ink); font-weight: 600; }

.cta { padding: 10px 14px 2px; }

.cta button {
    width: 100%;
    height: 36px;
    border-radius: 3px;
    border: 1px solid rgba(230, 195, 106, .5);
    background: rgba(230, 195, 106, .07);
    color: var(--chalk-y);
    font-size: 13px;
    letter-spacing: .2em;
    text-indent: .2em;
    transition: background .16s, border-color .16s;
}
.cta button:hover {
    background: rgba(230, 195, 106, .18);
    border-color: var(--chalk-y);
}
.cta button:active { transform: translateY(1px); }
.cta button[data-busy="1"] { opacity: .55; pointer-events: none; }

.plan { background: rgba(255, 255, 255, .015); }

.plan-list {
    list-style: none;
    display: flex;
    flex-direction: column;
}

.plan-list li {
    display: grid;
    grid-template-columns: 14px 1fr auto;
    gap: 8px;
    align-items: start;
    padding: 7px 0;
    border-bottom: 1px dashed rgba(233, 237, 228, .08);
}
.plan-list li:last-child { border-bottom: 0; padding-bottom: 2px; }

.plan-idx {
    font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
    font-size: 10px;
    line-height: 16px;
    text-align: right;
    color: var(--ink-faint);
}

.plan-body b {
    display: block;
    font-size: 12px;
    font-weight: 500;
    line-height: 16px;
    color: var(--ink);
}
.plan-body small {
    display: block;
    margin-top: 2px;
    font-size: 10px;
    line-height: 1.4;
    color: var(--ink-dim);
}

.plan-sub {
    margin-top: 5px;
    padding-left: 7px;
    border-left: 1px solid rgba(230, 195, 106, .45);
    font-size: 10px;
    line-height: 1.5;
    color: var(--chalk-y);
}

.plan-tag {
    font-size: 9px;
    letter-spacing: .08em;
    color: var(--ink-faint);
    border: 1px solid var(--rule);
    border-radius: 2px;
    padding: 1px 5px;
    white-space: nowrap;
}

.plan-tag[data-run="1"] {
    color: var(--chalk-g);
    border-color: rgba(143, 211, 168, .45);
}

.plan-empty {
    font-size: 11px;
    line-height: 1.5;
    color: var(--ink-faint);
}

.plan-foot {
    margin-top: 8px;
    font-size: 9px;
    letter-spacing: .1em;
    color: var(--ink-faint);
}

.ft {
    padding: 8px 14px 11px;
    border-top: 1px dashed var(--rule);
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 10px;
    color: var(--ink-faint);
}
.ft .dot { width: 5px; height: 5px; border-radius: 50%; background: var(--chalk-g); }
.ft .dot[data-err="1"] { background: var(--chalk-r); }
.ft .dot[data-idle="1"] { background: var(--ink-faint); }
.ft .dot[data-busy="1"] { background: var(--chalk-y); animation: qs-pulse 1s infinite; }
@keyframes qs-pulse { 50% { opacity: .3; } }
.ft .grow { flex: 1; }
.ft button {
    color: var(--chalk-y);
    font-size: 10px;
    letter-spacing: .08em;
    padding: 2px 6px;
    border-radius: 2px;
}
.ft button:hover { background: rgba(230, 195, 106, .14); }

.ball {
    display: none;
    width: 60px;
    height: 60px;
    border-radius: 50%;
    background: var(--board);
    border: 1px solid rgba(233, 237, 228, .2);
    box-shadow: 0 10px 28px rgba(0, 0, 0, .45);
    place-items: center;
    cursor: pointer;
    transition: transform .2s;
}
.ball:hover { transform: scale(1.06); }
.ball b {
    font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
    font-size: 20px;
    font-weight: 600;
    color: var(--chalk-y);
    font-variant-numeric: tabular-nums;
}
.ball u {
    display: block;
    font-size: 8px;
    letter-spacing: .1em;
    color: var(--ink-dim);
    text-decoration: none;
    text-align: center;
    margin-top: -1px;
}

.tab {
    display: none;
    width: 22px;
    height: 22px;
    border-radius: 50%;
    background: var(--chalk-y);
    box-shadow: 0 4px 14px rgba(0, 0, 0, .4);
    cursor: pointer;
}

.board[data-state="collapsed"], .board[data-state="closed"],
.ball[data-state="expanded"], .ball[data-state="closed"],
.tab[data-state="expanded"], .tab[data-state="collapsed"] { display: none; }

.ball[data-state="collapsed"] { display: grid; }
.tab[data-state="closed"] { display: block; }

.fail {
    padding: 18px 14px;
    font-size: 12px;
    color: var(--chalk-r);
    line-height: 1.6;
}
.fail small { display: block; color: var(--ink-faint); margin-top: 6px; font-size: 10px; }

.notice {
    width: 300px;
    display: flex;
    gap: 10px;
    padding: 12px 13px;
    background: var(--board);
    border: 1px solid rgba(235, 162, 148, .45);
    border-radius: 3px;
    box-shadow: 0 14px 36px rgba(0, 0, 0, .45);
    animation: qs-in .22s ease-out;
}
.notice > i {
    flex: 0 0 auto;
    width: 18px;
    height: 18px;
    margin-top: 1px;
    border-radius: 50%;
    display: grid;
    place-items: center;
    font-style: normal;
    font-size: 11px;
    font-weight: 700;
    color: var(--board);
    background: var(--chalk-r);
}
.notice-body { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.notice-body b {
    font-family: "Kaiti SC", KaiTi, STKaiti, "楷体", "SimSun", "宋体", Georgia, serif;
    font-size: 13px;
    font-weight: 600;
    letter-spacing: .02em;
    color: var(--chalk-r);
}
.notice-body span { font-size: 11px; line-height: 1.6; color: var(--ink-dim); }

.ov-intro {
    padding: 12px 14px 6px;
    font-size: 11px;
    line-height: 1.7;
    color: var(--ink-dim);
}
.ov-intro .dot {
    display: inline-block;
    width: 5px;
    height: 5px;
    border-radius: 50%;
    background: var(--chalk-y);
    animation: qs-pulse 1s infinite;
    vertical-align: middle;
}

.ov-sum {
    padding: 9px 14px;
    border-bottom: 1px dashed var(--rule);
    font-size: 11px;
    line-height: 1.6;
    color: var(--ink-dim);
}
.ov-sum b {
    font-family: var(--mono);
    color: var(--ink);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
}
.ov-sep { color: var(--ink-faint); padding: 0 5px; }

.ov-body {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    scrollbar-width: thin;
    scrollbar-color: rgba(233, 237, 228, .2) transparent;
}
.ov-body::-webkit-scrollbar { width: 5px; }
.ov-body::-webkit-scrollbar-thumb { background: rgba(233, 237, 228, .2); border-radius: 3px; }

.ov-sec { padding: 11px 14px 12px; }
.ov-sec + .ov-sec { border-top: 1px dashed var(--rule); }
.ov-sec .sec-title em {
    font-style: normal;
    letter-spacing: .04em;
    text-transform: none;
    color: var(--chalk-b);
}
.ov-empty,
.ov-note {
    font-size: 11px;
    line-height: 1.6;
    color: var(--ink-faint);
    padding: 2px 0;
}

.ov-toggle {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    text-align: left;
    margin-bottom: 2px;
}
.ov-toggle .sec-title { flex: 1 1 auto; margin-bottom: 0; }
.ov-toggle:hover .sec-title { color: var(--ink-dim); }
.ov-toggle .reg-caret { flex: 0 0 auto; }

.crs-sub .go {
    flex: 0 0 auto;
    height: 19px;
    padding: 0 7px;
    border-radius: 2px;
    border: 1px solid rgba(230, 195, 106, .45);
    background: rgba(230, 195, 106, .06);
    color: var(--chalk-y);
    font-size: 10px;
    line-height: 17px;
    letter-spacing: .04em;
    white-space: nowrap;
    transition: background .15s, border-color .15s;
}
.crs-sub .go:hover { background: rgba(230, 195, 106, .2); border-color: var(--chalk-y); }
.crs-sub .go:active { transform: translateY(1px); }

.crs { padding: 6px 0 7px; }
.crs + .crs { border-top: 1px solid rgba(233, 237, 228, .06); }

.crs-hd { display: flex; align-items: baseline; gap: 8px; }
.crs-name {
    flex: 1 1 auto;
    min-width: 0;
    font-size: 12px;
    color: var(--ink);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.crs-total {
    font-family: var(--mono);
    font-size: 15px;
    font-weight: 600;
    line-height: 1;
    font-variant-numeric: tabular-nums;
}
.crs[data-state="open"] .crs-total { color: var(--chalk-b); }
.crs[data-state="done"] .crs-total { color: var(--chalk-g); }
.crs[data-state="todo"] .crs-total { color: rgba(233, 237, 228, .5); }

.seg {
    display: flex;
    gap: 1px;
    height: 7px;
    margin: 7px 0 6px;
    border-radius: 1px;
    overflow: hidden;
}
.seg > span {
    position: relative;
    flex-basis: 0;
    background: rgba(0, 0, 0, .3);
}
.seg > span > i {
    display: block;
    height: 100%;
    width: 0;
    transition: width .45s ease;
}
.seg > span[data-i="0"] > i { background: var(--chalk-b); }
.seg > span[data-i="1"] > i { background: var(--chalk-g); }
.seg > span[data-i="2"] > i { background: var(--chalk-y); }
.seg > span[data-i="3"] > i { background: var(--chalk-p); }
.seg > span[data-st="zero"] { background: rgba(235, 162, 148, .16); }
.seg > span[data-st="part"] {
    background-color: rgba(0, 0, 0, .3);
    background-image: repeating-linear-gradient(45deg, rgba(230, 195, 106, .3) 0 3px, transparent 3px 6px);
}
.seg-std { opacity: .82; }
.seg-std > span { background: rgba(0, 0, 0, .34); }
.seg-std > span[data-st="zero"] { background: rgba(235, 162, 148, .12); }
.seg-off { opacity: 1; }
.seg-off > span { background: rgba(233, 237, 228, .07); }
.seg-off > span[data-st="zero"] { background: rgba(233, 237, 228, .07); }

.crs-sub {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 10px;
    color: var(--ink-dim);
}
.crs-sub .t {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.crs-sub em {
    font-style: normal;
    font-family: var(--mono);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
}
.crs-sub em[data-k="gap"] { color: var(--ink-faint); }
.crs-sub em[data-k="gain"] { color: var(--chalk-y); }
.crs-sub em[data-k="idle"] { color: var(--ink-faint); }

.reg { display: flex; flex-direction: column; }
.reg-hd {
    display: flex;
    align-items: baseline;
    gap: 8px;
    width: 100%;
    padding: 7px 0;
    text-align: left;
    border-top: 1px dashed rgba(233, 237, 228, .07);
}
.reg > .reg-hd:first-child { border-top: 0; }
.reg-name {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    align-items: baseline;
    gap: 6px;
    font-size: 11px;
    color: var(--ink);
    transition: color .15s;
}
.reg-hd:hover .reg-name { color: var(--chalk-y); }
.reg-name i {
    font-style: normal;
    font-size: 9px;
    line-height: 1.5;
    padding: 0 3px;
    color: var(--chalk-b);
    border: 1px solid rgba(157, 196, 228, .4);
    border-radius: 2px;
}
.reg-meta {
    font-family: var(--mono);
    font-size: 10px;
    color: var(--ink-faint);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
}
.reg-caret {
    width: 10px;
    text-align: right;
    font-family: var(--mono);
    font-size: 11px;
    color: var(--ink-faint);
}
.reg-body {
    padding: 2px 0 8px 10px;
    margin-left: 1px;
    border-left: 1px solid rgba(233, 237, 228, .12);
}
.crs-mini {
    display: flex;
    align-items: baseline;
    gap: 8px;
    padding: 3px 0;
    font-size: 11px;
}
.crs-mini-name {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--ink-dim);
}
.crs-mini-score {
    font-family: var(--mono);
    font-size: 11px;
    color: var(--ink);
    font-variant-numeric: tabular-nums;
}
.crs-mini[data-state="open"] .crs-mini-score { color: var(--chalk-b); }
.crs-mini[data-state="done"] .crs-mini-score { color: var(--chalk-g); }
.crs-mini[data-state="todo"] .crs-mini-score { color: var(--ink-faint); }

`;

/* ===== src/ui/hud.js ===== */
var QSC = (window.QSC = window.QSC || {});

QSC.hud = {
    HOST_ID: 'csc-chalk-hud',
    FOLD_KEY: 'qsc-chalk-hud-folded',
    NOTICE_KEY: 'qsc-chalk-notice',
    NOTICE_KEEP_MS: 20000,
    NOTICE_TTL: 6000,
    NOTICE_TTL_WARN: 11000,
    MAX_TOASTS: 3,

    PHASES: [
        { key: 'study', label: '课件学习' },
        { key: 'ebook', label: '网络资料' },
        { key: 'quiz', label: '课程作业' },
    ],

    refs: {},
    shown: {},
    collapsed: false,
    _mem: [],

    d: {
        idx: 0,
        st: null,
        msg: '',
        err: false,
        done: null,
        segElapsed: 0,
        segTarget: 0,
        segMode: '',
        vPct: null,
    },

    css: `
:host { all: initial; }
* { box-sizing: border-box; }

.wrap {
    position: fixed; left: 18px; bottom: 18px; z-index: 2147483646;
    display: flex; flex-direction: column; align-items: flex-start;
    width: 304px; max-width: 46vw;
    font: 12px/1.5 "PingFang SC", "Microsoft YaHei", system-ui, sans-serif;
    color: #E9EDE4;
    -webkit-font-smoothing: antialiased;
    user-select: none;
    pointer-events: none;
}

.toasts { width: 100%; display: flex; flex-direction: column; gap: 6px; margin-bottom: 8px; }
.toast {
    display: flex; align-items: flex-start; gap: 8px;
    padding: 7px 10px 8px;
    background: #1E2C26;
    border: 1px solid rgba(233,237,228,.16);
    border-left: 2px solid #9DC4E4;
    border-radius: 7px;
    box-shadow: 0 8px 22px rgba(0,0,0,.42);
    pointer-events: auto;
    animation: t-in .18s ease-out;
    transition: opacity .2s ease, transform .2s ease;
}
.toast[data-out="1"] { opacity: 0; transform: translateY(-4px); }
@keyframes t-in { from { opacity: 0; transform: translateY(7px); } to { opacity: 1; transform: none; } }
.toast b { display: block; font-size: 12px; font-weight: 600; line-height: 1.35; }
.toast span { display: block; margin-top: 1px; font-size: 11px; color: rgba(233,237,228,.58); }
.toast[data-kind="done"] { border-left-color: #E6C36A; }
.toast[data-kind="done"] b { color: #E6C36A; }
.toast[data-kind="gain"] { border-left-color: #8FD3A8; }
.toast[data-kind="gain"] b { color: #8FD3A8; }
.toast[data-kind="warn"] { border-left-color: #EBA294; }
.toast[data-kind="warn"] b { color: #EBA294; }
.toast[data-kind="go"] { border-left-color: #9DC4E4; }
.toast[data-kind="go"] b { color: #9DC4E4; }

.hud {
    width: 100%; padding: 10px 12px 11px;
    background: #16211D;
    border: 1px solid rgba(233,237,228,.14);
    border-radius: 10px;
    box-shadow: 0 10px 30px rgba(0,0,0,.46);
    pointer-events: auto;
    letter-spacing: .01em;
}
.hud[data-collapsed="1"] { width: max-content; padding: 7px 11px 8px; }

.hd { display: flex; align-items: center; gap: 7px; }
.led {
    width: 7px; height: 7px; border-radius: 50%; flex: none;
    background: #8FD3A8; box-shadow: 0 0 0 3px rgba(143,211,168,.14);
}
.hud[data-state="run"] .led { animation: led 2.8s ease-in-out infinite; }
@keyframes led { 0%, 100% { opacity: 1; } 50% { opacity: .4; } }
.hud[data-state="idle"] .led { background: #7C8C83; box-shadow: 0 0 0 3px rgba(124,140,131,.14); }
.hud[data-state="done"] .led { background: #E6C36A; box-shadow: 0 0 0 3px rgba(230,195,106,.14); }
.hud[data-state="stop"] .led { background: #EBA294; box-shadow: 0 0 0 3px rgba(235,162,148,.14); }

.title { font-weight: 600; font-size: 12px; letter-spacing: .02em; }
.chip {
    flex: none; font-size: 10px; line-height: 1.6; padding: 0 6px;
    border-radius: 999px; border: 1px solid rgba(233,237,228,.18);
    color: rgba(233,237,228,.55);
}
.hud[data-state="run"] .chip { color: #8FD3A8; border-color: rgba(143,211,168,.32); }
.hud[data-state="done"] .chip { color: #E6C36A; border-color: rgba(230,195,106,.32); }
.hud[data-state="stop"] .chip { color: #EBA294; border-color: rgba(235,162,148,.32); }

.mins { display: none; font-size: 11px; color: rgba(233,237,228,.62); white-space: nowrap; }
.hud[data-collapsed="1"] .mins { display: inline; }
.hud[data-collapsed="1"] .title { display: none; }

.eta {
    margin-left: auto; font-size: 10px; color: rgba(233,237,228,.55);
    font-family: ui-monospace, Menlo, monospace; white-space: nowrap;
}
.eta b { color: #E6C36A; font-weight: 600; }
.mini {
    background: none; border: 0; color: rgba(233,237,228,.5); cursor: pointer;
    font-size: 13px; line-height: 1; padding: 0 1px 0 3px; flex: none;
}
.mini:hover { color: #E9EDE4; }

.rail { margin-top: 9px; display: grid; gap: 5px; padding-left: 9px; }
.ph { display: grid; grid-template-columns: 1fr 62px auto; align-items: center; gap: 8px; font-size: 11px; }
.ph .nm { position: relative; color: rgba(233,237,228,.34); white-space: nowrap; }
.ph .tk { height: 3px; border-radius: 2px; background: rgba(233,237,228,.1); overflow: hidden; }
.ph .tk i { display: block; height: 100%; width: 0; background: rgba(233,237,228,.32); transition: width .4s linear; }
.ph .sc {
    font-family: ui-monospace, Menlo, monospace; font-size: 10px;
    color: rgba(233,237,228,.34); text-align: right; min-width: 44px;
}

.ph[data-s="done"] .nm { color: rgba(233,237,228,.46); }
.ph[data-s="done"] .nm::after {
    content: ""; position: absolute; left: -2px; right: -2px; top: 50%; height: 1.5px;
    transform: rotate(-.8deg);
    background: linear-gradient(90deg, rgba(230,195,106,0), #E6C36A 14%, #E6C36A 86%, rgba(230,195,106,0));
    opacity: .8;
}
.ph[data-s="done"] .tk i { background: rgba(230,195,106,.5); }
.ph[data-s="done"] .sc { color: rgba(230,195,106,.7); }

.ph[data-s="run"] .nm { color: #E9EDE4; font-weight: 600; }
.ph[data-s="run"] .nm::before {
    content: ""; position: absolute; left: -9px; top: 50%; margin-top: -2px;
    width: 3px; height: 4px; border-radius: 1px; background: #8FD3A8;
}
.ph[data-s="run"] .tk i { background: #8FD3A8; }
.ph[data-s="run"] .sc { color: #8FD3A8; }

.ph[data-s="skip"] { display: none; }

.now { margin-top: 9px; padding-top: 8px; border-top: 1px dashed rgba(233,237,228,.12); }
.now .a {
    font-size: 11px; color: #C9D4CC;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.now .a b { color: #8FD3A8; font-weight: 600; font-family: ui-monospace, Menlo, monospace; }
.hud[data-err="1"] .now .a { color: #EBA294; }
.live { margin-top: 6px; height: 3px; border-radius: 2px; background: rgba(233,237,228,.1); overflow: hidden; }
.live i { display: block; height: 100%; width: 0; background: #8FD3A8; transition: width .4s linear; }
.live[data-off="1"] { display: none; }
.sub {
    margin-top: 6px; font-size: 10px; color: rgba(233,237,228,.5);
    font-family: ui-monospace, Menlo, monospace;
    line-height: 1.45;
    white-space: pre-line;
    display: -webkit-box;
    -webkit-line-clamp: 3;
    -webkit-box-orient: vertical;
    overflow: hidden;
}

.foot { margin-top: 9px; display: flex; align-items: center; gap: 8px; }
.score {
    font-size: 10px; color: rgba(233,237,228,.5);
    font-family: ui-monospace, Menlo, monospace; white-space: nowrap;
    overflow: hidden; text-overflow: ellipsis;
}
.score b { color: #E9EDE4; font-weight: 600; font-size: 11px; }
.stop {
    margin-left: auto; flex: none; height: 24px; padding: 0 10px; cursor: pointer;
    background: transparent; color: #C9D4CC;
    border: 1px solid rgba(233,237,228,.18); border-radius: 6px;
    font-size: 11px; font-family: inherit;
}
.stop:hover { border-color: #E6C36A; color: #E6C36A; }
.hud[data-state="stop"] .stop, .hud[data-state="done"] .stop { display: none; }
.hud[data-collapsed="1"] .rail,
.hud[data-collapsed="1"] .now,
.hud[data-collapsed="1"] .foot { display: none; }

@media (prefers-reduced-motion: reduce) {
    .hud[data-state="run"] .led { animation: none; }
    .toast { animation: none; transition: none; }
    .ph .tk i, .live i { transition: none; }
}
`,

    mount() {
        if (document.getElementById(QSC.hud.HOST_ID)) return false;

        try {
            QSC.hud.collapsed = localStorage.getItem(QSC.hud.FOLD_KEY) === '1';
        } catch (e) {
        }

        const host = document.createElement('div');
        host.id = QSC.hud.HOST_ID;
        const sh = host.attachShadow({ mode: 'open' });

        const style = document.createElement('style');
        style.textContent = QSC.hud.css;
        sh.appendChild(style);

        const wrap = document.createElement('div');
        wrap.className = 'wrap';
        wrap.innerHTML = `
            <div class="toasts" role="status" aria-live="polite"></div>
            <div class="hud" data-state="run" data-collapsed="0" data-err="0">
                <div class="hd">
                    <i class="led"></i>
                    <span class="title">青书学习</span>
                    <span class="chip">准备中</span>
                    <span class="mins"></span>
                    <span class="eta"></span>
                    <button class="mini" data-act="fold" title="折叠">&#x2013;</button>
                </div>
                <div class="rail">
                    <div class="ph" data-k="study"><span class="nm"></span><span class="tk"><i></i></span><span class="sc"></span></div>
                    <div class="ph" data-k="ebook"><span class="nm"></span><span class="tk"><i></i></span><span class="sc"></span></div>
                    <div class="ph" data-k="quiz"><span class="nm"></span><span class="tk"><i></i></span><span class="sc"></span></div>
                </div>
                <div class="now">
                    <div class="a"></div>
                    <div class="live"><i></i></div>
                    <div class="sub"></div>
                </div>
                <div class="foot">
                    <span class="score"></span>
                    <button class="stop" data-act="stop">停止自动学习</button>
                </div>
            </div>
        `;
        sh.appendChild(wrap);
        document.documentElement.appendChild(host);

        const hud = sh.querySelector('.hud');
        const rows = {};
        sh.querySelectorAll('.ph').forEach((el) => {
            rows[el.getAttribute('data-k')] = {
                root: el,
                nm: el.querySelector('.nm'),
                bar: el.querySelector('.tk i'),
                sc: el.querySelector('.sc'),
            };
        });

        QSC.hud.refs = {
            host,
            hud,
            toasts: sh.querySelector('.toasts'),
            chip: sh.querySelector('.chip'),
            mins: sh.querySelector('.mins'),
            eta: sh.querySelector('.eta'),
            rows,
            nowA: sh.querySelector('.now .a'),
            live: sh.querySelector('.live'),
            liveBar: sh.querySelector('.live i'),
            sub: sh.querySelector('.sub'),
            score: sh.querySelector('.score'),
        };

        sh.addEventListener('click', (e) => {
            const btn = e.target && e.target.closest ? e.target.closest('[data-act]') : null;
            if (!btn) return;
            const act = btn.getAttribute('data-act');
            if (act === 'fold') QSC.hud.fold();
            if (act === 'stop' && QSC.driver && QSC.driver.stop) QSC.driver.stop();
        });

        QSC.hud.paint();
        QSC.hud._drain();
        return true;
    },

    fold() {
        QSC.hud.collapsed = !QSC.hud.collapsed;
        try {
            localStorage.setItem(QSC.hud.FOLD_KEY, QSC.hud.collapsed ? '1' : '0');
        } catch (e) {
        }
        QSC.hud.paint();
    },

    notice(kind, title, sub, opts) {
        try {
            const now = Date.now();
            const key = (opts && opts.key) || kind + '|' + title;
            const q = QSC.hud._queue();
            if (q.some((n) => n.key === key && now - n.at < 60000)) return false;
            q.push({ key, kind: kind || 'info', title: String(title || ''), sub: sub ? String(sub) : '', at: now });
            QSC.hud._save(q.slice(-8));
        } catch (e) {
        }
        QSC.hud._drain();
        return true;
    },

    _queue() {
        try {
            const raw = sessionStorage.getItem(QSC.hud.NOTICE_KEY);
            const arr = raw ? JSON.parse(raw) : null;
            if (Array.isArray(arr)) return arr;
        } catch (e) {
        }
        return QSC.hud._mem.slice();
    },

    _save(arr) {
        QSC.hud._mem = arr;
        try {
            sessionStorage.setItem(QSC.hud.NOTICE_KEY, JSON.stringify(arr));
        } catch (e) {
        }
    },

    _drain() {
        const box = QSC.hud.refs.toasts;
        if (!box) return;
        const now = Date.now();
        const q = QSC.hud._queue();
        let fired = 0;
        q.forEach((n) => {
            if (!n || !n.key || QSC.hud.shown[n.key]) return;
            if (now - (n.at || 0) > QSC.hud.NOTICE_KEEP_MS) return;
            QSC.hud._toast(n);
            QSC.hud.shown[n.key] = 1;
            fired += 1;
        });
        if (fired || q.length) QSC.hud._save([]);
    },

    _toast(n) {
        const box = QSC.hud.refs.toasts;
        if (!box) return;
        const el = document.createElement('div');
        el.className = 'toast';
        el.setAttribute('data-kind', n.kind || 'info');
        const b = document.createElement('b');
        b.textContent = n.title || '';
        const body = document.createElement('div');
        body.appendChild(b);
        if (n.sub) {
            const s = document.createElement('span');
            s.textContent = n.sub;
            body.appendChild(s);
        }
        el.appendChild(body);
        box.appendChild(el);
        while (box.children.length > QSC.hud.MAX_TOASTS) box.removeChild(box.firstChild);

        const ttl = n.kind === 'warn' ? QSC.hud.NOTICE_TTL_WARN : QSC.hud.NOTICE_TTL;
        setTimeout(() => {
            el.setAttribute('data-out', '1');
            setTimeout(() => el.remove(), 240);
        }, ttl);
    },

    items(state) {
        const st = state || QSC.hud.d.st || {};
        const eb = st.ebook || {};
        const qz = st.quiz || {};
        const mk = (score, full, gap) => {
            const hasFull = typeof full === 'number' && full > 0;
            const s = typeof score === 'number' ? score : null;
            return {
                score: s,
                full: hasFull ? full : null,
                gap: typeof gap === 'number' ? Math.max(0, gap) : hasFull ? Math.max(0, full - (s || 0)) : 0,
            };
        };
        return {
            login: mk(st.loginScore, st.loginFull, typeof st.loginGap === 'number' ? st.loginGap : null),
            study: mk(st.studyScore, st.studyFull),
            ebook: mk(
                typeof eb.score === 'number' ? eb.score : st.ebookScore,
                typeof eb.full === 'number' ? eb.full : st.ebookFull,
                typeof eb.gap === 'number' ? eb.gap : null
            ),
            quiz: mk(qz.score, qz.full, qz.gap),
        };
    },

    phases(items, st) {
        const d = QSC.hud.d;
        const live = st.active !== false && !d.done;
        return QSC.hud.PHASES.map((p) => {
            const it = items[p.key] || {};
            const skip = !it.full;
            const done = !skip && it.gap <= 0;
            const run = !skip && !done && live && st.phase === p.key;
            return {
                key: p.key,
                label: p.label,
                score: it.score,
                full: it.full,
                skip,
                done,
                run,
                state: skip ? 'skip' : done ? 'done' : run ? 'run' : 'todo',
                pct: skip ? 0 : Math.min(100, ((it.score || 0) / (it.full || 1)) * 100),
            };
        });
    },

    stateOf(st) {
        const d = QSC.hud.d;
        if (d.done) return /停止|失败|异常|出错/.test(String(d.done)) ? 'stop' : 'done';
        if (st.active) return 'run';
        if (st.finishedAt) return 'done';
        if (st.stoppedAt) return 'stop';
        return 'idle';
    },

    etaSec(phases, st) {
        const d = QSC.hud.d;
        const by = {};
        phases.forEach((p) => (by[p.key] = p));
        const parts = {};
        const basis = {};
        let studyNeed = 0;
        const RATE =
            (QSC.planner && QSC.planner.POLICY && QSC.planner.POLICY.RATE) || { study: 0.1, ebook: 0.4, login: 1 };
        const D = QSC.driver;

        const ps = by.study;
        if (ps && !ps.skip && !ps.done) {
            const nodes = st.nodes || [];
            const alive = D && D.aliveIndexes ? D.aliveIndexes(st) : nodes.map((x, i) => i);
            const pass2 = (st.pass | 0) === 2;
            const spd = pass2 ? 1 : 2;
            const gap = Math.max(0, (ps.full || 0) - (ps.score || 0));

            const durs = st.durs && typeof st.durs === 'object' ? st.durs : {};
            const avg = (st.videoCount | 0) > 0 ? (st.videoSecSum || 0) / (st.videoCount | 0) : 600;
            const durOf = (j) => {
                const node = nodes[j] || {};
                const t = (node.sec | 0) > 0 ? node.sec | 0 : durs[String(node.id)] | 0;
                return t > 0 ? t : avg;
            };

            let secNodes = 0;
            let visits = 0;
            let seenN = 0;
            alive.forEach((j) => {
                const r = D && D.ratioOf ? D.ratioOf(st, nodes[j]) : -1;
                if (!pass2 && r >= D.SKIP_RATIO) {
                    seenN += 1;
                    return;
                }
                secNodes += durOf(j) * (pass2 ? 1 : Math.max(0.05, 1 - Math.max(0, r)));
                visits += 1;
            });

            const perMin = RATE.study > 0 ? RATE.study : 0.1;
            const punch = (st.loginGap | 0) > 0 ? (st.loginGap | 0) * 26 : 0;
            const needReal = (gap / perMin) * 60 * 1.02;
            parts.study = Math.round(needReal + Math.min(visits, 40) * 8 + punch);
            studyNeed = Math.max(0, alive.length - seenN);
            basis.study = `还差 ${QSC.hud.num(gap)} 分 ≈ ${Math.round((gap / perMin) * 10) / 10} 分钟学习时长`;
            if (secNodes > 0 && secNodes / spd < needReal * 0.9) basis.study += ' · 内容不够要复看';
            else if (secNodes > 0) basis.study += pass2 ? ' · 复看 1 倍速' : ` · ${spd} 倍速`;
        }

        const pe = by.ebook;
        if (pe && !pe.skip && !pe.done) {
            const gap = Math.max(0, (pe.full || 0) - (pe.score || 0));
            const perMin = RATE.ebook > 0 ? RATE.ebook : 0.4;
            const eb = st.ebook || {};
            const elapsed =
                eb.state === 'reading' && d.segTarget ? Math.max(0, (d.segElapsed || 0) / 1000) : 0;
            parts.ebook = Math.max(0, Math.round((gap / perMin) * 60 * 1.04 - elapsed));
        }

        const pq = by.quiz;
        if (pq && !pq.skip && !pq.done) {
            const qz = st.quiz || {};
            const left = Math.max(1, (qz.total | 0) - (qz.done | 0) || 1);
            const qn = ((qz.current && qz.current.qCount) | 0) || 6;
            const perPaper = qn * 12.5 + 12.5 + 25;
            parts.quiz = Math.round(left * perPaper);
        }

        let total = 0;
        Object.keys(parts).forEach((k) => (total += parts[k]));
        return { total, parts, basis, studyNeed };
    },

    statusLine(st) {
        const items = QSC.hud.items(st);
        const phases = QSC.hud.phases(items, st);
        const cur = phases.find((p) => p.state === 'run') || phases.find((p) => !p.skip && !p.done);
        const eta = QSC.hud.etaSec(phases, st);
        const bits = [];
        if (cur) bits.push(`${cur.label} ${QSC.hud.num(cur.score)}/${QSC.hud.num(cur.full)}`);
        if (st.phase === 'study' && (st.nodes || []).length) {
            const spd = (st.pass | 0) === 2 ? 1 : 2;
            const D = QSC.driver;
            const alive = D && D.aliveIndexes ? D.aliveIndexes(st) : (st.nodes || []).map((x, i) => i);
            const ord = Math.max(0, alive.indexOf(st.index | 0));
            bits.push(
                `第 ${ord + 1}/${alive.length || st.nodes.length} 个 · ` +
                    ((st.pass | 0) === 2 ? '复看轮' : `第 ${st.round | 0 || 1} 轮`) +
                    ` · ${spd} 倍速`
            );
        }
        if (eta.total) bits.push(`本课程学习结束还剩 ${QSC.hud.fmtEta(eta.total)}`);
        const d = QSC.hud.d;
        if (st.active && d.segMode === 'wait' && d.msg) bits.push(d.msg);
        return bits.join(' · ');
    },

    fmtEta(sec) {
        if (!sec || sec < 30) return '不到 1 分钟';
        const m = Math.round(sec / 60);
        const hh = Math.floor(m / 60);
        const r = m % 60;
        if (!hh) return r + ' 分钟';
        return hh + ' 小时' + (r ? ' ' + r + ' 分钟' : '');
    },

    num(v) {
        if (v == null || (typeof v === 'number' && isNaN(v))) return '—';
        const n = Math.round(v * 10) / 10;
        return String(n);
    },

    sum(items) {
        let have = 0;
        let full = 0;
        ['login', 'study', 'ebook', 'quiz'].forEach((k) => {
            const it = items[k];
            if (!it || !it.full) return;
            full += it.full;
            have += it.score || 0;
        });
        return { have: Math.round(have * 10) / 10, full: Math.round(full * 10) / 10 };
    },

    current(phases, st, items) {
        const d = QSC.hud.d;
        const f = QSC.hud.fmt;
        const esc = QSC.hud.esc;
        const n = QSC.hud.num;

        if (d.done) return { html: esc(d.done), pct: null, sub: '' };

        const phase = st.active === false ? 'idle' : st.phase || 'study';

        if (phase === 'idle') {
            const stopped = !!(st.stoppedAt || st.finishedAt);
            return {
                html: esc(d.msg || (stopped ? '上次运行已停止 · 点「开始学习」重开' : '准备中…')),
                pct: null,
                sub: '',
            };
        }

        if (phase === 'ebook') {
            const eb = st.ebook || {};
            const segDone = eb.segs | 0;
            const total = segDone + (eb.need | 0);
            const el = Math.max(0, d.segElapsed || 0);
            const tg = d.segTarget || eb.segTargetMs || 0;
            const head = eb.gap === 0 ? '已满分' : `第 ${segDone + 1}${total ? '/' + total : ''} 段`;
            const html = tg ? `${esc(head)} · 本段 <b>${f(el)}</b> / ${f(tg)}` : esc(head);
            const bits = [`已读 ${segDone} 段`];
            if (typeof eb.gap === 'number' && eb.gap > 0) bits.push(`剩 ${QSC.hud.num(eb.gap)} 分`);
            if (eb.popup === 'blocked') bits.push('无窗');
            const net = QSC.ebook && QSC.ebook.netStats ? QSC.ebook.netStats() : null;
            if (net && net.begin) bits.push(`记账 ${net.begin}/${net.cont}${net.pokes ? '·补' + net.pokes : ''}`);
            return { html, pct: tg ? (el / tg) * 100 : null, sub: bits.join(' · ') };
        }

        if (phase === 'quiz') {
            const qz = st.quiz || {};
            const el = Math.max(0, d.segElapsed || 0);
            const tg = Math.max(0, d.segTarget || 0);
            let html = esc(d.msg || '准备作业');
            let pct = null;
            if (d.segMode === 'wait') {
                html = esc(d.msg || '等待中');
                pct = tg ? (el / tg) * 100 : null;
            } else if (d.segMode === 'answer') {
                html = d.msg ? esc(d.msg) : `作答 <b>${el}/${tg}</b> 题`;
                pct = tg ? (el / tg) * 100 : null;
            }
            const bits = [`已交 ${qz.done | 0}/${qz.total | 0 || '?'} 份`];
            if (qz.gap != null) bits.push(`剩 ${n(qz.gap)} 分`);
            if (qz.lastSubmit && qz.lastSubmit.score != null) bits.push(`上一份 ${qz.lastSubmit.score} 分`);
            return { html, pct, sub: bits.join(' · ') };
        }

        const nodes = st.nodes || [];
        const idx = typeof st.index === 'number' ? st.index | 0 : d.idx | 0;
        const watch = Math.max(0, (st.watchMs || 0) + (QSC.driver ? QSC.driver.localMs : 0));
        const thr = st.thresholdMs || 0;
        const gapLogin = st.loginGap | 0;
        const bits = [];
        const hasState = nodes.length || typeof st.studyScore === 'number';
        if (!hasState) return { html: esc(d.msg || '准备中…'), pct: null, sub: '' };
        const alive = QSC.driver && QSC.driver.aliveIndexes ? QSC.driver.aliveIndexes(st) : nodes.map((x, i) => i);
        const ord = Math.max(0, alive.indexOf(idx));
        if (nodes.length) bits.push(`第 ${ord + 1}/${alive.length || nodes.length} 个`);
        if (alive.length) {
            let left = 0;
            alive.forEach((j) => {
                const r = QSC.driver && QSC.driver.ratioOf ? QSC.driver.ratioOf(st, nodes[j]) : -1;
                if (!(r >= (QSC.driver ? QSC.driver.SKIP_RATIO : 0.95))) left += 1;
            });
            if (left) bits.push(`还要 ${left} 个`);
        }
        const pass2 = (st.pass | 0) === 2;
        const spd = pass2 ? 1 : 2;
        bits.push(pass2 ? '第 2 轮 · 复看 1 倍速' : `第 ${st.round | 0 || 1} 轮 · ${spd} 倍速`);
        const bits2 = [];
        if (st.skips) bits2.push(`跳过 ${st.skips}`);
        bits2.push(thr && gapLogin > 0 ? `本轮 ${f(watch)}/${f(thr)}` : `本轮 ${f(watch)}`);
        bits2.push(gapLogin > 0 ? `打卡 ${st.punches | 0}/差${gapLogin}` : `打卡 ${st.punches | 0}`);
        if (QSC.record && QSC.record.log && QSC.record.log.firstAt) {
            const rec = QSC.record.status();
            const stale = rec.age > (QSC.record.STALE_MS || 175000);
            const liveMin = Math.floor((Date.now() - QSC.record.log.firstAt) / 60000);
            bits2.push(stale ? `记账 断${Math.max(0, Math.floor(rec.age / 60000))}分` : `记账 ${liveMin}分`);
        }
        const bits3 = [];
        const brokenN = st.broken && typeof st.broken === 'object' ? Object.keys(st.broken).length : 0;
        const novidN = Math.max(0, nodes.length - alive.length - brokenN);
        if (novidN) bits3.push(`无视频 ${novidN}`);
        if (brokenN) bits3.push(`打不开 ${brokenN}`);
        const awake = QSC.awake ? QSC.awake.badge() : '';
        if (awake) bits3.push(awake);
        return {
            html: esc(d.msg || '准备中…'),
            pct:
                d.segMode === 'wait' && d.segTarget
                    ? Math.min(100, ((d.segElapsed || 0) / d.segTarget) * 100)
                    : d.vPct != null
                      ? d.vPct
                      : gapLogin > 0 && thr
                        ? (watch / thr) * 100
                        : null,
            sub: [bits.join(' · '), bits2.join(' · '), bits3.join(' · ')].filter(Boolean).join('\n'),
        };
    },

    paint() {
        try {
            QSC.hud._paint();
        } catch (e) {
            try {
                console.warn('[chalk] HUD 渲染异常', e);
            } catch (e2) {
            }
        }
    },

    _paint() {
        const r = QSC.hud.refs;
        if (!r.hud || !r.chip) return;
        const d = QSC.hud.d;
        const st = d.st || {};

        const items = QSC.hud.items();
        const phases = QSC.hud.phases(items, st);
        const state = QSC.hud.stateOf(st);

        r.hud.setAttribute('data-state', state);
        r.hud.setAttribute('data-collapsed', QSC.hud.collapsed ? '1' : '0');
        r.hud.setAttribute('data-err', d.err ? '1' : '0');
        r.chip.textContent = { run: '进行中', done: '已完成', stop: '已停止', idle: '准备中' }[state] || '进行中';

        let running = null;
        phases.forEach((p) => {
            const row = r.rows[p.key];
            if (!row) return;
            row.root.setAttribute('data-s', p.state);
            row.nm.textContent = p.label;
            row.bar.style.width = p.pct.toFixed(1) + '%';
            row.sc.textContent = p.skip ? '—' : `${QSC.hud.num(p.score)}/${QSC.hud.num(p.full)}`;
            if (p.state === 'run') running = p;
        });

        const tracked = phases.filter((p) => !p.skip);
        const allDone = tracked.length > 0 && tracked.every((p) => p.done);
        const eta = QSC.hud.etaSec(phases, st);
        if (allDone) {
            r.eta.innerHTML = '<b>全部满分</b>';
        } else if (state === 'run' && eta.total) {
            r.eta.innerHTML = `还剩 <b>${QSC.hud.fmtEta(eta.total)}</b>`;
        } else if (state === 'stop' || state === 'done') {
            const endedAt = st.finishedAt || st.stoppedAt || Date.now();
            const used = st.startedAt ? Math.max(0, (endedAt - st.startedAt) / 1000) : 0;
            r.eta.innerHTML = used > 60 && used < 6 * 3600 ? `用时 <b>${QSC.hud.fmtEta(used)}</b>` : '';
        } else if (tracked.length) {
            r.eta.innerHTML = `预计 <b>${QSC.hud.fmtEta(eta.total)}</b>`;
        } else {
            r.eta.textContent = '';
        }

        const cur = running || tracked.filter((p) => !p.done)[0] || tracked[0];
        r.mins.textContent = cur && !cur.skip ? `${cur.label} ${QSC.hud.num(cur.score)}/${QSC.hud.num(cur.full)}` : '';

        const view = QSC.hud.current(phases, st, items);
        r.nowA.innerHTML = view.html;
        if (view.pct == null) {
            r.live.setAttribute('data-off', '1');
        } else {
            r.live.setAttribute('data-off', '0');
            r.liveBar.style.width = Math.max(0, Math.min(100, view.pct)).toFixed(1) + '%';
        }
        r.sub.textContent = view.sub || '';

        const s = QSC.hud.sum(items);
        const gapAll = Math.max(0, Math.round((s.full - s.have) * 10) / 10);
        r.score.innerHTML =
            s.full > 0
                ? `得分 <b>${QSC.hud.num(s.have)}</b>/${QSC.hud.num(s.full)}${gapAll > 0 ? ' · 还差 ' + QSC.hud.num(gapAll) : ''}`
                : '得分 —';
    },

    esc(v) {
        return String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({
            '&': '&amp;',
            '<': '&lt;',
            '>': '&gt;',
            '"': '&quot;',
            "'": '&#39;',
        })[c]);
    },

    fmt(ms) {
        return QSC.driver && QSC.driver.fmtMs ? QSC.driver.fmtMs(ms) : '0:00';
    },

    node(idx, st, msg) {
        QSC.hud.d.idx = idx | 0;
        if (st) QSC.hud.d.st = st;
        QSC.hud.d.done = null;
        if (msg) QSC.hud.msg(msg);
        else QSC.hud.paint();
    },

    msg(text, isErr) {
        QSC.hud.d.msg = String(text == null ? '' : text);
        QSC.hud.d.vPct = null;
        QSC.hud.d.err = !!isErr;
        QSC.hud.paint();
    },

    sync(st, score) {
        if (st) QSC.hud.d.st = st;
        if (st && st.active) QSC.hud.d.done = null;
        QSC.hud.paint();
    },

    segment(st, elapsed, target, msg) {
        if (QSC.hud.d.done) return;
        if (st) QSC.hud.d.st = st;
        QSC.hud.d.segMode = '';
        if (elapsed != null) QSC.hud.d.segElapsed = elapsed;
        if (target != null) QSC.hud.d.segTarget = target;
        if (msg) {
            QSC.hud.d.msg = msg;
            QSC.hud.d.err = false;
        }
        QSC.hud.paint();
    },

    quizWait(st, elapsed, target, msg) {
        QSC.hud.waitTick(st, elapsed, target, msg);
    },

    waitTick(st, elapsed, target, label) {
        const d = QSC.hud.d;
        if (d.done) return;
        if (st) d.st = st;
        d.segMode = 'wait';
        if (elapsed != null) d.segElapsed = elapsed;
        if (target != null) d.segTarget = target;
        if (label) {
            const left = Math.max(0, (target || 0) - (elapsed || 0));
            d.msg = left > 5000 ? `${label} · 还需 ${QSC.hud.fmt(left)}` : label;
            d.err = false;
        }
        d.vPct = null;
        QSC.hud.paint();
    },

    quizAnswer(st, i, total, msg) {
        if (QSC.hud.d.done) return;
        if (st) QSC.hud.d.st = st;
        QSC.hud.d.segMode = 'answer';
        if (i != null) QSC.hud.d.segElapsed = i;
        if (total != null) QSC.hud.d.segTarget = total;
        if (msg) {
            QSC.hud.d.msg = msg;
            QSC.hud.d.err = false;
        }
        QSC.hud.paint();
    },

    tick(st, localMs, video) {
        if (QSC.hud.d.done) return;
        if (st) QSC.hud.d.st = st;
        if (video && isFinite(video.duration) && video.duration > 0) {
            let text = `播放中 ${QSC.driver.fmtMs(video.currentTime * 1000)} / ${QSC.driver.fmtMs(
                video.duration * 1000
            )}`;
            const spd = QSC.driver.progRate > 1.01 ? QSC.driver.progRate : 0;
            if (spd) text += ` · ${spd}×`;
            const s = QSC.player && QSC.player.stats ? QSC.player.stats() : null;
            if (s && (s.replays || s.stalls || s.adopted)) {
                if (s.replays) text += ` · 续${s.replays}`;
                if (s.stalls) text += ` 愈${s.stalls}`;
                if (s.adopted) text += ` 接${s.adopted}`;
            }
            QSC.hud.d.msg = text;
            QSC.hud.d.vPct = Math.max(0, Math.min(100, (video.currentTime / video.duration) * 100));
        }
        QSC.hud.paint();
    },

    idle(st) {
        if (st) QSC.hud.d.st = st;
        QSC.hud.d.msg = '课件在播放页运行中 · 本页用于打卡';
        QSC.hud.d.done = null;
        QSC.hud.paint();
    },

    done(text) {
        QSC.hud.d.done = text;
        QSC.hud.d.msg = text;
        QSC.hud.d.st = QSC.store ? QSC.store.read() || QSC.hud.d.st : QSC.hud.d.st;
        QSC.hud.paint();
    },
};

/* ===== src/ui/panel.js ===== */
var QSC = (window.QSC = window.QSC || {});

QSC.panel = {
    HOST_ID: 'csc-chalk-panel',
    STATE_KEY: 'qsc-chalk-state',
    state: 'expanded',
    refs: {},
    view: 'course',
    ov: { data: null, busy: false, open: {}, curCollapsed: false },

    esc(value) {
        return String(value == null ? '' : value).replace(/[&<>"']/g, (c) => ({
            '&': '&amp;',
            '<': '&lt;',
            '>': '&gt;',
            '"': '&quot;',
            "'": '&#39;',
        })[c]);
    },

    fmt(value, fallback) {
        return value == null || (typeof value === 'number' && isNaN(value))
            ? fallback || '—'
            : String(value);
    },

    mount() {
        if (document.getElementById(QSC.panel.HOST_ID)) return false;

        const host = document.createElement('div');
        host.id = QSC.panel.HOST_ID;
        const shadow = host.attachShadow({ mode: 'open' });

        const style = document.createElement('style');
        style.textContent = QSC.css;
        shadow.appendChild(style);

        const board = document.createElement('div');
        board.className = 'board';
        board.setAttribute('data-state', 'expanded');

        const ball = document.createElement('div');
        ball.className = 'ball';
        ball.setAttribute('data-act', 'expand');
        ball.setAttribute('title', '展开学习面板');

        const tab = document.createElement('div');
        tab.className = 'tab';
        tab.setAttribute('data-act', 'expand');
        tab.setAttribute('title', '打开学习面板');

        shadow.append(board, ball, tab);
        document.documentElement.appendChild(host);

        QSC.panel.refs = { host, shadow, board, ball, tab };

        let saved = null;
        try {
            saved = localStorage.getItem(QSC.panel.STATE_KEY);
        } catch (e) {
        }
        QSC.panel.setState(saved || 'expanded', true);

        shadow.addEventListener('click', QSC.panel.onClick);

        QSC.panel.renderSkeleton();
        return true;
    },

    mountNotice(title, lines) {
        if (document.getElementById('csc-chalk-frozen')) return false;
        const host = document.createElement('div');
        host.id = 'csc-chalk-frozen';
        host.style.cssText = 'position:fixed;left:26px;bottom:26px;z-index:2147483647;';
        const shadow = host.attachShadow({ mode: 'open' });
        const style = document.createElement('style');
        style.textContent = QSC.css;
        shadow.appendChild(style);

        const box = document.createElement('div');
        box.className = 'notice';
        box.innerHTML = `<i>!</i><div class="notice-body">
                <b>${QSC.panel.esc(title)}</b>
                ${(lines || []).map((l) => `<span>${QSC.panel.esc(l)}</span>`).join('')}
            </div>`;
        shadow.appendChild(box);
        document.documentElement.appendChild(host);
        return true;
    },

    onClick(event) {
        const target = event.target;
        if (!target || typeof target.closest !== 'function') return;

        const copyEl = target.closest('[data-copy]');
        if (copyEl) {
            event.stopPropagation();
            const text = copyEl.getAttribute('data-copy');
            const em = copyEl.querySelector('em');
            if (!em) return;
            const prev = em.textContent;
            QSC.panel.copy(text).then((ok) => {
                if (ok) copyEl.setAttribute('data-copied', '1');
                em.textContent = ok ? '已复制' : '复制失败';
                setTimeout(() => {
                    copyEl.removeAttribute('data-copied');
                    em.textContent = prev;
                }, 1100);
            });
            return;
        }

        const actEl = target.closest('[data-act]');
        if (!actEl) return;
        const act = actEl.getAttribute('data-act');

        if (act === 'collapse') {
            QSC.panel.setState('collapsed');
            event.stopPropagation();
            return;
        }
        if (act === 'expand') {
            QSC.panel.setState('expanded');
            event.stopPropagation();
            return;
        }
        if (act === 'close') {
            QSC.panel.setState('closed');
            event.stopPropagation();
            return;
        }
        if (act === 'refresh') {
            event.stopPropagation();
            if (QSC.app && QSC.app.reload) QSC.app.reload();
            return;
        }
        if (act === 'scan') {
            event.stopPropagation();
            if (QSC.app && QSC.app.loadOverview) QSC.app.loadOverview(true);
            return;
        }
        if (act === 'view-overview') {
            event.stopPropagation();
            if (QSC.app && QSC.app.showOverview) QSC.app.showOverview();
            else QSC.panel.renderOverview();
            return;
        }
        if (act === 'view-course') {
            event.stopPropagation();
            QSC.panel.view = 'course';
            if (QSC.app && QSC.app.reload) QSC.app.reload();
            return;
        }
        if (act === 'term') {
            event.stopPropagation();
            const term = actEl.getAttribute('data-term');
            QSC.panel.ov.open[term] = !QSC.panel.ov.open[term];
            QSC.panel.renderOverview();
            return;
        }
        if (act === 'cur') {
            event.stopPropagation();
            QSC.panel.ov.curCollapsed = !QSC.panel.ov.curCollapsed;
            QSC.panel.renderOverview();
            return;
        }
        if (act === 'learn') {
            event.stopPropagation();
            const row = {
                courseId: actEl.getAttribute('data-cid'),
                teachPlanId: actEl.getAttribute('data-tpid'),
                periodId: actEl.getAttribute('data-pid'),
                auto: actEl.getAttribute('data-auto') === '1',
            };
            if (QSC.app && QSC.app.startCourse) QSC.app.startCourse(row);
            return;
        }
        if (act === 'start') {
            event.stopPropagation();
            if (QSC.app && QSC.app.startStudy) QSC.app.startStudy();
            return;
        }
    },

    async copy(text) {
        try {
            await navigator.clipboard.writeText(text);
            return true;
        } catch (e) {
            try {
                const ta = document.createElement('textarea');
                ta.value = text;
                ta.style.cssText = 'position:fixed;opacity:0;';
                document.body.appendChild(ta);
                ta.select();
                const ok = document.execCommand('copy');
                ta.remove();
                return ok;
            } catch (e2) {
                return false;
            }
        }
    },

    setState(next, silent) {
        if (!['expanded', 'collapsed', 'closed'].includes(next)) next = 'expanded';
        QSC.panel.state = next;
        const { board, ball, tab } = QSC.panel.refs;
        if (board) board.setAttribute('data-state', next);
        if (ball) ball.setAttribute('data-state', next === 'collapsed' ? 'collapsed' : next);
        if (tab) tab.setAttribute('data-state', next);
        if (!silent) {
            try {
                localStorage.setItem(QSC.panel.STATE_KEY, next);
            } catch (e) {
            }
        }
    },

    renderSkeleton() {
        const board = QSC.panel.refs.board;
        if (!board) return;
        board.innerHTML = `
            <div class="hd">
                <div class="titles">
                    <h1 class="course">读取中…</h1>
                    <div class="meta"><span class="sep">正在解析课程页</span></div>
                </div>
                <div class="acts">
                    <button data-act="refresh" title="重新读取">&#x21bb;</button>
                    <button data-act="collapse" title="折叠">&#x2013;</button>
                    <button data-act="close" title="关闭">&#x00d7;</button>
                </div>
            </div>
            <div class="fail">正在读取课程信息…</div>
        `;
        QSC.panel.syncBall('…', '读取中');
    },

    syncBall(total, label) {
        const ball = QSC.panel.refs.ball;
        if (!ball) return;
        ball.innerHTML = `<div><b>${QSC.panel.esc(total == null ? '…' : total)}</b><u>${QSC.panel.esc(label || '总分')}</u></div>`;
    },

    renderError(course, score, errText) {
        const board = QSC.panel.refs.board;
        if (!board) return;
        const title = course && course.info && course.info.name ? course.info.name : '课程页读取失败';
        board.innerHTML = `
            <div class="hd">
                <div class="titles">
                    <h1 class="course">${QSC.panel.esc(title)}</h1>
                    <div class="meta"><span class="sep">${QSC.panel.esc(errText || '数据不可用')}</span></div>
                </div>
                <div class="acts">
                    <button data-act="refresh" title="重新读取">&#x21bb;</button>
                    <button data-act="collapse" title="折叠">&#x2013;</button>
                    <button data-act="close" title="关闭">&#x00d7;</button>
                </div>
            </div>
            <div class="fail">${QSC.panel.esc(errText || '数据不可用')}
                <small>${QSC.panel.esc(score && score.message ? score.message : '')}</small>
            </div>
        `;
        QSC.panel.syncBall('—', '无数据');
    },

    renderPlan(plan) {
        if (!plan) return '';

        const head = '<div class="sec-title">执行计划</div>';

        if (!plan.ok) {
            return `<section class="sec plan">${head}<div class="plan-empty">计划不可用：${QSC.panel.esc(
                plan.reason || 'unknown'
            )}</div></section>`;
        }
        if (!plan.steps.length) {
            return `<section class="sec plan">${head}<div class="plan-empty">纳入计划的计分项都已满分，本轮无任务</div></section>`;
        }

        const runningNow = QSC.store.running();
        const rows = plan.steps
            .map((s, i) => {
                const sub =
                    s.kind === 'courseware' && plan.loginBridge.enabled
                        ? `<div class="plan-sub">登录分还差 ${plan.loginBridge.missing} · 每次切视频检查，满 ${plan.loginBridge.thresholdMinutes} 分钟打卡并清零，最多 ${plan.loginBridge.maxTriggers} 次</div>`
                        : '';
                return `<li>
                    <span class="plan-idx">${i + 1}</span>
                    <div class="plan-body">
                        <b>${QSC.panel.esc(s.label)}</b>
                        <small>${QSC.panel.esc(s.reason)}</small>
                        ${sub}
                    </div>
                    <span class="plan-tag" data-run="${runningNow && runningNow.phase === s.key ? '1' : '0'}">${
                        runningNow && runningNow.phase === s.key ? '进行中' : '待执行'
                    }</span>
                </li>`;
            })
            .join('');

        const foot = runningNow
            ? `执行器运行中 · ${QSC.hud.statusLine(runningNow) || '准备中'} · 已打卡 ${runningNow.punches || 0} 次`
            : '执行器就绪 · 点「开始学习」自动播放课件';

        return `<section class="sec plan">${head}<ol class="plan-list">${rows}</ol><div class="plan-foot">${QSC.panel.esc(
            foot
        )}</div></section>`;
    },

    render(course, score, plan) {
        const board = QSC.panel.refs.board;
        if (!board) return;
        QSC.panel.view = 'course';

        const info = course.info || {};
        const ids = course.idList || [];

        const idHtml = ids
            .map(
                (id) => `<div class="id-row" data-copy="${QSC.panel.esc(id.value)}" title="点击复制 ${QSC.panel.esc(id.label)}">
                    <i>${QSC.panel.esc(id.label)}</i><em>${QSC.panel.esc(id.value)}</em>
                </div>`
            )
            .join('');

        const visibleItems = (score && score.ok ? score.items : []).filter((it) => it.full !== 0);

        const mods = visibleItems
            .map((it) => {
                const full = it.full;
                const val = it.score;
                const ratio = full > 0 && val != null ? Math.min(100, (val / full) * 100) : 0;
                const state = full > 0 && val >= full ? 'full' : val > 0 ? 'part' : 'zero';
                const scoreText = full == null ? QSC.panel.fmt(val, '0') : `${QSC.panel.fmt(val, '0')}<span style="opacity:.5">/${full}</span>`;
                return `<div class="mod" data-state="${state}">
                    <span class="mod-name">${QSC.panel.esc(it.name)}</span>
                    <span class="mod-bar"><i style="width:${ratio.toFixed(1)}%"></i></span>
                    <span class="mod-score">${scoreText}</span>
                </div>`;
            })
            .join('');

        const total = score && score.ok ? score.total : null;
        const usual = score && score.ok ? score.usual : null;
        const final = score && score.ok ? score.final : null;
        const okScore = score && score.ok;
        const planHtml = QSC.panel.renderPlan(plan);

        const running = QSC.store.running(course && course.ids ? course.ids.courseId : null);
        let startLabel = '开始学习';
        if (running) {
            startLabel =
                running.phase === 'ebook'
                    ? '停止网络资料学习'
                    : running.phase === 'quiz'
                      ? '停止作业任务'
                      : '停止自动学习';
        } else if (plan && plan.ok) {
            if (plan.status === 'done') startLabel = '已全部满分';
            else if (plan.steps.length && plan.steps[0].kind === 'ebook') startLabel = '开始补网络资料';
            else if (plan.steps.length && plan.steps[0].kind === 'quiz') startLabel = '开始补课程作业';
        }

        const statusText = info.status || '未知状态';
        const metaBits = [info.category, info.duration, info.credit].filter(Boolean);

        board.innerHTML = `
            <div class="hd">
                <div class="titles">
                    <h1 class="course">${QSC.panel.esc(info.name || '未命名课程')}</h1>
                    <div class="meta">
                        <span class="chip" data-s="${QSC.panel.esc(statusText)}">${QSC.panel.esc(statusText)}</span>
                        ${metaBits
                            .map((b, i) => `${i ? '<span class="sep">·</span>' : ''}<span>${QSC.panel.esc(b)}</span>`)
                            .join('')}
                    </div>
                </div>
                <div class="acts">
                    <button data-act="refresh" title="重新读取">&#x21bb;</button>
                    <button data-act="collapse" title="折叠">&#x2013;</button>
                    <button data-act="close" title="关闭">&#x00d7;</button>
                </div>
            </div>

            <div class="scores">
                <div class="sc"><b ${total == null ? 'data-empty="1"' : ''}>${QSC.panel.fmt(total)}</b><span>总分</span></div>
                <div class="sc"><b ${usual == null ? 'data-empty="1"' : ''}>${QSC.panel.fmt(usual)}</b><span>平时</span></div>
                <div class="sc"><b ${final == null ? 'data-empty="1"' : ''}>${QSC.panel.fmt(final)}</b><span>期末</span></div>
            </div>

            <section class="sec">
                <div class="sec-title">IDs</div>
                <div class="ids">${idHtml}</div>
            </section>

            <section class="sec sec-grow">
                <div class="sec-title">成绩构成</div>
                <div class="mods">${mods || '<div class="mod"><span class="mod-name" style="color:var(--ink-faint)">暂无可计分项</span></div>'}</div>
            </section>

            <div class="cta">
                <button data-act="start">${startLabel}</button>
            </div>

            ${planHtml}

            <div class="ft">
                <span class="dot" data-err="${okScore ? '0' : '1'}"></span>
                <span>${okScore ? '已同步' : '成绩不可用'}</span>
                <span class="grow"></span>
                <button data-act="view-overview" title="读一遍全部学期的课程成绩">全部课程</button>
                <button data-act="refresh">刷新</button>
            </div>
        `;

        QSC.panel.syncBall(okScore ? QSC.panel.fmt(total, '—') : '—', '总分');
    },

    hhmm(value) {
        const t = value instanceof Date ? value : new Date(value);
        if (isNaN(t.getTime())) return '';
        const p = (n) => String(n).padStart(2, '0');
        return `${p(t.getHours())}:${p(t.getMinutes())}`;
    },

    ovSub() {
        const bar = QSC.list.readTermBar();
        return bar ? `当前学期 ${bar.name} · 全部学期` : '全部学期 · 一次读完';
    },

    ovHead(sub) {
        return `<div class="hd">
                <div class="titles">
                    <h1 class="course">成绩总览</h1>
                    <div class="meta"><span class="sep">${QSC.panel.esc(sub)}</span></div>
                </div>
                <div class="acts">
                    <button data-act="scan" title="重新抓取全部课程">&#x21bb;</button>
                    <button data-act="collapse" title="折叠">&#x2013;</button>
                    <button data-act="close" title="关闭">&#x00d7;</button>
                </div>
            </div>`;
    },

    ovBar(r) {
        const usual = r.usual == null ? 0 : Math.max(0, Math.min(100, r.usual));
        const items = (r.items || []).filter((it) => it.full > 0);
        const approx = !items.length;
        const parts = items.length
            ? items.map((it) => ({
                  name: String(it.name || '').replace(/\s*[（(].*$/, ''),
                  full: it.full,
                  got: it.score,
                  ratio: Math.min(1, Math.max(0, (it.score || 0) / it.full)),
              }))
            : [
                  { name: '登录', full: 15, got: null, ratio: usual / 100 },
                  { name: '课件', full: 35, got: null, ratio: usual / 100 },
                  { name: '资料', full: 25, got: null, ratio: usual / 100 },
                  { name: '作业', full: 25, got: null, ratio: usual / 100 },
              ];
        const cells = parts
            .map((p, i) => {
                const st = p.ratio >= 0.999 ? 'full' : p.ratio > 0 ? 'part' : 'zero';
                const tip = p.got == null ? `${p.name} · 未读明细` : `${p.name} ${p.got}/${p.full}`;
                return `<span data-i="${i % 4}" data-st="${st}" style="flex-grow:${p.full}" title="${QSC.panel.esc(tip)}"><i style="width:${(
                    p.ratio * 100
                ).toFixed(1)}%"></i></span>`;
            })
            .join('');
        const cls = r.noUsual ? 'seg seg-off' : approx ? 'seg seg-std' : 'seg';
        return `<div class="${cls}">${cells}</div>`;
    },

    ovRow(r, opts) {
        opts = opts || {};
        const state = r.status === '在修' ? 'open' : r.status === '已通过' ? 'done' : 'todo';

        const bits = [];
        if (opts.term) bits.push(r.termLabel);
        if (r.noUsual) bits.push('不设平时分');
        else bits.push(`平时 ${QSC.panel.fmt(r.usual)}/100`);
        if (r.credit != null) bits.push(`${r.credit} 学分`);

        let tag = '';
        let tagKind = 'idle';
        if (r.status === '未修') {
            tag = '未开课';
        } else if (r.noUsual) {
            tag = '无平时分';
        } else if (r.usual >= 100) {
            tag = '满分';
            tagKind = 'gain';
        } else if (r.recoverable > 0) {
            tag = `可补 ${r.recoverable}`;
            tagKind = 'gain';
        } else {
            tag = `差 ${Math.round((100 - r.usual) * 10) / 10}`;
            tagKind = 'gap';
        }

        return `<div class="crs" data-state="${state}">
                <div class="crs-hd">
                    <span class="crs-name">${QSC.panel.esc(r.name)}</span>
                    <span class="crs-total">${QSC.panel.fmt(r.usual)}</span>
                </div>
                ${QSC.panel.ovBar(r)}
                <div class="crs-sub">
                    <span class="t">${QSC.panel.esc(bits.join(' · '))}</span>
                    <em data-k="${tagKind}">${QSC.panel.esc(tag)}</em>
                    <button class="go" data-act="learn" data-cid="${QSC.panel.esc(r.courseId || '')}" data-auto="${
                        r.status === '在修' ? '1' : '0'
                    }" title="${
                        r.status === '在修' ? '跳到这门课并自动开始学习' : '打开这门课的页面'
                    }"${r.teachPlanId ? ` data-tpid="${QSC.panel.esc(r.teachPlanId)}"` : ''}${
                        r.periodId ? ` data-pid="${QSC.panel.esc(r.periodId)}"` : ''
                    }>开始学习</button>
                </div>
            </div>`;
    },

    ovMini(r) {
        const state = r.status === '在修' ? 'open' : r.status === '已通过' ? 'done' : 'todo';
        return `<div class="crs-mini" data-state="${state}">
                <span class="crs-mini-name">${QSC.panel.esc(r.name)}</span>
                <span class="crs-mini-score">${r.noUsual ? '无' : QSC.panel.fmt(r.usual)}</span>
            </div>`;
    },

    ovText() {
        const d = QSC.panel.ov.data;
        if (!d) return '（还没读取）';
        if (!d.ok) return `读取失败：${d.message || d.reason}`;
        const s = d.summary;
        const out = [
            `${s.total} 门 · 平时满分 ${s.usualFull} · 未满 ${s.underfull} · 未开课 ${s.pending} · 学分 ${QSC.panel.fmt(
                s.credit
            )}`,
        ];
        if (d.current) {
            out.push(`[当前学期 ${d.current.label} · ${d.current.count} 门${QSC.panel.ov.curCollapsed ? '（已收起）' : ''}]`);
            if (!QSC.panel.ov.curCollapsed) {
                d.current.courses.forEach((r) => {
                    out.push(`  ${r.name} 平时 ${QSC.panel.fmt(r.usual)}/100 · ${r.status}`);
                });
            }
        }
        const limit = QSC.panel.ov.curCollapsed ? 6 : 3;
        const cand = (d.candidates || []).slice(0, limit);
        out.push(`[未满分 · 顺位 ${cand.length} 门]`);
        cand.forEach((r) => {
            out.push(`  ${r.name}（${r.termLabel}）平时 ${QSC.panel.fmt(r.usual)}/100 · ${r.status}`);
        });
        out.push('[全部学期]');
        d.groups.forEach((g) => {
            const b = [`${g.count} 门`];
            if (g.avg != null) b.push(`平时均分 ${g.avg}`);
            if (g.studying) b.push(`在修 ${g.studying}`);
            out.push(`  ${g.label} ${b.join(' · ')}`);
        });
        return out.join('\n');
    },

    renderOverviewLoading() {
        const board = QSC.panel.refs.board;
        if (!board) return;
        board.innerHTML = `${QSC.panel.ovHead(QSC.panel.ovSub())}
            <div class="ov-intro"><span class="dot" data-busy="1"></span> 正在读取本教学计划的课程与平时分…</div>
            <div class="cta"><button data-act="scan" data-busy="1">读取中…</button></div>
            <div class="ft"><span class="dot" data-busy="1"></span><span>读取中</span><span class="grow"></span></div>`;
        QSC.panel.syncBall('…', '读取中');
    },

    renderOverviewIdle(note) {
        const board = QSC.panel.refs.board;
        if (!board) return;
        QSC.panel.view = 'overview';
        board.innerHTML = `${QSC.panel.ovHead(QSC.panel.ovSub())}
            <div class="ov-intro">一次读完本教学计划的每一门课：只看<b>平时分</b>（满分 100），按学期分开，没拿满的排在前面。</div>
            ${note ? `<div class="fail">${QSC.panel.esc(note)}</div>` : ''}
            <div class="cta"><button data-act="scan">${note ? '再读一次' : '抓取全部课程成绩'}</button></div>
            <div class="ft"><span class="dot" data-err="${note ? '1' : '0'}"${note ? '' : ' data-idle="1"'}></span><span>${
                note ? '没读到' : '还没读取'
            }</span><span class="grow"></span></div>`;
        QSC.panel.syncBall('—', note ? '失败' : '总览');
    },

    renderOverview() {
        const board = QSC.panel.refs.board;
        if (!board) return;
        QSC.panel.view = 'overview';
        const d = QSC.panel.ov.data;
        if (!d || !d.ok) {
            QSC.panel.renderOverviewIdle(d && (d.message || d.reason) ? d.message || d.reason : '');
            return;
        }

        const s = d.summary;
        const cur = d.current;
        const collapsed = !!QSC.panel.ov.curCollapsed;
        const limit = collapsed ? 6 : 3;
        const pool = d.candidates || [];
        const cand = pool.slice(0, limit);
        const hidden = pool.length - cand.length;

        const sumLine = [
            `<b>${s.total}</b> 门`,
            `平时满分 <b>${s.usualFull}</b>`,
            s.underfull ? `未满 <b>${s.underfull}</b>` : null,
            s.pending ? `未开课 <b>${s.pending}</b>` : null,
            `学分 <b>${s.credit}</b>`,
        ]
            .filter(Boolean)
            .join('<span class="ov-sep">·</span>');

        const curSec = cur
            ? `<section class="sec ov-sec">
                    <button class="ov-toggle" data-act="cur" title="${collapsed ? '展开当前学期' : '收起当前学期'}">
                        <span class="sec-title">当前学期 · ${QSC.panel.esc(cur.label)}<em>${cur.count} 门${
                            cur.studying && cur.studying !== cur.count ? ` · ${cur.studying} 在修` : ''
                        }</em></span>
                        <span class="reg-caret">${collapsed ? '+' : '−'}</span>
                    </button>
                    ${collapsed ? '' : cur.courses.map((r) => QSC.panel.ovRow(r)).join('')}
                </section>`
            : '';

        const slSec = `<section class="sec ov-sec">
                <div class="sec-title">${cand.length ? `未满分 · 顺位 ${cand.length} 门` : '未满分'}${
                    collapsed && cand.length > 3 ? `<em>当前学期已收起 · 多看 ${cand.length - 3} 门</em>` : ''
                }</div>
                ${
                    cand.length
                        ? cand.map((r) => QSC.panel.ovRow(r, { term: true })).join('')
                        : '<div class="ov-empty">所有课程的平时分都拿满了，没有要补的课</div>'
                }
                ${hidden > 0 ? `<div class="ov-note">还有 ${hidden} 门没列出来</div>` : ''}
            </section>`;

        const regRows = d.groups
            .map((g) => {
                const open = !!QSC.panel.ov.open[g.term];
                const meta = [g.count + ' 门', g.avg != null ? `平时均分 ${g.avg}` : null, g.studying ? `在修 ${g.studying}` : null]
                    .filter(Boolean)
                    .join(' · ');
                return `<button class="reg-hd" data-act="term" data-term="${g.term}">
                        <span class="reg-name">${QSC.panel.esc(g.label)}${g.current ? '<i>当前</i>' : ''}</span>
                        <span class="reg-meta">${QSC.panel.esc(meta)}</span>
                        <span class="reg-caret">${open ? '−' : '+'}</span>
                    </button>
                    ${open ? `<div class="reg-body">${g.courses.map((r) => QSC.panel.ovMini(r)).join('')}</div>` : ''}`;
            })
            .join('');

        const shown = (cur && !collapsed ? cur.courses : []).concat(cand);
        const waiting = shown.filter((r) => r.recoverable > 0 && !r.items).length;

        board.innerHTML = `${QSC.panel.ovHead(QSC.panel.ovSub())}
            <div class="ov-sum">${sumLine}</div>
            <div class="ov-body">
                ${curSec}
                ${slSec}
                <section class="sec ov-sec"><div class="sec-title">全部学期</div><div class="reg">${regRows}</div></section>
            </div>
            <div class="ft">
                <span class="dot"></span>
                <span>${d.fetchedAt ? QSC.panel.hhmm(d.fetchedAt) + ' 读取' : '刚读取'}${waiting ? ` · 明细待读 ${waiting}` : ''}</span>
                <span class="grow"></span>
                ${QSC.env.isCourseStudyPage() ? '<button data-act="view-course">返回本课</button>' : ''}
                <button data-act="scan">重新抓取</button>
            </div>`;

        QSC.panel.syncBall(s.avg != null ? s.avg : s.usualFull, s.avg != null ? '平时均' : '满分');
    },
};

/* ===== src/main.js ===== */
var QSC = (window.QSC = window.QSC || {});

QSC.app = {
    loading: false,
    lastKey: null,
    course: null,
    score: null,
    plan: null,
    AUTOSTART_KEY: 'qsc-chalk-autostart',

    DEBUG_KEY: 'qsc-chalk-debug',

    debugOn() {
        try {
            return localStorage.getItem(QSC.app.DEBUG_KEY) === '1';
        } catch (e) {
            return false;
        }
    },

    sleep(ms) {
        return new Promise((r) => setTimeout(r, ms));
    },

    waitFor(check, timeout, interval) {
        timeout = timeout || 10000;
        interval = interval || 150;
        return new Promise((resolve) => {
            const t0 = Date.now();
            const tick = () => {
                let ok = false;
                try {
                    ok = !!check();
                } catch (e) {
                    ok = false;
                }
                if (ok) return resolve(true);
                if (Date.now() - t0 > timeout) return resolve(false);
                QSC.vital.tick(interval).then(tick);
            };
            tick();
        });
    },

    domReady() {
        return !!document.querySelector('.course-name .label') && !!document.querySelector('a.score');
    },

    async readCourse(tries) {
        tries = tries || 6;
        let course = QSC.course.read();
        for (let i = 0; i < tries; i++) {
            const complete = course.ok && course.info.status && course.ids.teachplanCourseId;
            if (complete) return course;
            await QSC.app.sleep(350);
            course = QSC.course.read();
        }
        return course;
    },

    async readScore(course, tries) {
        tries = tries || 3;
        let score = await QSC.score.load(course);
        for (let i = 0; i < tries && !score.ok; i++) {
            await QSC.app.sleep(700);
            score = await QSC.score.load(course);
        }
        return score;
    },

    makePlan() {
        if (!QSC.app.course || !QSC.app.score) return null;
        const plan = QSC.planner.build(QSC.app.course, QSC.app.score);
        QSC.app.plan = plan;
        QSC.panel.render(QSC.app.course, QSC.app.score, plan);
        try {
            if (QSC.app.debugOn()) console.log('[chalk] 执行计划\n' + QSC.planner.describe(plan).join('\n'));
        } catch (e) {
        }
        return plan;
    },

    async reload() {
        if (QSC.app.loading) return;
        QSC.app.loading = true;
        try {
            await QSC.app.waitFor(() => QSC.app.domReady(), 12000);

            const course = await QSC.app.readCourse();
            if (!course.ok) {
                QSC.panel.renderError(null, null, `不在课程详情页（${course.reason}）`);
                return;
            }

            const score = await QSC.app.readScore(course);
            QSC.app.lastKey = `${course.ids.courseId}:${course.ids.teachplanCourseId}`;
            QSC.app.course = course;
            QSC.app.score = score;
            QSC.app.plan = null;
            QSC.panel.render(course, score, null);
            QSC.app.watch();
        } catch (e) {
            QSC.panel.renderError(null, null, '读取异常：' + e.message);
        } finally {
            QSC.app.loading = false;
        }
    },

    watch() {
        if (QSC.app._observer) return;
        const anchor = document.querySelector('.course-name');
        if (!anchor) return;
        let timer = null;
        const obs = new MutationObserver(() => {
            clearTimeout(timer);
            timer = setTimeout(() => {
                const cur = QSC.course.read();
                if (!cur.ok || !cur.info.status) return;
                const key = `${cur.ids.courseId}:${cur.ids.teachplanCourseId}`;
                if (key !== QSC.app.lastKey) QSC.app.reload();
            }, 400);
        });
        obs.observe(anchor, { childList: true, characterData: true, subtree: true });
        QSC.app._observer = obs;
    },

    async startStudy() {
        const cid = QSC.app.course && QSC.app.course.ids ? QSC.app.course.ids.courseId : null;
        if (QSC.store.running(cid)) {
            QSC.driver.stop();
            QSC.app.makePlan();
            return;
        }
        const plan = QSC.app.makePlan();
        if (!plan) {
            QSC.hud.mount();
            QSC.hud.msg('课程或成绩还没读到，稍后再试', true);
            return;
        }
        const courseware = plan.steps.find((s) => s.kind === 'courseware');
        const ebook = plan.steps.find((s) => s.kind === 'ebook');
        const quiz = plan.steps.find((s) => s.kind === 'quiz');
        if (!courseware && !ebook && !quiz) {
            QSC.hud.mount();
            QSC.hud.done('课件学习、网络资料与课程作业都已满分');
            return;
        }
        const res = QSC.driver.start();
        if (!res.ok) {
            QSC.hud.mount();
            QSC.hud.msg(res.message || '执行器启动失败', true);
        }
    },

    async loadOverview(force) {
        if (QSC.panel.ov.busy) return;
        const now = Date.now();
        if (force && QSC.app._ovAt && now - QSC.app._ovAt < 10000 && QSC.panel.ov.data && QSC.panel.ov.data.ok) {
            QSC.panel.view = 'overview';
            QSC.panel.renderOverview();
            return;
        }
        QSC.app._ovAt = now;
        QSC.panel.ov.busy = true;
        QSC.panel.view = 'overview';
        QSC.panel.renderOverviewLoading();
        try {
            const data = await QSC.list.load({ bar: QSC.list.readTermBar() }, force);
            QSC.panel.ov.data = data;
            QSC.panel.renderOverview();
            try {
                if (QSC.app.debugOn()) console.log('[chalk] 成绩总览\n' + QSC.panel.ovText());
            } catch (e) {
            }
            QSC.app.loadOverviewItems();
        } catch (e) {
            QSC.panel.ov.data = { ok: false, reason: 'exception', message: '读取异常：' + e.message };
            QSC.panel.renderOverview();
        } finally {
            QSC.panel.ov.busy = false;
        }
    },

    async loadOverviewItems() {
        const d = QSC.panel.ov.data;
        if (!d || !d.ok) return;
        const need = [];
        const seen = {};
        const push = (r) => {
            if (!r || !r.courseId || r.noUsual || seen[r.courseId]) return;
            if (!(r.recoverable > 0) || r.items || QSC.list.itemsOf(r)) return;
            seen[r.courseId] = 1;
            need.push(r);
        };
        (d.current ? d.current.courses : []).forEach(push);
        (d.candidates || []).slice(0, 6).forEach(push);
        if (!need.length) return;

        let changed = 0;
        for (const r of need) {
            if (QSC.list.budgetLeft() <= 0) break;
            const res = await QSC.list.detail(r);
            if (res.ok) {
                r.items = res.items;
                changed++;
            } else {
                break;
            }
        }
        if (changed) QSC.panel.renderOverview();
    },

    courseUrl(row) {
        const qs = [
            'classId=',
            `courseId=${encodeURIComponent(row.courseId)}`,
            row.teachPlanId ? `teachPlanId=${encodeURIComponent(row.teachPlanId)}` : '',
            row.periodId ? `periodId=${encodeURIComponent(row.periodId)}` : '',
            'tabType=home',
        ]
            .filter(Boolean)
            .join('&');
        return `https://${QSC.env.DEGREE_HOST}/${QSC.env.school()}/Student/Course/CourseStudy?${qs}`;
    },

    setAutostart(courseId) {
        try {
            localStorage.setItem(QSC.app.AUTOSTART_KEY, JSON.stringify({ courseId: String(courseId), at: Date.now() }));
            return true;
        } catch (e) {
            return false;
        }
    },

    takeAutostart(courseId) {
        let flag = null;
        try {
            flag = JSON.parse(localStorage.getItem(QSC.app.AUTOSTART_KEY) || 'null');
        } catch (e) {
            flag = null;
        }
        if (!flag || !flag.courseId) return false;
        try {
            localStorage.removeItem(QSC.app.AUTOSTART_KEY);
        } catch (e) {
        }
        if (String(flag.courseId) !== String(courseId)) return false;
        if (Date.now() - (flag.at || 0) > 180000) return false;
        return true;
    },

    startCourse(row) {
        if (!row || !row.courseId) return false;
        if (row.auto) QSC.app.setAutostart(row.courseId);
        location.href = QSC.app.courseUrl(row);
        return true;
    },

    maybeAutostart() {
        const cid = QSC.app.course && QSC.app.course.ids ? String(QSC.app.course.ids.courseId) : null;
        if (!cid) return false;
        if (!QSC.app.takeAutostart(cid)) return false;
        setTimeout(() => QSC.app.startStudy(), 700);
        return true;
    },

    showOverview() {
        if (QSC.panel.ov.data && QSC.panel.ov.data.ok) {
            QSC.panel.view = 'overview';
            QSC.panel.renderOverview();
            return;
        }
        QSC.app.loadOverview(false);
    },

    async start() {
        if (QSC.env.isFrozenPage()) {
            const left = QSC.env.frozenLeft();
            QSC.panel.mountNotice('账号被平台静默中', [
                left ? `还需 ${Math.ceil(left / 60)} 分钟才能进入学习界面` : '平台暂时不允许进入学习界面',
                '静默期间读不到课程、也记不上学习时长；等倒计时走完再继续。',
            ]);
            return;
        }
        if (QSC.env.isCourseListPage()) {
            QSC.panel.mount();
            QSC.panel.view = 'overview';
            QSC.panel.renderOverviewIdle();
            return;
        }
        if (QSC.env.isCourseShowPage()) {
            QSC.driver.bootShow();
            return;
        }
        if (QSC.env.isQuizPage()) {
            QSC.driver.bootQuiz();
            return;
        }
        if (!QSC.env.isCourseStudyPage()) return;
        QSC.panel.view = 'course';
        QSC.panel.mount();

        const q = QSC.env.query(location.search);
        if (q.tabType === 'materials') {
            QSC.driver.bootMaterials();
            QSC.app.reload();
            return;
        }

        await QSC.app.reload();
        QSC.driver.bootStudy();
        QSC.app.maybeAutostart();
    },
};

QSC.app.start();
})();
