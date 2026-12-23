/**
 * Triage 建议接口（Step 1：只读，不写 JIRA）
 *
 *   GET  /api/data/triage?project=DEMO-A        → 读最近一次生成的建议（缺失时实时算一次并落盘）
 *   POST /api/data/triage/run { project }       → 立即从 JIRA 实时重算并落盘（同一项目 60s 内节流）
 */
var express = require('express');
var router = express.Router();
var auth = require('../middleware/auth');
var triage = require('../lib/triage');

var _lastRun = {};                 // projectId -> ts
var THROTTLE_MS = 60 * 1000;

router.get('/triage', auth.authenticateToken, async function (req, res) {
    try {
        var project = req.query.project || '';
        if (!project) return res.status(400).json({ success: false, error: '缺少 project 参数' });
        var stored = triage.readStored(project);
        if (stored) {
            res.set('Cache-Control', 'no-store');
            return res.json(stored);
        }
        var fresh = await triage.computeAndStore(project);
        res.set('Cache-Control', 'no-store');
        res.json(fresh);
    } catch (e) {
        res.status(500).json({ success: false, error: e.message });
    }
});

router.post('/triage/run', auth.authenticateToken, async function (req, res) {
    try {
        var project = (req.body && req.body.project) || '';
        if (!project) return res.status(400).json({ success: false, error: '缺少 project 参数' });
        var ctx = triage.resolveContext(project);
        var now = Date.now();
        if (!req.body.force && _lastRun[ctx.projectId] && (now - _lastRun[ctx.projectId]) < THROTTLE_MS) {
            var stored = triage.readStored(project);
            if (stored) {
                stored.throttled = true;
                return res.json(stored);
            }
        }
        _lastRun[ctx.projectId] = now;
        var fresh = await triage.computeAndStore(project);
        res.set('Cache-Control', 'no-store');
        res.json(fresh);
    } catch (e) {
        res.status(500).json({ success: false, error: e.message });
    }
});

router.post('/triage/apply', auth.authenticateToken, auth.requireAdmin, async function (req, res) {
    try {
        var body = req.body || {};
        var project = body.project || '';
        var id = body.id || '';
        if (!project || !id) return res.status(400).json({ success: false, error: '缺少 project 或 id' });
        var actor = (req.user && (req.user.username || req.user.name)) || '';
        var result = await triage.applySuggestion(project, id, actor);
        res.set('Cache-Control', 'no-store');
        res.json(result);
    } catch (e) {
        res.status(500).json({ success: false, error: e.message });
    }
});

module.exports = router;
