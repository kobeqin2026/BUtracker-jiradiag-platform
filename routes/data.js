// Project data routes (read/write)

var express = require('express');
var router = express.Router();
var projects = require('../lib/projects');
var auth = require('../middleware/auth');
var logger = require('../lib/logger');
var dailySummary = require('../lib/daily-summary');
var diagnosis = require('../lib/diagnosis');

var loadProjectData = projects.loadProjectData;
var saveProjectData = projects.saveProjectData;
var loadProjects = projects.loadProjects;
var logOperation = logger.logOperation;

// ===== 客户端构建号 (2026-12-07) =====
// 由 index.html + 关键前端 js 的内容哈希生成: 每次部署前端, 构建号自动变化。
// 页面加载时取一次并存进 App.appBuild; 保存时随包回传。服务端比对不一致 → 409 BUILD_STALE,
// 新客户端收到后自动刷新页面。这样"还开着旧 JS 的标签页"不可能再用旧逻辑把别人的数据写回。
var APP_BUILD = (function () {
    try {
        var crypto = require('crypto');
        var fsx = require('fs');
        var pathx = require('path');
        var files = ['public/index.html', 'public/js/data.js', 'public/js/domains.js', 'public/js/bu-exit-criteria.js', 'public/js/import.js', 'public/js/utils.js'];
        var h = crypto.createHash('md5');
        files.forEach(function (f) {
            var p = pathx.join(__dirname, '..', f);
            if (fsx.existsSync(p)) h.update(fsx.readFileSync(p));
        });
        return h.digest('hex').slice(0, 10);
    } catch (e) {
        console.error('[Data] APP_BUILD 计算失败:', e.message);
        return 'dev';
    }
})();

// ===== 准出标准(buExitCriteria) 服务端权威合并 (2026-12-07) =====
// 背景: 长期不刷新的旧页面(或旧版 JS)保存整包快照时, 会把别的 domain 刚打的 pass 顶回 not-ready。
// 实测 12-07 09:22 / 09:56 各发生一次(09:56 那次紧跟在 409 client=966 server=1213 之后),
// 一次性抹掉 Board/PCIE/KMD/UMD/Video 6 行 pass —— 用户感受就是"准出标准又没保存住"。
// 口径: 客户端只提交"本页真的改过/删过的行"(criteriaDirtyIds / criteriaDeletedIds, 行上带 updatedAt),
// 其余行一律以服务端为准。任何 stale 页面都无法回滚别人的准出标准。
function criteriaFingerprint(list) {
    return (Array.isArray(list) ? list : []).map(function (c) {
        c = c || {};
        return [c.id || '', c.status || '', c.domain || '', c.criteria || '', c.owner || ''].join('\u0001');
    }).sort().join('\u0002');
}

function mergeCriteriaServerSide(serverList, clientList, dirtyIds, deletedIds) {
    var server = Array.isArray(serverList) ? serverList : [];
    var client = Array.isArray(clientList) ? clientList : [];
    var dirty = {}, deleted = {}, clientById = {};
    (dirtyIds || []).forEach(function (id) { if (id) dirty[id] = true; });
    (deletedIds || []).forEach(function (id) { if (id) deleted[id] = true; });
    client.forEach(function (c) { if (c && c.id) clientById[c.id] = c; });

    var out = [];
    server.forEach(function (s) {
        if (!s || !s.id) return;
        if (deleted[s.id]) return;                       // 本页删除过 → 不回灌
        var c = clientById[s.id];
        if (!c) { out.push(s); return; }                 // 客户端没带这行 → 服务端保留
        // 只有本页真的编辑过(dirty)才采信客户端版本。不用 updatedAt 排序: 存量行的 updatedAt 缺省为 0,
        // 按"客户端时间戳更大就赢"会让一个 stale 页面把它早先编辑过的旧值顶回服务端。
        out.push(dirty[s.id] ? c : s);
        delete clientById[s.id];
    });
    // 客户端新增的行(服务端不存在) → 追加
    Object.keys(clientById).forEach(function (id) {
        if (!deleted[id]) out.push(clientById[id]);
    });
    // 重排 index, 保持显示序号连续
    out.forEach(function (c, i) { c.index = i + 1; });
    return out;
}

function sameCriteriaSet(serverList, clientList) {
    return criteriaFingerprint(serverList) === criteriaFingerprint(clientList);
}

// ===== Domain 删除墓碑 (2026-12-10) =====
// 背景: domains 走"整包以客户端为准"(POST /api/data 第 2 步)，任何"删除之前加载、删除之后保存"的页面
// 都会把刚删掉的域整条写回来; 客户端 409 合并(mergeDomainsPreservingEdits)里"本地独有的域"也被当成
// 本页新增 push 回服务端。项目 A 的 SLT 就是这样反复复活: 11:22 admin 删除 → 11:31 ethernet 一次 stale
// 保存写回(v1321→v1326) → 13:48 再删 → 13:55 又回来(v1343→v1344)。
// 修法: 服务端维护删除台账 data.deletedDomains=[{id,name,deletedAt,deletedBy}]，写入时按 id 或规范化名称
//      剔除, 且与该域同名的准出标准行一并剔除; 客户端显式新建(domainAddedIds)时才清同名墓碑, 允许主动重建。
function normDomainName(s) {
    return String(s || '').trim().toLowerCase().replace(/[\s\-\/]/g, '');
}

function applyDomainTombstones(currentData, body, user) {
    var ledger = Array.isArray(currentData.deletedDomains) ? currentData.deletedDomains.slice() : [];
    var incoming = Array.isArray(currentData.domains) ? currentData.domains : [];
    var delIds = Array.isArray(body.domainDeletedIds) ? body.domainDeletedIds : [];
    var delNames = Array.isArray(body.domainDeletedNames) ? body.domainDeletedNames : [];
    var addIds = Array.isArray(body.domainAddedIds) ? body.domainAddedIds : [];
    var before = ledger.length;

    // ① 本页的新删除 → 记台账 (名称优先取客户端带来的, 否则从当前 domains 反查)
    delIds.forEach(function (id) {
        if (!id) return;
        if (ledger.some(function (t) { return t && t.id === id; })) return;
        var dm = incoming.find(function (d) { return d && d.id === id; });
        ledger.push({ id: id, name: dm ? String(dm.name || '') : '', deletedAt: new Date().toISOString(), deletedBy: user || '' });
    });
    delNames.forEach(function (nm) {
        var n = normDomainName(nm);
        if (!n) return;
        if (ledger.some(function (t) { return t && normDomainName(t.name) === n; })) return;
        ledger.push({ id: '', name: String(nm), deletedAt: new Date().toISOString(), deletedBy: user || '' });
    });

    // ② 客户端显式新建的同名/同 id 域 → 视为主动重建, 清墓碑 (domainAddedIds 只含本会话新建的 id)
    addIds.forEach(function (id) {
        var dm = incoming.find(function (d) { return d && d.id === id; });
        var n = dm ? normDomainName(dm.name) : '';
        ledger = ledger.filter(function (t) {
            if (!t) return false;
            if (t.id && t.id === id) return false;
            if (n && normDomainName(t.name) === n) return false;
            return true;
        });
    });

    // ③ 剔除命中墓碑的域
    var tombIds = {}, tombNames = {};
    ledger.forEach(function (t) {
        if (!t) return;
        if (t.id) tombIds[t.id] = true;
        if (t.name) tombNames[normDomainName(t.name)] = true;
    });
    var dropped = [];
    var kept = incoming.filter(function (d) {
        if (!d) return false;
        if (d.id && tombIds[d.id]) { dropped.push(d.name || d.id); return false; }
        if (d.name && tombNames[normDomainName(d.name)]) { dropped.push(d.name); return false; }
        return true;
    });
    currentData.domains = kept;

    // ④ 同名准出标准行一并剔除 (否则 stale 页面把域写回时它的准出标准也会被 append 回来)
    var crit = Array.isArray(currentData.buExitCriteria) ? currentData.buExitCriteria : [];
    var critKept = crit.filter(function (c) { return !(c && c.domain && tombNames[normDomainName(c.domain)]); });
    if (critKept.length !== crit.length) {
        currentData.buExitCriteria = critKept;
        currentData.buExitCriteria.forEach(function (c, i) { c.index = i + 1; });
    }

    // ⑤ 台账上限: 保留最近 200 条, 防止无限增长
    if (ledger.length > 200) ledger = ledger.slice(-200);
    currentData.deletedDomains = ledger;

    if (dropped.length) {
        console.log('[Data] 拒绝回灌已删除的 Domain: ' + dropped.join(',') + ' (ledger ' + before + '→' + ledger.length + ')');
    }
    return { dropped: dropped, ledger: ledger };
}

