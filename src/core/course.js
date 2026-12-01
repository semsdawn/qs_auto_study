/**
 * 读取当前课程详情页（CourseStudy）的课程信息与各类 ID。
 *
 * 只读 DOM，不发请求：课程名、学习状态、课程类别/时长/学分都在页头，
 * ID 一半在 URL 上、一半藏在 tab 链接里（teachplanCourseId 就只在 CourseScore 链接里出现）。
 *
 * 页面是异步渲染的，`QSC.app.readCourse()` 会拿这里的 `ok / info.status / ids.teachplanCourseId`
 * 做「读全了没有」的判定并重试，所以这三个字段不能省。
 */
var QSC = (window.QSC = window.QSC || {});

QSC.course = {
    /** 文本归一：全角空格/NBSP/换行压成一个空格，去首尾空白（全站共用这一份实现） */
    tidy(text) {
        return String(text == null ? '' : text)
            .replace(/[\s\u00a0]+/g, ' ')
            .trim();
    },

    // ===== 一、ID =====

    /**
     * URL 参数 → 主 ID 集合。
     * CourseStudy?classId=&courseId=3382&teachPlanId=533&periodId=26
     *
     * teachplanCourseId 不在 URL 上，它只出现在 tab 链接里
     * （CourseScore?courseId=3382&teachplanCourseId=15513），没有它就读不到成绩，
     * 所以这里顺手把所有 a[href] 扫一遍。
     */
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

    // ===== 二、页头信息 =====

    /** 课程名 + 学习状态（「在修」「已通过」「未修」） */
    readIdentity(doc) {
        const nameEl = doc.querySelector('.course-name .name') || doc.querySelector('.course-name');
        const labelEl = doc.querySelector('.course-name .label');
        const name = nameEl ? QSC.course.tidy(nameEl.textContent) : null;
        const status = labelEl ? QSC.course.tidy(labelEl.textContent) : null;
        return { name: name || null, status };
    },

    /**
     * `.course-detail` 里的「类别 / 时长 / 学分」等格子 → 键值表。
     * 每个格子是 <span>标签</span><p>值</p>，标签文案由平台决定，所以翻译成稳定 key。
     */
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

    // ===== 三、汇总读取 =====

    /**
     * 汇总读取（唯一对外入口）。
     *
     * 调用方要的东西只有三样：课程名/状态（面板标题和「推送修」判定）、
     * 一整套 ID（拼成绩接口、拼跳转链接）、以及 school（换站点不用改代码）。
     * 其他字段留在这里只是顺手带上，别指望它是稳定契约。
     *
     * @returns {{ok:boolean, reason?:string, school?:string, ids?:object, idList?:Array, info?:object}}
     */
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
            // 面板「各类 ID」那一栏直接照着渲染，空值在这里就过滤掉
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
                // 开课/结课时间目前不展示，留作调试时的现场证据
                startDate: fields.startDate || null,
                endDate: fields.endDate || null,
            },
        };
    },
};
