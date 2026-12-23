#!/usr/bin/env node
/**
 * 每日 Triage 建议生成（只读，不写 JIRA）
 *
 *   用法: node scripts/triage-suggest.js [all | <project-id> | <JIRA-KEY> ...]
 *   输出: data/triage/<projectId>.json
 *   cron: 工作日 09:00 —— 见 crontab 里 triage-suggest 条目
 *
 *   all = 环境变量 TRIAGE_PROJECTS（逗号分隔）→ 回落 data/projects.json 里配置了 jiraProject 的项目
 */
var fs = require('fs');
var path = require('path');

// 加载 ~/skills/.env（与 ecosystem.config.js 同源）
var envFile = path.join(process.env.HOME || '.', 'skills', '.env');
if (fs.existsSync(envFile)) {
    fs.readFileSync(envFile, 'utf8').split('\n').forEach(function (line) {
        line = line.trim();
        if (line && line.charAt(0) !== '#' && line.indexOf('=') !== -1) {
            var idx = line.indexOf('=');
            var k = line.substring(0, idx).trim();
            var v = line.substring(idx + 1).trim();
            if (!process.env[k]) process.env[k] = v;
        }
    });
}

var triage = require('../lib/triage');

async function main() {
    var args = process.argv.slice(2);
    var list = [];
    if (args.length && args[0] !== 'all') {
        list = args;
    } else {
        list = String(process.env.TRIAGE_PROJECTS || '').split(',').map(function (s) { return s.trim(); }).filter(Boolean);
        if (!list.length) {
            try {
                var dataDir = path.join(__dirname, '..', 'data');
                var projFile = path.join(dataDir, 'projects.json');
                var projects = fs.existsSync(projFile) ? JSON.parse(fs.readFileSync(projFile, 'utf8')) : [];
                list = projects.filter(function (p) { return p && p.id && p.jiraProject; }).map(function (p) { return p.id; });
            } catch (e) { list = []; }
        }
    }
    if (!list.length) {
        console.log('没有待处理项目（设置环境变量 TRIAGE_PROJECTS，或先在 projects.json 里配置项目）');
        return;
    }
    var failed = 0;
    for (var i = 0; i < list.length; i++) {
        try {
            var r = await triage.computeAndStore(list[i]);
            console.log('[' + new Date().toISOString() + '] ' + r.project + ' (' + r.jiraProject + '): bugs ' +
                r.stats.bugsTotal + ' / open ' + r.stats.bugsOpen + ' / suggestions ' + r.stats.suggestions +
                ' | ' + JSON.stringify(r.stats.byRule));
        } catch (e) {
            failed++;
            console.error('[' + new Date().toISOString() + '] ' + list[i] + ' 失败: ' + e.message);
        }
    }
    if (failed) process.exitCode = 1;
}

main();