// ===== Domain 状态一致性: 准出标准全部 pass → completed + 记录 BU准出时间 =====
// 域名别名映射与前端 bu-exit-criteria.js 的 CRITERIA_DOMAIN_MAP 保持一致
var CRITERIA_DOMAIN_MAP = {
    'firmware': 'FW', 'pcie': 'PCIE', 'ethernet': 'ETH', 'diagnostic': 'Diag',
    'ucie': 'UCIE', 'iodie': 'IOD', 'iodieethernet': 'IOD', 'iodcl': 'IOD', 'iodieucie': 'IOD',
    // 2026-09-28: DFT 是独立域, 不归属 JTAG 域 —— 与前端 bu-exit-criteria.js 保持一致
    'dft': 'DFT'
};
function normDomainKey(s) {
    return String(s || '').trim().toLowerCase().replace(/[\s\-/]/g, '');
}
function domainKeyOf(name) {
    var norm = normDomainKey(name);
    return normDomainKey(CRITERIA_DOMAIN_MAP[norm] || name);
}
// 就地修正 data.domains:
//  全部pass → status=completed + endDate=当天(首次)
//  不再全部pass且当前completed → 回退 not-started + 清空 endDate (双向一致)
// 返回是否有变化
function reconcileDomainCompletion(data) {
    var changed = false;
    var now = new Date();
    var today = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0');
    var criteriaList = Array.isArray(data.buExitCriteria) ? data.buExitCriteria : [];
    (Array.isArray(data.domains) ? data.domains : []).forEach(function(dm) {
        var cList = criteriaList.filter(function(c) { return domainKeyOf(c.domain) === domainKeyOf(dm.name); });
        if (!cList.length) return;
        var total = cList.length;
        var satisfied = cList.filter(function(c) { return c.status === 'pass' || c.status === 'waiver'; }).length;
        var allPass = (satisfied === total);
        if (allPass) {
            // 自动完成: 仅从未被手动设置过状态(未开始/无状态)自动置完成; 手动状态一律尊重
            // (statusManual=true = 用户手动改过状态, 不覆盖 — 修复 not-started 被拉回, 2026-09-10)
            if (!dm.statusManual && dm.status !== 'completed' && dm.status !== 'in-progress' && dm.status !== 'blocked') {
                dm.status = 'completed'; dm.endDate = dm.endDate || today; changed = true;
            }
            else if (dm.status === 'completed' && !dm.endDate) { dm.endDate = today; changed = true; }
        } else if (dm.status === 'completed' && !dm.statusManual) {
            // 标准不再全部pass: 回退未开始 + 清空结束时间; 用户手动设的 completed 不自动回退
            dm.status = 'not-started';
            if (dm.endDate) dm.endDate = '';
            changed = true;
        }
    });
    return changed;
}

// GET /api/data - get project data
router.get('/', async function(req, res) {
    try {
        var projectId = req.query.project || (process.env['DAILY_PROJECT'] || 'demo-daily');
        var data = await loadProjectData(projectId);
        // 显示层一致性: 满足准出标准的 domain 显示为已完成+结束时间 (不落库, 下次保存时持久化)
        reconcileDomainCompletion(data);
        res.json(data);
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// GET /api/data/app-build - 当前部署的前端构建号 (公开, 页面加载时取一次)
router.get('/app-build', function (req, res) {
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.json({ success: true, build: APP_BUILD });
});

// POST /api/data - save project data (authenticated)
// 2026-12-07: 整个"读最新 → 校验版本 → 按行合并准出标准 → 写回"放进文件锁内原子执行。
// 原实现读盘在写盘之前, 两个并发保存各自基于旧快照写回, 后写者会抹掉前一次刚提交的行。
router.post('/', auth.authenticateToken, async function (req, res) {
    var projectId = req.body.projectId || req.query.project || (process.env['DAILY_PROJECT'] || 'demo-daily');
    var body = req.body;
    function httpError(status, payload) {
        var e = new Error(payload.message || ('HTTP ' + status));
        e.httpStatus = status;
        e.payload = payload;
        return e;
    }
    try {
        var outcome = await projects.mutateProjectData(projectId, function (currentData) {
            // 0) 构建号校验: 页面还是部署前的旧 JS → 直接拒绝并让前端自动刷新 (2026-12-07)
            //    旧 JS 的合并/写回逻辑有已知缺陷(整包快照回滚准出标准), 不能让它继续写生产数据。
            if (body.appBuild && body.appBuild !== APP_BUILD) {
                console.log('[Data] 页面构建号过期 project=' + projectId + ' client=' + body.appBuild + ' server=' + APP_BUILD);
                throw httpError(409, {
                    success: false, stale: true, code: 'BUILD_STALE',
                    message: '页面版本已更新，请刷新页面后重试',
                    currentData: currentData, build: APP_BUILD
                });
            }

            // 乐观并发版本校验 (Option A): 防止"整包覆盖丢数据" (lost update)
            // 客户端保存时携带它加载到的 data.version; 与服务端**锁内最新** version 不一致
            // → 409, 不覆盖, 由前端合并重试
            var clientVersion = (body && typeof body.version === 'number') ? body.version : undefined;
            var serverVersion = (currentData && typeof currentData.version === 'number') ? currentData.version : undefined;
            if (clientVersion === undefined) {
                console.log('[Data] 客户端未携带数据版本(疑似旧页面/脏快照), 按冲突拒绝 project=' + projectId);
                throw httpError(409, {
                    success: false, stale: true,
                    message: '数据版本缺失，请刷新后重新提交',
                    currentData: currentData
                });
            }
            if (serverVersion !== undefined && clientVersion !== serverVersion) {
                console.log('[Data] 乐观并发冲突(版本不匹配) project=' + projectId + ' client=' + clientVersion + ' server=' + serverVersion);
                throw httpError(409, {
                    success: false, stale: true,
                    message: '数据已在别处更新，请刷新后重新提交',
                    currentData: currentData
                });
            }

            // 1) 准出标准: 服务端权威合并 —— 只有本页真正改过/删过的行才采用客户端版本
            var serverCriteria = Array.isArray(currentData.buExitCriteria) ? currentData.buExitCriteria : [];
            if (body.criteriaEpoch === 'v2') {
                var before = JSON.stringify(serverCriteria);
                currentData.buExitCriteria = mergeCriteriaServerSide(serverCriteria, body.buExitCriteria || [], body.criteriaDirtyIds || [], body.criteriaDeletedIds || []);
                if (JSON.stringify(currentData.buExitCriteria) !== before) {
                    console.log('[Data] 准出标准按行合并 project=' + projectId + ' dirty=' + ((body.criteriaDirtyIds || []).length) + ' deleted=' + ((body.criteriaDeletedIds || []).length));
                }
            } else if (!sameCriteriaSet(serverCriteria, body.buExitCriteria || [])) {
                // 旧客户端(未升级)想改准出标准 → 拒绝, 让它刷新后走新逻辑; 否则会整包回滚别人的 pass
                console.log('[Data] 旧客户端提交了不同的准出标准, 拒绝并要求刷新 project=' + projectId);
                throw httpError(409, {
                    success: false, stale: true, code: 'CRITERIA_CLIENT_STALE',
                    message: '准出标准保存方式已升级，请刷新页面后重试',
                    currentData: currentData, build: APP_BUILD
                });
            } else {
                currentData.buExitCriteria = serverCriteria;   // 旧客户端没动准出标准 → 保留服务端版本
            }

            // 2) 其余板块: 整包以客户端为准(与原有语义一致)
            currentData.domains = body.domains || [];
            currentData.bugs = body.bugs || [];
            currentData.dailyProgress = body.dailyProgress || [];

            // 2.5) Domain 删除墓碑 (2026-12-10): 已删除的域(及其准出标准行)不允许被 stale 页面写回
            var tomb = applyDomainTombstones(currentData, body, req.user.username);

            // 3) 状态一致性(权威): 准出标准全部pass的domain → completed + endDate=当天
            var reconciled = reconcileDomainCompletion(currentData);
            if (reconciled) {
                console.log('[Data] 保存时自动完成满足准出标准的Domain: ' + projectId);
            }

            // 4) 推进版本号 (客户端保存成功后会写回此值)
            currentData.version = (serverVersion !== undefined ? serverVersion : 0) + 1;
            return {
                reconciled: reconciled, version: currentData.version,
                buExitCriteria: currentData.buExitCriteria,
                domains: currentData.domains,                    // 权威域列表 (剔除墓碑后) → 页面据此收敛
                deletedDomains: currentData.deletedDomains || [],
                droppedDomains: tomb.dropped
            };
        });

        logOperation(req.user.username, 'UPDATE', 'project-data', { projectId: projectId });
        console.log('Saved data for project: ' + projectId);
        res.json({
            success: true, message: 'Data saved successfully', reconciled: outcome.reconciled,
            version: outcome.version, buExitCriteria: outcome.buExitCriteria,
            domains: outcome.domains, deletedDomains: outcome.deletedDomains, droppedDomains: outcome.droppedDomains
        });
    } catch (error) {
        if (error && error.httpStatus) {
            return res.status(error.httpStatus).json(error.payload);
        }
        logOperation(req.user.username, 'ERROR', 'project-data', { error: error.message });
        res.status(500).json({ success: false, error: error.message });
    }
});

// JIRA 测试用例进度安全获取: 一键总结不能因为 JIRA 超时/无权限/项目未配置就整体失败
// 返回 {ok:true, projects, byComponent} 或 {ok:false, error} → 骨架里标记用例数据不可用
async function loadTestcaseProgressSafe(projectId) {
    try {
        var r = await computeTestcaseProgress(projectId, '');
        return { ok: true, projects: r.projects, byComponent: r.byComponent };
    } catch (e) {
        console.error('[DailySummary] JIRA 用例进度获取失败:', e.message);
        return { ok: false, error: e.message };
    }
}

// 生成每日总结 (规则骨架 + LLM 润色) — 供路由与定时自动总结复用
async function generateDailySummaryInternal(projectId, date, time) {
    var data = await loadProjectData(projectId);

    // 项目元信息 (BU执行时间)
    var projectInfo = {};
    try {
        var projectList = await projects.loadProjects();
        var found = (projectList || []).find(function(p) { return p.id === projectId; });
        if (found) {
            projectInfo = {
                name: found.name || projectId,
                description: found.description || '',
                startDate: found.startDate || '',
                endDate: found.endDate || ''
            };
        }
    } catch (e) {
        console.error('[DailySummary] load projects info error:', e.message);
    }

    // 1. 规则骨架 (纯规则, 保证准确; time 决定当日快照口径)
    //    JIRA 用例进度 (按域) 进入骨架 → LLM 与前端都拿到与 Domain 概览同一份数字
    var tc = await loadTestcaseProgressSafe(projectId);
    var skeleton = dailySummary.buildDailySkeleton(data, date, projectInfo, time, tc);
    var skeletonText = dailySummary.skeletonToText(skeleton);

    // 2. LLM 润色 (失败降级: aiFailed=true, 前端只展示规则版)
    var ai = null;
    var aiFailed = false;
    try {
        ai = await diagnosis.summarizeDailyStatus(skeleton, skeletonText);
        if (!ai.overallStatus && (!ai.domainSummaries || ai.domainSummaries.length === 0)) {
            aiFailed = true;
            ai = null;
        }
    } catch (err) {
        console.error('[DailySummary] LLM 润色失败,降级为规则版:', err.message);
        aiFailed = true;
        ai = null;
    }

    return { success: true, date: date, time: time, skeleton: skeleton, ai: ai, aiFailed: aiFailed };
}

// POST /api/data/daily-summary - 一键总结 daily bringup 状态 (手动/人为触发)
router.post('/daily-summary', auth.authenticateToken, async function(req, res) {
    try {
        var projectId = (req.body && req.body.projectId) || req.query.project || (process.env['DAILY_PROJECT'] || 'demo-daily');
        var date = (req.body && req.body.date) || new Date().toISOString().split('T')[0];
        var time = (req.body && req.body.time) || '';
        var result = await generateDailySummaryInternal(projectId, date, time);
        res.json(result);
    } catch (error) {
        console.error('[DailySummary] error:', error.message);
        res.status(500).json({ success: false, error: error.message });
    }
});

// GET /api/data/daily-summary/history?project=xxx - 递增式历史总结列表 (按 date+time 升序, 轻量字段)
router.get('/daily-summary/history', auth.authenticateToken, async function(req, res) {
    try {
        var projectId = req.query.project || (process.env['DAILY_PROJECT'] || 'demo-daily');
        var list = await projects.loadDailySummaries(projectId);
        var items = list.map(function(r) {
            var skel = r.skeleton || {};
            var crit = skel.criteria || {};
            return {
                date: r.date,
                time: r.time || '',
                createdAt: r.createdAt,
                updatedAt: r.updatedAt,
                aiFailed: !!r.aiFailed,
                overview: (r.ai && r.ai.overallStatus) ? r.ai.overallStatus : '',
                counts: {
                    domains: (skel.domainSummaries || []).length,
                    criticalBugs: (skel.criticalBugs || []).length,
                    allBugs: (skel.allBugs || []).length,
                    criteriaTotal: crit.total || 0,
                    criteriaPass: crit.pass || 0
                }
            };
        });
        res.json({ success: true, items: items });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// GET /api/data/daily-summary/history/:date?project=xxx - 指定日期的全部快照 (同一天多次更新 → 多个时刻)
router.get('/daily-summary/history/:date', auth.authenticateToken, async function(req, res) {
    try {
        var projectId = req.query.project || (process.env['DAILY_PROJECT'] || 'demo-daily');
        var list = await projects.loadDailySummaries(projectId);
        var found = list.filter(function(r) { return r.date === req.params.date; });
        if (!found.length) return res.status(404).json({ success: false, error: '该日期暂无历史总结' });
        res.json({ success: true, date: req.params.date, items: found });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// POST /api/data/daily-summary/save - 保存/更新一条历史总结
// 键 = project+date+time: 同日期同时刻 → 覆盖更新; 同日期不同时刻(多次更新) → 新增快照 (递增存储)
// Body: { projectId, date: 'YYYY-MM-DD', time: 'HH:MM'(可选), aiFailed, skeleton, ai }
router.post('/daily-summary/save', auth.authenticateToken, async function(req, res) {
    try {
        var projectId = (req.body && req.body.projectId) || req.query.project || (process.env['DAILY_PROJECT'] || 'demo-daily');
        if (!req.body || !req.body.date || !req.body.skeleton) {
            return res.status(400).json({ success: false, error: '缺少 date 或 skeleton' });
        }
        var record = {
            projectId: projectId,
            date: req.body.date,
            time: (req.body && req.body.time) || '',
            aiFailed: !!req.body.aiFailed,
            skeleton: req.body.skeleton,
            ai: req.body.ai || null,
            generatedBy: (req.user && req.user.username) || ''
        };
        var result = await projects.upsertDailySummary(projectId, record);
        logOperation(req.user.username, 'CREATE', 'daily-summary-history', { projectId: projectId, date: record.date, time: record.time, mode: result.mode });
        console.log('[DailySummary] history ' + result.mode + ' for ' + projectId + ' @ ' + record.date + ' ' + record.time + ' (dayCount=' + result.dayCount + ')');
        res.json({ success: true, mode: result.mode, date: record.date, time: record.time, dayCount: result.dayCount });
    } catch (error) {
        logOperation(req.user.username, 'ERROR', 'daily-summary-history', { error: error.message });
        res.status(500).json({ success: false, error: error.message });
    }
});

// ===== 全天归纳共享逻辑 (供 summarize-day 路由与邮件导出复用, 单一来源) =====
// 返回 { summary, aiFailed, snapshots, skeleton, projectInfo, snaps }
// 说明: 逻辑由原 summarize-day 路由主体抽取而来, LLM 失败降级规则版 perDomains
async function summarizeDayInternal(projectId, date) {
    // 1) 实时数据: 该日全部进度 (不依赖历史快照 → 新添加的进度也纳入归纳)
    var data = await loadProjectData(projectId);
    var projectInfo = null;
    try {
        var found = (await projects.loadProjects()).find(function(p) { return p.id === projectId; });
        if (found) {
            projectInfo = {
                name: found.name || projectId,
                description: found.description || '',
                startDate: found.startDate || '',
                endDate: found.endDate || ''
            };
        }
    } catch (e) { console.error('[DailySummary] summarize load projects info error:', e.message); }
    if (!projectInfo) projectInfo = { name: projectId, description: '', startDate: '', endDate: '' };
    // 全天快照口径 (无 time = 当天全部记录); JIRA 用例进度与一键总结同源
    var tcDay = await loadTestcaseProgressSafe(projectId);
    var skeleton = dailySummary.buildDailySkeleton(data, date, projectInfo, '', tcDay);

    // 2) 历史快照 AI 参考 (该日已有快照 → 附概览时间线; 无快照也能工作)
    var snaps = [];
    try { snaps = (await projects.loadDailySummaries(projectId)).filter(function(r) { return r.date === date; }); } catch (e) { snaps = []; }

    // 3) 拼 LLM 上下文: 实时规则文本(去HTML) + 历史快照 AI 摘要
    var L = [];
    L.push('以下是 ' + date + ' 当天全部实时进度数据' + (snaps.length ? ('，以及该日 ' + snaps.length + ' 个历史总结快照的AI概览') : '') + '，请归纳这份全天进展汇总。');
    try {
        var rulesText = String(dailySummary.skeletonToText(skeleton)).replace(/<[^>]+>/g, '').replace(/\s+\n/g, '\n').substring(0, 5000);
        L.push('【当天实时数据】\n' + rulesText);
    } catch (e) { L.push('【当天实时数据】(构建失败: ' + e.message + ')'); }
    if (snaps.length) {
        var tl = snaps.map(function(s) {
            var aiLine = (s.ai && s.ai.overallStatus) ? String(s.ai.overallStatus).replace(/\s+/g, ' ').trim() : '(该快照为规则版)';
            return (s.time || '全天') + ' 快照: ' + aiLine;
        }).join('\n');
        L.push('【该日历史时刻快照 AI 概览】\n' + tl);
    }
    var dayMarkdown = L.join('\n\n');

    // 4) 规则派生摘要 (实时骨架; LLM 失败时的降级信息源)
    var domSummaries = skeleton.domainSummaries || [];
    var crit = skeleton.criteria || {};
    var lastSnap = snaps.length ? snaps[snaps.length - 1] : null;
    var derived = {
        mode: lastSnap ? (lastSnap.aiFailed ? '规则版' : 'AI版') : '实时版',
        lastTime: lastSnap ? (lastSnap.time || '全天') : '全天',
        lastOverall: (lastSnap && lastSnap.ai && lastSnap.ai.overallStatus) ? lastSnap.ai.overallStatus : '',
        activeDomains: domSummaries.filter(function(d) { return d.dayProgress && d.dayProgress.length; }).length,
        totalDomains: domSummaries.length,
        criteria: { total: crit.total || 0, pass: crit.pass || 0, fail: crit.fail || 0, notReady: crit.notReady || 0, allPass: !!crit.allPass },
        criticalBugs: (skeleton.criticalBugs || []).length,
        allBugs: (skeleton.allBugs || []).length
    };

    var summary = null;
    var aiFailed = false;
    try {
        summary = await diagnosis.summarizeDailyDay(dayMarkdown);
        if (!summary || !summary.dayOverview) { summary = null; aiFailed = true; }
    } catch (err) {
        console.error('[DailySummary] summarize LLM 失败,降级为规则版:', err.message);
        summary = null;
        aiFailed = true;
    }

    // 5) 降级: 规则版 (实时进度要点 + 快照 AI 摘要, 保证内容不为空)
    if (!summary) {
        var ruleHighlights = [];
        var ruleRisks = [];
        var rulePerDomains = [];
        domSummaries.forEach(function(dm) {
            (dm.dayProgress || []).forEach(function(p) {
                var t = (p.time ? '[' + p.time + '] ' : '');
                if (p.workDone) ruleHighlights.push(dm.name + ' ' + t + p.workDone);
                if (p.nextSteps) ruleHighlights.push(dm.name + ' 下一步: ' + p.nextSteps);
                if (p.blockers) ruleRisks.push(dm.name + ' 阻塞: ' + p.blockers);
            });
            // 规则压缩: 每个有进度的 domain 一条归纳句 (分号合并记录)
            if (dm.dayProgress && dm.dayProgress.length) {
                var parts = dm.dayProgress.map(function(p) {
                    var s = (p.time ? p.time + ' ' : '') + p.workDone;
                    if (p.nextSteps) s += '(下一步:' + p.nextSteps + ')';
                    if (p.blockers) s += '(阻塞:' + p.blockers + ')';
                    return s;
                });
                rulePerDomains.push({ domain: dm.name, summary: parts.join('；') });
            }
        });
        snaps.forEach(function(s) {
            if (s.ai && s.ai.overallStatus) {
                ruleHighlights.push('[' + (s.time || '全天') + '快照] ' + String(s.ai.overallStatus).replace(/\s+/g, ' ').trim());
            }
        });
        summary = {
            dayOverview: '当天共 ' + ruleHighlights.length + ' 条进度记录' + (snaps.length ? (' / ' + snaps.length + ' 个时刻快照') : '') + '，详见"主要进展"。',
            highlights: ruleHighlights,
            risks: ruleRisks,
            nextSteps: [],
            perDomains: rulePerDomains
        };
    }
    summary.derived = derived;
    // 快照索引
    var snapshotList = snaps.map(function(s) {
        return {
            time: s.time || '全天',
            aiFailed: !!s.aiFailed,
            overall: (s.ai && s.ai.overallStatus) ? String(s.ai.overallStatus).replace(/\s+/g, ' ').trim().slice(0, 80) : ''
        };
    });
    return { summary: summary, aiFailed: aiFailed, snapshots: snapshotList, skeleton: skeleton, projectInfo: projectInfo, snaps: snaps };
}

// POST /api/data/daily-summary/summarize-day - 全天 LLM 归纳汇总 (实时数据优先)
// 基于当天全部当前进度记录(实时, 含新增未生成快照的记录) + 历史时刻快照AI概览做归纳;
// LLM 失败降级规则版
// Body: { projectId, date: 'YYYY-MM-DD' }
// 返回: { success, date, summary: {dayOverview, highlights[], risks[], nextSteps[], derived}, aiFailed, snapshots: [{time, aiFailed, overall}] }
router.post('/daily-summary/summarize-day', auth.authenticateToken, async function(req, res) {
    try {
        var projectId = (req.body && req.body.projectId) || req.query.project || (process.env['DAILY_PROJECT'] || 'demo-daily');
        var date = (req.body && req.body.date) || '';
        if (!date) return res.status(400).json({ success: false, error: '缺少 date' });
        var r = await summarizeDayInternal(projectId, date);
        logOperation(req.user.username, 'CREATE', 'daily-summary-day', { projectId: projectId, date: date, snaps: r.snaps.length, realtime: true, aiFailed: r.aiFailed });
        res.json({ success: true, date: date, summary: r.summary, aiFailed: r.aiFailed, snapshots: r.snapshots });
    } catch (error) {
        logOperation(req.user.username, 'ERROR', 'daily-summary-day', { error: error.message });
        res.status(500).json({ success: false, error: error.message });
    }
});

// ===== 前日增量"邮件正文"生成 (subject + body, 供手动发送; 不真正发信) =====
// 复用 summarizeDayInternal + renderDaySummaryMarkdown, 服务端单一渲染来源
async function buildEmailContent(projectId, date) {
    var r = await summarizeDayInternal(projectId, date);
    var projectName = (r.projectInfo && r.projectInfo.name) || projectId;
    var buDay = dailySummary.buDayOf(date, r.projectInfo);
    var subject = '【GPU Bring-up】' + projectName + ' Daily 状态总结 — ' + date + (buDay ? '（' + buDay + '）' : '');
    var body = dailySummary.renderDaySummaryMarkdown(date, r.snapshots, r.summary, r.aiFailed, r.skeleton, domainKeyOf);
    return { subject: subject, body: body, date: date, aiFailed: r.aiFailed };
}

// POST /api/data/daily-summary/mail-export - 生成"前日增量"邮件正文 (subject+body)
// Body: { projectId, date: 'YYYY-MM-DD' } (date 通常为"前日", 前端默认昨天)
// 返回: { success, subject, body, date, aiFailed }
router.post('/daily-summary/mail-export', auth.authenticateToken, async function(req, res) {
    try {
        var projectId = (req.body && req.body.projectId) || req.query.project || (process.env['DAILY_PROJECT'] || 'demo-daily');
        var date = (req.body && req.body.date) || '';
        if (!date) return res.status(400).json({ success: false, error: '缺少 date' });
        var r = await buildEmailContent(projectId, date);
        logOperation(req.user.username, 'CREATE', 'daily-summary-mail', { projectId: projectId, date: date, aiFailed: r.aiFailed });
        res.json({ success: true, subject: r.subject, body: r.body, date: r.date, aiFailed: r.aiFailed });
    } catch (error) {
        logOperation(req.user.username, 'ERROR', 'daily-summary-mail', { error: error.message });
        res.status(500).json({ success: false, error: error.message });
    }
});

// POST /api/data/daily-summary/mail-export/msg - 生成 .msg (Outlook 邮件文件) 下载
// Body: { projectId, date, subject, body }  (subject/body 为前端当前填写值, 单一来源)
// 返回: application/octet-stream attachment (xxx.msg); 由 gen_msg.py (纯标准库) 生成
var cp = (function() { try { return require('child_process'); } catch (e) { return null; } })();
var osMod = (function() { try { return require('os'); } catch (e) { return null; } })();
var fsMod = (function() { try { return require('fs'); } catch (e) { return null; } })();
var pathMod = (function() { try { return require('path'); } catch (e) { return null; } })();

router.post('/daily-summary/mail-export/msg', auth.authenticateToken, async function(req, res) {
    try {
        var subject = (req.body && req.body.subject) || '';
        var body = (req.body && req.body.body) || '';
        var date = (req.body && req.body.date) || '';
        var projectId = (req.body && req.body.projectId) || (req.query.project) || '';
        if (!subject || !body) return res.status(400).json({ success: false, error: '缺少 subject/body' });

        var scriptPath = pathMod.join(__dirname, '..', 'scripts', 'gen_msg.py');
        var tmpOut = pathMod.join(osMod.tmpdir(), 'gpu-msg-' + Date.now() + '-' + Math.random().toString(36).slice(2) + '.msg');
        var sender = process.env.MAIL_SENDER || 'sender@example.com';

        if (!cp || !fsMod.existsSync(scriptPath)) {
            return res.status(500).json({ success: false, error: '.msg 生成器不可用 (scripts/gen_msg.py 缺失)' });
        }

        // 用 stdin JSON 传 (避免中文/特殊字符 shell 转义问题)
        var payload = JSON.stringify({ subject: subject, body: body, sender: sender });
        var spawnSync = cp.spawnSync;
        var pr = spawnSync('python3', [scriptPath, '-', tmpOut], {
            input: payload, encoding: 'utf8', timeout: 20000, maxBuffer: 4 * 1024 * 1024
        });
        if (pr.error) throw new Error('python3 执行失败: ' + pr.error.message);
        if (pr.status !== 0) throw new Error('gen_msg 退出码 ' + pr.status + ': ' + ((pr.stderr || '').trim() || '?'));
        if (!fsMod.existsSync(tmpOut)) throw new Error('gen_msg 未产出文件');

        var buf = fsMod.readFileSync(tmpOut);
        fsMod.rmSync(tmpOut, { force: true });

        var safeName = (projectId || 'gpu').replace(/[^A-Za-z0-9_-]/g, '') + '-' + (date || 'daily') + '.msg';
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('Content-Disposition', 'attachment; filename="' + safeName + '"');
        res.setHeader('Content-Length', String(buf.length));
        logOperation(req.user.username, 'CREATE', 'daily-summary-mail-msg', { projectId: projectId, date: date, bytes: buf.length });
        return res.end(buf);
    } catch (error) {
        logOperation(req.user.username, 'ERROR', 'daily-summary-mail-msg', { error: error.message });
        if (!res.headersSent) res.status(500).json({ success: false, error: error.message });
        else res.end();
    }
});

// ===== 测试用例进度 (BU测试计划 JIRA Sub-task 统计, 组件=Domain) =====
// 数据源: JIRA 项目 (domain.jiraProject, 缺省见 env DOMAIN_SOURCE_PROJECT)
// 语义: 每个 domain 的测试用例 = 该项目下挂组件=域名 的 Sub-task 用例
// 状态映射 (JIRA workflow: Opened → 进行中 → Validated/Blocked/WAIVED):
//   Validated → done(执行完毕); 进行中/Blocked → inprogress(执行中); Opened → todo(待执行); WAIVED → waived(豁免)
var JIRA_BASE = process.env['JIRA_BASE_URL'] || 'https://jira.example.com';
var JIRA_PAT = process.env['JIRA_PAT'] || '';
var DEFAULT_TC_PROJECT = process.env['DOMAIN_SOURCE_PROJECT'] || 'DEMO-TC';
// 域名→JIRA组件真实名 别名 (组件名与域概览名不一致时; 键=normDomainKey(域名): 小写+去空白/横线)
// JIRA 组件名 'SW' ↔ 域概览 'SW Model'
var TC_COMPONENT_ALIAS = { 'swmodel': 'SW' };

function jiraGet(path) {
    return new Promise(function(resolve) {
        var https = require('https');
        var u = new URL(JIRA_BASE + path);
        var req = https.request({
            hostname: u.hostname,
            path: u.pathname + u.search,
            method: 'GET',
            headers: { 'Authorization': 'Bearer ' + JIRA_PAT, 'Accept': 'application/json' }
        }, function(resp) {
            var buf = '';
            resp.setEncoding('utf8');
            resp.on('data', function(c) { buf += c; });
            resp.on('end', function() {
                try {
                    var j = JSON.parse(buf);
                    if (resp.statusCode < 200 || resp.statusCode >= 300) {
                        resolve({ ok: false, status: resp.statusCode, error: j.errorMessages ? j.errorMessages.join('; ') : buf.slice(0, 200) });
                    } else {
                        resolve({ ok: true, data: j });
                    }
                } catch (e) {
                    resolve({ ok: false, status: resp.statusCode, error: 'JSON parse failed' });
                }
            });
        });
        req.setTimeout(30000, function() { req.destroy(); });
        req.on('error', function(e) { resolve({ ok: false, error: e.message }); });
        req.end();
    });
}

// 分页拉取全部 JIRA issue (fields 数组)
async function jiraSearchAll(jql, fields) {
    var all = [];
    var startAt = 0;
    var page = 100;
    var fieldStr = (fields || []).join(',');
    for (;;) {
        var q = '/rest/api/2/search?jql=' + encodeURIComponent(jql) +
            '&fields=' + encodeURIComponent(fieldStr) +
            '&startAt=' + startAt + '&maxResults=' + page;
        var r = await jiraGet(q);
        if (!r.ok) {
            throw new Error('JIRA查询失败: ' + (r.error || ('HTTP ' + r.status)));
        }
        var issues = (r.data && r.data.issues) || [];
        all = all.concat(issues);
        var total = (r.data && r.data.total) || 0;
        startAt += issues.length;
        if (startAt >= total || issues.length === 0) break;
    }
    return all;
}

// 收集某 Test Plan 及其 outward 关联(Relates)子 Test Plan 的树结构 (BFS: visited 防环, 深度≤4, 数量≤60)
// 与 kpi-portal collectPlanTree 同款语义 — 子计划用 issuelinks outwardIssue 表达
// 返回 {order:[key...], children:{parent:[child...]}, summary:{key:summary}}
// 为什么要 children/summary: 同一 component 可能被多个 Test Plan 复用 (项目 A: 两个域都用同一个组件),
// 只按 component 聚合会把两个计划的用例混到一个域, 另一个域永远匹配不到 → 需要"域 → 计划"的解析。
async function collectPlanTreeInfo(rootKey) {
    var info = { order: [rootKey], children: {}, summary: {}, visited: {} };
    info.visited[rootKey] = true;
    var level = [rootKey];
    for (var d = 0; d < 4 && level.length; d++) {
        if (info.order.length >= 60) break;
        var results = await Promise.all(level.map(function(k) {
            return jiraGet('/rest/api/2/issue/' + encodeURIComponent(k) + '?fields=issuelinks,summary')
                .then(function(r) {
                    return { key: k, fields: (r.ok && r.data && r.data.fields) ? r.data.fields : null };
                })
                .catch(function() { return { key: k, fields: null }; });
        }));
        var next = [];
        results.forEach(function(it) {
            var kids = [];
            if (it.fields) info.summary[it.key] = String(it.fields.summary || '');
            var links = (it.fields && it.fields.issuelinks) || [];
            links.forEach(function(l) {
                // 只跟 Relates（计划层级）；Cloners 是克隆溯源，指向源计划，跟着走会把源项目用例算进来
                if (!(l.type && l.type.name === 'Relates')) return;
                var ok = l.outwardIssue && l.outwardIssue.key;
                if (!ok) return;
                if (!info.visited[ok]) {
                    info.visited[ok] = true;
                    info.order.push(ok);
                    next.push(ok);
                }
                if (kids.indexOf(ok) === -1) kids.push(ok);
            });
            info.children[it.key] = kids;
        });
        level = next;
    }
    return info;
}

// 某 plan 的子树 key 集合(含自身) — DIAG 这类二级计划要靠它把子计划的用例一起算进来
function planSubtreeKeys(info, key) {
    var out = [], seen = {}, queue = [key];
    while (queue.length && out.length < 400) {
        var k = queue.shift();
        if (seen[k]) continue;
        seen[k] = true; out.push(k);
        (info.children[k] || []).forEach(function(c) { if (!seen[c]) queue.push(c); });
    }
    return out;
}

// 域名与计划标题的匹配: 按"词首"对齐, 不能是词中间的片段
//   ComputeLib → "<PROJECT> BU Computelib Test Plan" ✓ ; SW Model → "<PROJECT> BU SW Model Test Plan" ✓
//   CI → "BR2x8 BU PCIe Test Plan" ✗ (ci 在 pcie 词中间, 这种误配曾把 CI 域算成 23 条)
//   含中文的域名退化为包含匹配 (\\b 对 CJK 无效)
function planNameMatch(name, summary) {
    var nm = String(name || '').trim();
    var sm = String(summary || '');
    if (!nm || !sm) return 0;
    if (/[^\x00-\x7F]/.test(nm)) {
        return sm.toLowerCase().indexOf(nm.toLowerCase()) !== -1 ? nm.length : 0;
    }
    var tokens = nm.toLowerCase().split(/[^a-z0-9]+/).filter(function(t) { return t && t.length >= 2; });
    if (!tokens.length) return 0;
    for (var i = 0; i < tokens.length; i++) {
        var tk = tokens[i];
        var hit = new RegExp('(^|[^a-z0-9])' + escRe(tk), 'i').test(sm);
        // 单复数容错: Tools ↔ "Tool Test Plan" (只对 ≥4 字母的词做, 否则 ci → c 会误配)
        if (!hit && /s$/.test(tk) && tk.length - 1 >= 4) {
            hit = new RegExp('(^|[^a-z0-9])' + escRe(tk.slice(0, -1)), 'i').test(sm);
        }
        if (!hit) return 0;
    }
    return nm.length;
}

function escRe(t) {
    return String(t).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

var TC_AGG_FIELDS = ['total', 'done', 'fail', 'inprogress', 'todo', 'waived'];
function emptyAgg() { return { total: 0, done: 0, fail: 0, inprogress: 0, todo: 0, waived: 0 }; }
function addAgg(into, from) {
    TC_AGG_FIELDS.forEach(function(f) { into[f] += (from[f] || 0); });
    return into;
}
// 负责人归一(去括号别名/压缩空白) + 匹配: 一个计划里混了多个域的用例时(如 <PROJECT>-134 同时含 JTAG 与 Tools),
// 用「用例负责人 = 域 owner」把同一个计划/组件的用例拆给各自域。
function ownerKey(s) {
    return String(s || '').toLowerCase().replace(/[（(][^)）]*[)）]/g, '').replace(/[\s　]+/g, ' ').trim();
}
function ownerMatch(a, b) {
    var x = ownerKey(a), y = ownerKey(b);
    if (!x || !y) return false;
    if (x === y) return true;
    return x.indexOf(y) !== -1 || y.indexOf(x) !== -1;
}

// 测试用例状态归一: done=完成(Validated) / fail=失败(Blocked/受阻/Fail/失败) / inprogress=执行中(进行中) / todo=未执行(Opened) / waived=豁免(WAIVED)
// 进度条语义(对齐满足准出标准条): 绿=完成(pass) 红=失败(fail) 灰=未执行(todo); 执行中不渲染
function normalizeTestCaseStatus(status) {
    if (!status) return 'todo';
    var name = String(status.name || status || '').toLowerCase();
    if (name.indexOf('waive') !== -1 || name.indexOf('wont') !== -1) return 'waived';
    if (name.indexOf('valid') !== -1 || name.indexOf('done') !== -1 || name.indexOf('close') !== -1 || name.indexOf('resolve') !== -1) return 'done';
    if (name.indexOf('fail') !== -1 || name.indexOf('失败') !== -1 || name.indexOf('block') !== -1 || name.indexOf('受阻') !== -1) return 'fail';
    if (name.indexOf('progress') !== -1 || name.indexOf('进行中') !== -1 || name.indexOf('test') !== -1 || name.indexOf('review') !== -1 || name.indexOf('开发') !== -1) return 'inprogress';
    return 'todo';
}

// GET /api/data/testcase-progress?project=<项目>[&plan=<PLAN-1>] — 各 domain 测试用例进度 (组件=Domain)
// 数据源解析: 项目配置 projects.json 的 jiraProject/testPlan 优先;
//   无项目配置时回退 domain.jiraProject 分组(缺省 env); plan 未配置则统计项目全部 Sub-task。
// plan 树 = 顶层 Test Plan + outward(Relates)子 Test Plan; 用例限定 parent in 树内 key (BU 测试计划范围)
// 复用入口: 一键总结 / 全天归纳 / 邮件导出 都调用这一份, 保证"用例进度"口径单一来源
// @param {string} projectId - 项目 id (projects.json)
// @param {string} [planOverride] - 显式计划 key (仅当项目未配置 testPlan 时生效)
// @returns {Promise<{projects:Object, byComponent:Object}>}
async function computeTestcaseProgress(projectId, planOverride) {
        var data = await loadProjectData(projectId);
        var domains = Array.isArray(data.domains) ? data.domains : [];
        // 项目级配置 (jiraProject + testPlan)
        var projList = await loadProjects();
        var projCfg = (projList || []).find(function(p) { return p.id === projectId; }) || {};
        var cfgJiraProject = String(projCfg.jiraProject || '').trim().toUpperCase();
        var cfgPlan = String(projCfg.testPlan || '').trim().toUpperCase();
        var byProj = {};
        if (cfgJiraProject) {
            byProj[cfgJiraProject] = domains.slice();
        } else {
            // 回退: 按各 domain 自带的 jiraProject 分组 (缺省 env)
            domains.forEach(function(d) {
                var p = String(d.jiraProject || DEFAULT_TC_PROJECT).trim().toUpperCase();
                (byProj[p] = byProj[p] || []).push(d);
            });
        }
        var projects = {};   // {项目:{total, plan, planKeys, components:{原始组件名:agg}, planSummaries:{planKey:summary}}}
        var byComponent = {}; // {域名:{matched,source,plan,planSummary,component,total,done,fail,inprogress,todo,waived}}
        for (var p in byProj) {
            var planQuery = cfgJiraProject ? cfgPlan : String(planOverride || '').trim().toUpperCase();
            var jql, planInfo = null, parentAgg = {};
            if (planQuery) {
                planInfo = await collectPlanTreeInfo(planQuery);
                jql = 'project = ' + p + ' AND issuetype = Sub-task AND parent in (' + planInfo.order.join(', ') + ')';
            } else {
                jql = 'project = ' + p + ' AND issuetype = Sub-task';
            }
            var issues = await jiraSearchAll(jql, ['components', 'status', 'parent', 'assignee']);
            var compAgg = {}, pcAgg = {}, pcOwnerAgg = {};   // pcOwnerAgg = {计划: {组件: {ownerKey: agg}}}
            var pkOwnerAgg = {};                             // pkOwnerAgg = {计划: {ownerKey: agg}} 按 issue(不分组件)
            var ownerDisplay = {};                           // ownerKey → JIRA 原始 displayName(展示用)
            issues.forEach(function(iss) {
                var c = normalizeTestCaseStatus(iss.fields.status);
                var pk = (iss.fields.parent && iss.fields.parent.key) || '未挂计划';
                var ownName = String((iss.fields.assignee && iss.fields.assignee.displayName) || '').trim() || '未分配';
                var ok = ownerKey(ownName);
                ownerDisplay[ok] = ownerDisplay[ok] || ownName;
                var pa = parentAgg[pk] || (parentAgg[pk] = emptyAgg());
                pa.total++; pa[c]++;
                var poa = pkOwnerAgg[pk] || (pkOwnerAgg[pk] = {});
                var oa0 = poa[ok] || (poa[ok] = emptyAgg());
                oa0.total++; oa0[c]++;
                var perPlan = pcAgg[pk] || (pcAgg[pk] = {});
                var perOwner = pcOwnerAgg[pk] || (pcOwnerAgg[pk] = {});
                var comps = (iss.fields.components && iss.fields.components.length) ? iss.fields.components : [{ name: '未分配' }];
                comps.forEach(function(cp) {
                    var nm = String(cp.name || '未分配');
                    var st = compAgg[nm] || (compAgg[nm] = emptyAgg());
                    st.total++;
                    st[c]++;
                    var ps = perPlan[nm] || (perPlan[nm] = emptyAgg());
                    ps.total++;
                    ps[c]++;
                    var po = perOwner[nm] || (perOwner[nm] = {});
                    var oa = po[ok] || (po[ok] = emptyAgg());
                    oa.total++;
                    oa[c]++;
                });
            });
            // 每个计划(含其子树)的用例统计: planAgg 全量 / planCompAgg 分组件
            // 一个组件被两个计划共用时(项目 A 的 SW: 两个域各若干条), 只按组件算会把两个域算成同一个数
            var planAgg = {}, planCompAgg = {}, planOwnerAgg = {}, planCompOwnerAgg = {};
            if (planInfo) {
                planInfo.order.forEach(function(pk) {
                    var agg = emptyAgg(), cagg = {}, oagg = {}, ocagg = {};
                    planSubtreeKeys(planInfo, pk).forEach(function(k) {
                        if (parentAgg[k]) addAgg(agg, parentAgg[k]);
                        var m = pcAgg[k] || {};
                        Object.keys(m).forEach(function(cn) {
                            if (!cagg[cn]) cagg[cn] = emptyAgg();
                            addAgg(cagg[cn], m[cn]);
                        });
                        // 同一计划里按负责人拆分用: 计划级(不分组件) + 计划×组件级
                        var po = pkOwnerAgg[k] || {};
                        Object.keys(po).forEach(function(ow) {
                            if (!oagg[ow]) oagg[ow] = emptyAgg();
                            addAgg(oagg[ow], po[ow]);
                        });
                        var om = pcOwnerAgg[k] || {};
                        Object.keys(om).forEach(function(cn) {
                            if (!ocagg[cn]) ocagg[cn] = {};
                            Object.keys(om[cn]).forEach(function(ow) {
                                if (!ocagg[cn][ow]) ocagg[cn][ow] = emptyAgg();
                                addAgg(ocagg[cn][ow], om[cn][ow]);
                            });
                        });
                    });
                    planAgg[pk] = agg;
                    planCompAgg[pk] = cagg;
                    planOwnerAgg[pk] = oagg;
                    planCompOwnerAgg[pk] = ocagg;
                });
            }
            projects[p] = {
                total: issues.length, plan: planQuery || null,
                planKeys: planQuery ? planInfo.order.length : null,
                components: compAgg,
                planSummaries: planInfo ? planInfo.summary : {}
            };
            var ciIndex = {};
            Object.keys(compAgg).forEach(function(k) { ciIndex[String(k).toLowerCase()] = k; });
            // 域 → 用例统计: 默认按组件(与旧口径一致); 只有"一个组件被多个计划共用"或"该域没有组件"时才走计划口径
            // 第一遍: 每个域算组件/计划/基础统计; 第二遍: 同一计划下挂多个域时按「用例负责人 = 域 owner」拆开
            var items = [];
            byProj[p].forEach(function(d) {
                var dn = String(d.name || '');
                if (!dn) return;
                // ① 组件: 先精确 → 忽略大小写 → 别名表 (TC_COMPONENT_ALIAS)
                var key = compAgg[dn] ? dn : (ciIndex[String(dn).toLowerCase()] || '');
                if (!key) {
                    var alias = TC_COMPONENT_ALIAS[normDomainKey(dn)];
                    if (alias && compAgg[alias]) key = alias;
                }
                var compStats = (key && compAgg[key]) ? compAgg[key] : null;
                // ② 这个组件被哪些计划直接持有(>1 = 复用型组件, 必须按计划拆开)
                var holders = [];
                if (key && planInfo) {
                    planInfo.order.forEach(function(pk) {   // 只看"直接挂用例"的计划, 否则父计划经子树也算持有
                        if (pcAgg[pk] && pcAgg[pk][key]) holders.push(pk);
                    });
                }
                // ③ 计划匹配: 域数据显式 testPlan → 计划标题按词首含域名
                var planKey = '', source = 'component';
                var explicit = String(d.testPlan || '').trim().toUpperCase();
                if (explicit && planCompAgg[explicit]) { planKey = explicit; source = 'domain.testPlan'; }
                if (!planKey && planInfo) {
                    var bestLen = 0;
                    planInfo.order.forEach(function(pk) {
                        var score = planNameMatch(dn, planInfo.summary[pk]);
                        if (score > bestLen) { planKey = pk; bestLen = score; }
                    });
                    if (planKey) source = 'plan-name';
                }
                var planStats = (planKey && planAgg[planKey]) ? planAgg[planKey] : null;
                var planCompStats = (planKey && key && planCompAgg[planKey]) ? (planCompAgg[planKey][key] || null) : null;
                // 关联的计划: 显式/标题命中的优先; 否则该组件唯一持有它的那个计划(单计划时口径相同, 只是便于核对)
                var linkedPlan = planKey || (holders.length === 1 ? holders[0] : '');
                var base = {
                    plan: linkedPlan || null,
                    planSummary: linkedPlan ? String((planInfo && planInfo.summary[linkedPlan]) || '') : '',
                    component: key || null
                };
                var usePlan = false;
                if (planStats && planStats.total > 0) {
                    if (explicit) usePlan = true;
                    else if (!compStats) usePlan = true;                                              // 该域没有对应组件(如 ComputeLib → <PROJECT>-1016)
                    else if (holders.length > 1 && planCompStats && planCompStats.total > 0) usePlan = true;  // 组件共用, 按计划拆(SW Model vs ComputeLib)
                }
                items.push({
                    dn: dn, domain: d, key: key, holders: holders, planKey: planKey, source: source, explicit: explicit,
                    compStats: compStats, planStats: planStats, planCompStats: planCompStats,
                    linkedPlan: linkedPlan, base: base, usePlan: usePlan
                });
            });
            // 第二遍: 共用计划拆分 —— 一个 Test Plan 下混了多个域的用例时(典型: <PROJECT>-134 同时含 JTAG 与 Tools),
            // 用「用例负责人 = 域 owner」把统计拆给各自域。只在同计划有 ≥2 个域、且其中有域显式声明 testPlan 时启用,
            // 避免影响其它单域计划 / 标题匹配的既有口径。
            var planGroups = {};
            items.forEach(function(it) { if (it.linkedPlan) (planGroups[it.linkedPlan] = planGroups[it.linkedPlan] || []).push(it); });
            Object.keys(planGroups).forEach(function(pk) {
                var g = planGroups[pk];
                if (g.length < 2) return;
                if (!g.some(function(it) { return it.explicit; })) return;
                g.forEach(function(it) {
                    var pool = (it.usePlan || !it.key) ? (planOwnerAgg[pk] || null) : ((planCompOwnerAgg[pk] || {})[it.key] || null);
                    if (!pool) return;
                    var hit = null;
                    Object.keys(pool).forEach(function(ok2) { if (!hit && ownerMatch(it.domain.owner, ok2)) hit = ok2; });
                    if (!hit || !pool[hit] || !pool[hit].total) return;
                    it.ownerSplit = true;
                    it.ownerMatched = hit;
                    it.ownerStats = pool[hit];
                    it.ownerBreakdown = Object.keys(pool).map(function(k2) { return { owner: ownerDisplay[k2] || k2, total: pool[k2].total }; })
                        .sort(function(a, b) { return b.total - a.total; });
                });
            });
            items.forEach(function(it) {
                var dn = it.dn;
                if (it.ownerSplit) {
                    var splitSrc = (it.usePlan || !it.key) ? (it.source + '+owner-split') : 'component+owner-split';
                    byComponent[dn] = Object.assign({
                        matched: true, source: splitSrc, splitByOwner: true,
                        ownerMatched: it.ownerMatched, ownerBreakdown: it.ownerBreakdown
                    }, it.base, it.ownerStats);
                    return;
                }
                if (it.usePlan) {
                    byComponent[dn] = Object.assign({ matched: true, source: it.source }, it.base, it.planStats);
                    return;
                }
                if (it.compStats && it.compStats.total > 0) {
                    byComponent[dn] = Object.assign({ matched: true, source: 'component' }, it.base, it.compStats);
                    return;
                }
                if (it.planStats && it.planStats.total > 0) {
                    byComponent[dn] = Object.assign({ matched: true, source: it.source }, it.base, it.planStats);
                    return;
                }
                byComponent[dn] = Object.assign({ matched: false, source: 'none' }, it.base, emptyAgg());
            });
        }
        return { projects: projects, byComponent: byComponent };
}

router.get('/testcase-progress', async function(req, res) {
    try {
        var projectId = req.query.project || (process.env['DAILY_PROJECT'] || 'demo-daily');
        var planOverride = String(req.query.plan || '').trim().toUpperCase();
        var out = await computeTestcaseProgress(projectId, planOverride);
        res.json({ success: true, updatedAt: new Date().toISOString(), projects: out.projects, byComponent: out.byComponent });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});
router.computeTestcaseProgress = computeTestcaseProgress;

module.exports = router;
// 内部生成函数导出 (供 server.js 定时自动总结/邮件落盘复用)
router.generateDailySummaryInternal = generateDailySummaryInternal;
router.summarizeDayInternal = summarizeDayInternal;
router.buildEmailContent = buildEmailContent;
