/**
 * Bug Triage 建议引擎（Step 1：只读建议，不写 JIRA）
 *
 * 输入：JIRA 实时 Bug 列表 + 项目 domain/owner 配置（data/<projectId>.json 的 domains[]）
 * 输出：data/triage/<projectId>.json —— 每条 Bug 的建议动作 / 依据 / 置信度
 *
 * 规则（可在 config/triage-rules.json 开关）：
 *   unassigned       未关闭且无 assignee → 建议 assign 域负责人（component → domain → owner）
 *   missingComponent 未关闭且无 component → 信息待补（无法判定域/负责人）
 *   missingPriority  未关闭且无优先级 → 信息待补
 *   silenceNudge     静默 > 1×/2× 心跳（复用 lib/sla.js 口径）→ 建议 comment 催进展
 *   fixOverdue       已开 > 修复 SLA（7/14/30/60）→ 建议 comment 要 ETA / 或打 sla-paused
 *   resolvedVerify   状态 ∈ fixedStatuses 且 > N 工作日无更新 → 建议 comment @reporter 验证
 *   labelClose       label ∈ closeLabels（duplicate/wont_fix/...）→ 建议流转 Closed/Rejected
 */
var fs = require('fs');
var path = require('path');
var crypto = require('crypto');
var http = require('http');
var https = require('https');
var url = require('url');
var jiraConfig = require('./jiraConfig');
var sla = require('./sla');

var ROOT = path.join(__dirname, '..');
var DATA_DIR = path.join(ROOT, 'data');
var CONFIG_FILE = path.join(ROOT, 'config', 'triage-rules.json');

var JIRA_FIELDS = 'summary,description,status,assignee,reporter,priority,components,labels,created,updated,resolution,resolutiondate';
var SEV_RANK = { highest: 0, high: 1, medium: 2, low: 3, lowest: 4 };
var RULE_LABEL = {
    unassigned: '补 assignee',
    missingComponent: '补 component',
    missingPriority: '补优先级',
    silenceNudge: '催进展（心跳超期）',
    fixOverdue: '提醒修复超期',
    resolvedVerify: '请 reporter 验证',
    labelClose: '建议关闭/拒绝'
};

function readJSON(file) {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return null; }
}

function writeJSONAtomic(file, data) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    var tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmp, file);
}

function loadRules() {
    var r = readJSON(CONFIG_FILE);
    if (!r) throw new Error('缺少配置文件 config/triage-rules.json');
    return r;
}

function getAuthHeader() {
    if (jiraConfig.pat) return 'Bearer ' + jiraConfig.pat;
    if (jiraConfig.email && jiraConfig.apiToken) {
        return 'Basic ' + Buffer.from(jiraConfig.email + ':' + jiraConfig.apiToken).toString('base64');
    }
    if (jiraConfig.username && jiraConfig.password) {
        return 'Basic ' + Buffer.from(jiraConfig.username + ':' + jiraConfig.password).toString('base64');
    }
    return '';
}

function jiraGet(authHeader, apiPath) {
    return new Promise(function (resolve, reject) {
        var parsed = url.parse(jiraConfig.baseUrl);
        var client = parsed.protocol === 'https:' ? https : http;
        var req = client.request({
            hostname: parsed.hostname,
            port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
            path: apiPath,
            method: 'GET',
            rejectUnauthorized: false,
            headers: { 'Authorization': authHeader, 'Accept': 'application/json' }
        }, function (resp) {
            var data = '';
            resp.on('data', function (c) { data += c; });
            resp.on('end', function () {
                if (resp.statusCode < 200 || resp.statusCode >= 300) {
                    return reject(new Error('JIRA HTTP ' + resp.statusCode + ' ' + data.slice(0, 120)));
                }
                try { resolve(JSON.parse(data)); } catch (e) { reject(new Error('JIRA 响应解析失败')); }
            });
        });
        req.on('error', reject);
        req.setTimeout(30000, function () { req.destroy(new Error('JIRA 请求超时')); });
        req.end();
    });
}

/** 写 JIRA（PUT/POST/DELETE）—— 只在用户点「执行」时调用 */
function jiraWrite(authHeader, method, apiPath, bodyObj) {
    return new Promise(function (resolve, reject) {
        var parsed = url.parse(jiraConfig.baseUrl);
        var client = parsed.protocol === 'https:' ? https : http;
        var payload = bodyObj ? JSON.stringify(bodyObj) : '';
        var headers = { 'Authorization': authHeader, 'Accept': 'application/json' };
        if (payload) {
            headers['Content-Type'] = 'application/json';
            headers['Content-Length'] = Buffer.byteLength(payload);
        }
        var req = client.request({
            hostname: parsed.hostname,
            port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
            path: apiPath,
            method: method,
            rejectUnauthorized: false,
            headers: headers
        }, function (resp) {
            var data = '';
            resp.on('data', function (c) { data += c; });
            resp.on('end', function () {
                var parsedBody = null;
                try { parsedBody = data ? JSON.parse(data) : null; } catch (e) { parsedBody = null; }
                if (resp.statusCode < 200 || resp.statusCode >= 300) {
                    var msg = (parsedBody && (parsedBody.errorMessages && parsedBody.errorMessages.join('; ') || parsedBody.message)) || data.slice(0, 200);
                    return reject(new Error('JIRA HTTP ' + resp.statusCode + ' ' + msg));
                }
                resolve({ status: resp.statusCode, data: parsedBody });
            });
        });
        req.on('error', reject);
        req.setTimeout(30000, function () { req.destroy(new Error('JIRA 请求超时')); });
        if (payload) req.write(payload);
        req.end();
    });
}

/** 解析项目上下文：接受 projectId（小写项目 id）或 JIRA project key（大写） */
function resolveContext(input) {
    var projects = readJSON(path.join(DATA_DIR, 'projects.json')) || [];
    var key = String(input || '').trim();
    var hit = null;
    for (var i = 0; i < projects.length; i++) {
        var p = projects[i];
        if (String(p.id).toLowerCase() === key.toLowerCase() ||
            String(p.jiraProject || '').toUpperCase() === key.toUpperCase()) { hit = p; break; }
    }
    if (!hit) {
        // 允许只给 JIRA key（本地没有对应项目数据时仍可跑，只是没有 domain owner 映射）
        if (/^[A-Za-z0-9]+$/.test(key)) {
            return { projectId: key.toLowerCase(), jiraProject: key.toUpperCase(), domains: [] };
        }
        throw new Error('未知项目: ' + input);
    }
    var projectData = readJSON(path.join(DATA_DIR, hit.id + '.json')) || {};
    return {
        projectId: hit.id,
        jiraProject: hit.jiraProject || String(input).toUpperCase(),
        projectName: hit.name || hit.id,
        domains: Array.isArray(projectData.domains) ? projectData.domains : []
    };
}

/** 取该项目全部 Bug（JIRA 实时，分页） */
async function fetchProjectBugs(authHeader, jiraProject) {
    var jql = 'project = ' + jiraProject + ' AND issuetype = Bug ORDER BY key ASC';
    var out = [];
    var startAt = 0;
    for (var guard = 0; guard < 20; guard++) {
        var apiPath = '/rest/api/2/search?jql=' + encodeURIComponent(jql) +
            '&fields=' + encodeURIComponent(JIRA_FIELDS) +
            '&startAt=' + startAt + '&maxResults=100';
        var r = await jiraGet(authHeader, apiPath);
        var issues = (r && r.issues) || [];
        out = out.concat(issues);
        if (issues.length < 100 || out.length >= ((r && r.total) || 0)) break;
        startAt += 100;
    }
    return out;
}

function normName(s) {
    return String(s || '').toLowerCase().replace(/[\s_\-()（）\/]+/g, '');
}

/** component → domain → owner displayName （components 可为字符串数组或 JIRA component 对象数组） */
function matchDomainOwner(domains, components) {
    var comps = (components || []).map(function (c) { return (c && typeof c === 'object') ? (c.name || '') : String(c || ''); }).filter(Boolean);
    for (var i = 0; i < comps.length; i++) {
        var cn = normName(comps[i]);
        for (var j = 0; j < domains.length; j++) {
            var d = domains[j];
            if (normName(d.name) === cn) {
                return { domain: d.name, owner: d.owner || '', domainId: d.id || '' };
            }
        }
    }
    return { domain: comps[0] || '', owner: '', domainId: '' };
}

function mapSeverity(priorityName) {
    var p = String(priorityName || '').toLowerCase();
    if (p === 'lowest') return 'low';
    if (['highest', 'high', 'medium', 'low'].indexOf(p) >= 0) return p;
    return '';
}

function slaBugOf(issue, rules) {
    var f = issue.fields || {};
    var status = (f.status && f.status.name) || '';
    var closedSet = (rules.closedStatuses || []).map(function (s) { return String(s).toLowerCase(); });
    var st = closedSet.indexOf(status.toLowerCase()) >= 0 ? 'closed' : 'opened';
    return {
        key: issue.key,
        severity: mapSeverity(f.priority && f.priority.name),
        status: st,
        reportDate: String(f.created || '').slice(0, 10),
        updatedDate: String(f.updated || '').slice(0, 10),
        labels: f.labels || []
    };
}

function daysSince(dateStr) {
    if (!dateStr) return null;
    var t = Date.parse(String(dateStr).replace(' ', 'T'));
    if (isNaN(t)) return null;
    return Math.max(0, Math.floor((Date.now() - t) / 86400000));
}

/** 从 updated 到现在的非周末天数（验证时效用） */
function workdaysSince(dateStr) {
    if (!dateStr) return null;
    var t = Date.parse(String(dateStr).replace(' ', 'T'));
    if (isNaN(t)) return null;
    var dt = new Date(t);
    var d = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate());
    var end = new Date();
    var n = 0, guard = 0;
    while (d < end && guard++ < 400) {
        d.setDate(d.getDate() + 1);
        var dow = d.getDay();
        if (dow >= 1 && dow <= 5) n++;
    }
    return n;
}

/** 显示名 → username 解析（先用项目内出现过的 assignee/reporter 建表，miss 再查 JIRA user search） */
async function buildUserNameMap(authHeader, issues) {
    var map = {};
    (issues || []).forEach(function (is) {
        var f = is.fields || {};
        [f.assignee, f.reporter].forEach(function (u) {
            if (u && u.displayName && u.name) map[u.displayName] = u.name;
        });
    });
    return map;
}

async function resolveUser(authHeader, displayName, nameMap, cache) {
    if (!displayName) return null;
    if (cache[displayName]) return cache[displayName];
    if (nameMap[displayName]) {
        cache[displayName] = { name: nameMap[displayName], displayName: displayName, source: 'project-issues' };
        return cache[displayName];
    }
    try {
        var r = await jiraGet(authHeader, '/rest/api/2/user/search?username=' + encodeURIComponent(displayName) + '&maxResults=20');
        var list = Array.isArray(r) ? r : [];
        var exact = null, ci = null;
        list.forEach(function (u) {
            if (!u || !u.displayName) return;
            if (u.displayName === displayName) exact = u;
            else if (String(u.displayName).toLowerCase() === String(displayName).toLowerCase()) ci = u;
        });
        var hit = exact || ci;
        if (hit) {
            cache[displayName] = { name: hit.name, displayName: hit.displayName, source: 'user-search' };
            return cache[displayName];
        }
    } catch (e) { /* ignore, fall back to null */ }
    cache[displayName] = null;
    return null;
}

function priorityName(f) {
    return (f.priority && f.priority.name) || '';
}

// ===================== 新 Bug 接入检查（Open → triage） =====================

function descTextOf(f) {
    return String((f && f.description) || '');
}

/** 检查描述是否包含「环境信息」与「复现步骤」 */
function checkDescription(f, rules) {
    var intake = rules.intake || {};
    var text = descTextOf(f);
    var minLen = intake.minDescriptionLength || 60;
    var envKws = intake.envKeywords || [];
    var stepsKws = intake.stepsKeywords || [];
    var low = text.toLowerCase();
    var hasEnv = false, hasSteps = false;
    envKws.forEach(function (k) { if (!hasEnv && low.indexOf(String(k).toLowerCase()) >= 0) hasEnv = true; });
    stepsKws.forEach(function (k) { if (!hasSteps && low.indexOf(String(k).toLowerCase()) >= 0) hasSteps = true; });
    var missing = [];
    if (!hasEnv) missing.push('环境信息');
    if (!hasSteps) missing.push('复现步骤');
    var complete = missing.length === 0 && text.trim().length >= minLen;
    if (text.trim().length < minLen) {
        if (!missing.length) missing.push('描述内容过短');
    }
    return { complete: complete, missing: missing, hasEnv: hasEnv, hasSteps: hasSteps, length: text.trim().length };
}

function hashOf(str) {
    return crypto.createHash('md5').update(String(str || '')).digest('hex');
}

/** 调用 LLM 判定 component / assignee（只读分析，不写 JIRA） */
async function classifyWithLLM(issue, components, ownerByComponent, histByComponent, rules) {
    var intake = rules.intake || {};
    var llmCfg = intake.llm || {};
    var apiKey = process.env.BAILIAN_API_KEY || '';
    if (!apiKey) throw new Error('BAILIAN_API_KEY 未配置');
    var baseUrl = (process.env.BAILIAN_BASE_URL || 'https://coding.dashscope.aliyuncs.com/v1').replace(/\/+$/, '');
    var model = process.env.GPU_TRACKER_LLM_MODEL || process.env.BAILIAN_MODEL || 'minimax-m2';
    var f = issue.fields || {};
    var desc = descTextOf(f).slice(0, 3500);
    var mapLines = [];
    Object.keys(ownerByComponent || {}).forEach(function (comp) { mapLines.push('- ' + comp + ' → ' + ownerByComponent[comp]); });
    (components || []).forEach(function (comp) {
        if (!ownerByComponent[comp] && histByComponent && histByComponent[comp] && histByComponent[comp].length) {
            mapLines.push('- ' + comp + ' → （无域负责人）历史负责过该组件的工程师: ' + histByComponent[comp].join('、'));
        }
    });
    var prompt = [
        'Bug Key: ' + issue.key,
        '标题: ' + (f.summary || ''),
        '描述:',
        desc,
        '',
        '可选 component（必须从中选一个，按描述语义匹配）: ' + components.join(' | '),
        'component → 域负责人 / 历史负责人（assignee 优先从这些负责人中选，不确定可留空）:',
        mapLines.join('\n'),
        '',
        '请只输出 JSON: {"component":"选中的component","assignee":"负责人displayName或空","confidence":"high|medium|low","reason":"不超过40字的中文依据"}'
    ].join('\n');
    var resp = await fetch(baseUrl + '/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + apiKey },
        body: JSON.stringify({
            model: model,
            messages: [
                { role: 'system', content: '你是 GPU 芯片测试团队的 Bug 分诊助手。根据 Bug 标题和描述，从候选 component 与负责人中选出最匹配的，严格输出 JSON。' },
                { role: 'user', content: prompt }
            ],
            temperature: (llmCfg.temperature !== undefined ? llmCfg.temperature : 0.1),
            max_tokens: llmCfg.maxTokens || 800,
            response_format: { type: 'json_object' },
            chat_template_kwargs: { enable_thinking: false }
        }),
        signal: AbortSignal.timeout(llmCfg.timeoutMs || 60000)
    });
    if (!resp.ok) throw new Error('LLM HTTP ' + resp.status);
    var data = await resp.json();
    var content = (data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content) || '';
    var parsed = null;
    try { parsed = JSON.parse(content); } catch (e) {
        var m = String(content).match(/\{[\s\S]*\}/);
        if (m) { try { parsed = JSON.parse(m[0]); } catch (e2) { parsed = null; } }
    }
    if (!parsed) throw new Error('LLM 返回不可解析');
    // 归一 component
    var compIn = String(parsed.component || '').trim();
    var compHit = '';
    components.forEach(function (c) { if (c === compIn) compHit = c; });
    if (!compHit) {
        components.forEach(function (c) { if (!compHit && normName(c) === normName(compIn)) compHit = c; });
    }
    if (!compHit && compIn) compHit = compIn;   // 允许模型给出候选外的新 component（置信度降级）
    var conf = String(parsed.confidence || '').toLowerCase();
    if (['high', 'medium', 'low'].indexOf(conf) < 0) conf = 'medium';
    if (compIn && !components.some(function (c) { return c === compHit; })) conf = 'low';
    var assigneeIn = String(parsed.assignee || '').trim();
    if (!assigneeIn && compHit) {
        assigneeIn = ownerByComponent[compHit] || (histByComponent && histByComponent[compHit] && histByComponent[compHit][0]) || '';
    }
    return {
        component: compHit,
        assigneeDisplayName: assigneeIn,
        confidence: conf,
        reason: String(parsed.reason || '').slice(0, 120),
        model: model
    };
}

/** 对所有「描述完整的 Open Bug」跑 LLM 分类（带 md5 缓存，按 updated+描述变化失效） */
async function computeIntakeLLM(authHeader, issues, rules, ctx, userNameMap, userCache) {
    var out = {};
    var statuses = (rules.intakeStatuses || []).map(function (s) { return String(s).toLowerCase(); });
    var targets = (issues || []).filter(function (is) {
        var st = (is.fields && is.fields.status && is.fields.status.name) || '';
        return statuses.indexOf(st.toLowerCase()) >= 0;
    });
    if (!targets.length) return out;

    var compSet = {};
    issues.forEach(function (is) {
        (is.fields.components || []).forEach(function (c) { if (c && c.name) compSet[c.name] = 1; });
    });
    ctx.domains.forEach(function (d) { if (d && d.name) compSet[d.name] = 1; });
    var components = Object.keys(compSet).sort();
    var ownerByComponent = {};
    ctx.domains.forEach(function (d) { if (d && d.name && d.owner) ownerByComponent[d.name] = d.owner; });
    // 每个 component 的历史 top3 assignee（域负责人缺失时给 LLM 备选，如某项目某组件没有 domain）
    var histCounts = {};
    issues.forEach(function (is) {
        var fd = is.fields || {};
        var a = fd.assignee && (fd.assignee.displayName || fd.assignee.name);
        if (!a) return;
        (fd.components || []).forEach(function (c) {
            if (!c || !c.name) return;
            if (!histCounts[c.name]) histCounts[c.name] = {};
            histCounts[c.name][a] = (histCounts[c.name][a] || 0) + 1;
        });
    });
    var histByComponent = {};
    Object.keys(histCounts).forEach(function (comp) {
        histByComponent[comp] = Object.keys(histCounts[comp])
            .sort(function (x, y) { return histCounts[comp][y] - histCounts[comp][x]; })
            .slice(0, 3);
    });

    var cacheFile = path.join(ROOT, 'data', 'triage', 'llm-cache.json');
    var llmCache = readJSON(cacheFile) || {};
    var llmEnabled = !!(rules.intake && rules.intake.llm && rules.intake.llm.enabled !== false);

    for (var i = 0; i < targets.length; i++) {
        var issue = targets[i];
        var f = issue.fields || {};
        var chk = checkDescription(f, rules);
        if (!chk.complete) continue;
        var hash = hashOf(['llm-v2', issue.key, f.summary || '', descTextOf(f), f.updated || ''].join('\u0001'));
        var cached = llmCache[issue.key];
        var res = null;
        if (cached && cached.hash === hash && cached.result) {
            res = cached.result;
        } else if (llmEnabled) {
            try {
                res = await classifyWithLLM(issue, components, ownerByComponent, histByComponent, rules);
                llmCache[issue.key] = { hash: hash, result: res, at: new Date().toISOString() };
            } catch (e) {
                console.error('[TriageLLM] ' + issue.key + ' 分类失败: ' + e.message);
                res = null;
            }
        }
        if (!res) continue;
        // 解析 assignee displayName → username
        var disp = res.assigneeDisplayName || '';
        var u = null;
        if (disp) {
            if (userCache[disp]) u = userCache[disp];
            else if (userNameMap[disp]) u = { name: userNameMap[disp], displayName: disp };
            else u = await resolveUser(authHeader, disp, userNameMap, userCache);
        }
        out[issue.key] = {
            component: res.component,
            assigneeDisplayName: disp,
            assigneeUser: u,
            confidence: res.confidence,
            reason: res.reason,
            model: res.model
        };
    }
    try { writeJSONAtomic(cacheFile, llmCache); } catch (e) { /* ignore */ }
    return out;
}

function ownerLabelOf(u) {
    if (!u) return '';
    return u.displayName + (u.name ? '（' + u.name + '）' : '');
}

// ===================== 无 component Bug：根据评论 / log 附件判定 component =====================

/** GET 任意 JIRA URL（附件内容），返回 Buffer，自动跟随 3xx 跳转 */
function fetchRawGet(fullUrl, authHeader, maxBytes, depth) {
    depth = depth || 0;
    return new Promise(function (resolve, reject) {
        var parsed = url.parse(fullUrl);
        var client = parsed.protocol === 'https:' ? https : http;
        var req = client.request({
            hostname: parsed.hostname,
            port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
            path: parsed.path,
            method: 'GET',
            rejectUnauthorized: false,
            headers: { 'Authorization': authHeader }
        }, function (resp) {
            if (resp.statusCode >= 300 && resp.statusCode < 400 && resp.headers.location && depth < 3) {
                resp.resume();
                var next = resp.headers.location;
                if (next.charAt(0) === '/') next = parsed.protocol + '//' + parsed.host + next;
                resolve(fetchRawGet(next, authHeader, maxBytes, depth + 1));
                return;
            }
            if (resp.statusCode < 200 || resp.statusCode >= 300) {
                resp.resume();
                return reject(new Error('附件 HTTP ' + resp.statusCode));
            }
            var chunks = [];
            var got = 0;
            resp.on('data', function (c) {
                if (got < maxBytes) { chunks.push(c); got += c.length; }
                if (got >= maxBytes) resp.destroy();
            });
            resp.on('end', function () { resolve(Buffer.concat(chunks)); });
            resp.on('close', function () { resolve(Buffer.concat(chunks)); });
        });
        req.on('error', reject);
        req.setTimeout(30000, function () { req.destroy(new Error('附件下载超时')); });
        req.end();
    });
}

/** 拉一条 Bug 的详情（description / comments / attachments） */
async function fetchIssueDetails(authHeader, key) {
    var j = await jiraGet(authHeader, '/rest/api/2/issue/' + encodeURIComponent(key) + '?fields=description,comment,attachment');
    var f = (j && j.fields) || {};
    var cs = (f.comment && f.comment.comments) || [];
    return {
        description: String(f.description || ''),
        comments: cs.map(function (c) {
            return {
                author: (c.author && (c.author.displayName || c.author.name)) || '',
                created: String(c.created || '').slice(0, 10),
                body: String(c.body || '')
            };
        }),
        attachments: (f.attachment || []).map(function (a) {
            return { filename: a.filename || '', size: a.size || 0, mimeType: a.mimeType || '', content: a.content || '' };
        })
    };
}

function isTextAttachment(a) {
    var fn = String(a.filename || '').toLowerCase();
    if (/\.(log|txt|json|csv|out|yaml|yml|md|ini|cfg|conf|xml|dump|trace)$/.test(fn)) return true;
    if (String(a.mimeType || '').indexOf('text/') === 0) return true;
    if (/\.(png|jpg|jpeg|gif|bmp|zip|tar|gz|7z|rar|pdf|docx?|xlsx?|pptx?)$/.test(fn)) return false;
    return a.size > 0 && a.size <= 120 * 1024;
}

/** 从 log 文本里摘出错误行 + 首尾，压到 limit 字符以内 */
function extractLogSnippets(text, limit) {
    limit = limit || 1200;
    var lines = String(text || '').split(/\r?\n/).map(function (l) { return l.trim(); }).filter(Boolean);
    if (!lines.length) return '';
    var errRe = /(error|fail|timeout|panic|exception|assert|fatal|abort|reset|crash|hang|dead|unexpected|invalid|not ready|no link|link down|lost)/i;
    var errs = [];
    for (var i = 0; i < lines.length && errs.length < 40; i++) {
        if (errRe.test(lines[i])) errs.push('#' + (i + 1) + ' ' + lines[i].slice(0, 200));
    }
    var head = lines.slice(0, 10).join('\n').slice(0, 400);
    var tail = lines.slice(-10).join('\n').slice(0, 400);
    var out = 'HEAD:\n' + head + '\n' + (errs.length ? ('ERROR_LINES:\n' + errs.join('\n') + '\n') : '') + 'TAIL:\n' + tail;
    return out.slice(0, limit);
}

function stripJiraMarkup(s) {
    return String(s || '')
        .replace(/!image-[^!]*!/g, '[图片]')
        .replace(/\[([^\|\]]+)\|[^\]]*\]/g, '$1')
        .replace(/\[([^\]]+)\]/g, '$1')
        .replace(/\{[^}]*\}/g, '')
        .replace(/h[1-6]\.\s*/g, '')
        .replace(/\r/g, '');
}

/** LLM：根据描述 + 评论 + log 片段判 component / assignee */
async function classifyComponentWithLLM(issue, evidence, components, ownerByComponent, histByComponent, rules) {
    var intake = rules.intake || {};
    var llmCfg = intake.llm || {};
    var apiKey = process.env.BAILIAN_API_KEY || '';
    if (!apiKey) throw new Error('BAILIAN_API_KEY 未配置');
    var baseUrl = (process.env.BAILIAN_BASE_URL || 'https://coding.dashscope.aliyuncs.com/v1').replace(/\/+$/, '');
    var model = process.env.GPU_TRACKER_LLM_MODEL || process.env.BAILIAN_MODEL || 'minimax-m2';
    var f = issue.fields || {};
    var mapLines = [];
    Object.keys(ownerByComponent || {}).forEach(function (comp) { mapLines.push('- ' + comp + ' → ' + ownerByComponent[comp]); });
    (components || []).forEach(function (comp) {
        if (!ownerByComponent[comp] && histByComponent && histByComponent[comp] && histByComponent[comp].length) {
            mapLines.push('- ' + comp + ' → （无域负责人）历史负责过该组件的工程师: ' + histByComponent[comp].join('、'));
        }
    });
    var parts = [
        'Bug Key: ' + issue.key,
        '标题: ' + (f.summary || ''),
        '当前状态: ' + ((f.status && f.status.name) || '') + '（该 Bug 没有填 component，需要你根据描述/评论/log 判断归属）',
        '描述:',
        stripJiraMarkup(evidence.description).slice(0, 1500),
        ''
    ];
    if (evidence.comments && evidence.comments.length) {
        parts.push('评论（按时间顺序）:');
        evidence.comments.slice(-10).forEach(function (c, i) {
            parts.push('#' + (i + 1) + ' [' + c.author + ' ' + c.created + '] ' + stripJiraMarkup(c.body).slice(0, 500));
        });
        parts.push('');
    }
    if (evidence.logs && evidence.logs.length) {
        evidence.logs.forEach(function (lg) {
            parts.push('附件 log 片段（' + lg.filename + '）:');
            parts.push(lg.snippet);
            parts.push('');
        });
    }
    parts.push('可选 component（必须从中选一个，按证据语义匹配）: ' + components.join(' | '));
    parts.push('component → 域负责人 / 历史负责人（assignee 优先从这里选，不确定可留空）:');
    parts.push(mapLines.join('\n'));
    parts.push('');
    parts.push('请只输出 JSON: {"component":"选中的component","assignee":"负责人displayName或空","confidence":"high|medium|low","reason":"不超过50字的中文依据，说明依据来自描述/评论/log 哪一处"}');
    var resp = await fetch(baseUrl + '/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + apiKey },
        body: JSON.stringify({
            model: model,
            messages: [
                { role: 'system', content: '你是 GPU 芯片测试团队的 Bug 分诊助手。根据 Bug 的描述、评论和附件 log 判断应归入哪个 component 和负责人，严格输出 JSON。' },
                { role: 'user', content: parts.join('\n') }
            ],
            temperature: (llmCfg.temperature !== undefined ? llmCfg.temperature : 0.1),
            max_tokens: llmCfg.maxTokens || 800,
            response_format: { type: 'json_object' },
            chat_template_kwargs: { enable_thinking: false }
        }),
        signal: AbortSignal.timeout(llmCfg.timeoutMs || 60000)
    });
    if (!resp.ok) throw new Error('LLM HTTP ' + resp.status);
    var data = await resp.json();
    var content = (data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content) || '';
    var parsed = null;
    try { parsed = JSON.parse(content); } catch (e) {
        var m = String(content).match(/\{[\s\S]*\}/);
        if (m) { try { parsed = JSON.parse(m[0]); } catch (e2) { parsed = null; } }
    }
    if (!parsed) throw new Error('LLM 返回不可解析');
    var compIn = String(parsed.component || '').trim();
    var compHit = '';
    components.forEach(function (c) { if (c === compIn) compHit = c; });
    if (!compHit) components.forEach(function (c) { if (!compHit && normName(c) === normName(compIn)) compHit = c; });
    if (!compHit && compIn) compHit = compIn;
    var conf = String(parsed.confidence || '').toLowerCase();
    if (['high', 'medium', 'low'].indexOf(conf) < 0) conf = 'medium';
    if (compIn && !components.some(function (c) { return c === compHit; })) conf = 'low';
    var assigneeIn = String(parsed.assignee || '').trim();
    if (!assigneeIn && compHit) {
        assigneeIn = ownerByComponent[compHit] || (histByComponent && histByComponent[compHit] && histByComponent[compHit][0]) || '';
    }
    return {
        component: compHit,
        assigneeDisplayName: assigneeIn,
        confidence: conf,
        reason: String(parsed.reason || '').slice(0, 150),
        model: model
    };
}

/** 对所有「未关闭 + 无 component + 非 intake 状态」的 Bug：拉评论/附件 log → LLM 判 component */
async function computeComponentLLM(authHeader, issues, rules, ctx, userNameMap, userCache) {
    var out = {};
    if (rules.rules && rules.rules.inferComponent === false) return out;
    var closedSet = (rules.closedStatuses || []).map(function (s) { return String(s).toLowerCase(); });
    var intakeSet = (rules.intakeStatuses || []).map(function (s) { return String(s).toLowerCase(); });
    var targets = (issues || []).filter(function (is) {
        var f = is.fields || {};
        var st = (f.status && f.status.name) || '';
        return closedSet.indexOf(st.toLowerCase()) < 0 && intakeSet.indexOf(st.toLowerCase()) < 0 &&
            !(f.components && f.components.length);
    });
    if (!targets.length) return out;

    var compSet = {};
    issues.forEach(function (is) {
        (is.fields.components || []).forEach(function (c) { if (c && c.name) compSet[c.name] = 1; });
    });
    ctx.domains.forEach(function (d) { if (d && d.name) compSet[d.name] = 1; });
    var components = Object.keys(compSet).sort();
    var ownerByComponent = {};
    ctx.domains.forEach(function (d) { if (d && d.name && d.owner) ownerByComponent[d.name] = d.owner; });
    var histCounts = {};
    issues.forEach(function (is) {
        var fd = is.fields || {};
        var a = fd.assignee && (fd.assignee.displayName || fd.assignee.name);
        if (!a) return;
        (fd.components || []).forEach(function (c) {
            if (!c || !c.name) return;
            if (!histCounts[c.name]) histCounts[c.name] = {};
            histCounts[c.name][a] = (histCounts[c.name][a] || 0) + 1;
        });
    });
    var histByComponent = {};
    Object.keys(histCounts).forEach(function (comp) {
        histByComponent[comp] = Object.keys(histCounts[comp])
            .sort(function (x, y) { return histCounts[comp][y] - histCounts[comp][x]; })
            .slice(0, 3);
    });

    var cacheFile = path.join(ROOT, 'data', 'triage', 'llm-cache.json');
    var llmCache = readJSON(cacheFile) || {};
    var llmEnabled = !!(rules.intake && rules.intake.llm && rules.intake.llm.enabled !== false);

    for (var i = 0; i < targets.length; i++) {
        var issue = targets[i];
        var f = issue.fields || {};
        var detail = null;
        try {
            detail = await fetchIssueDetails(authHeader, issue.key);
        } catch (e) {
            console.error('[TriageLLM] ' + issue.key + ' 拉详情失败: ' + e.message);
            detail = { description: String(f.description || ''), comments: [], attachments: [] };
        }
        var logs = [];
        var textAtts = (detail.attachments || []).filter(isTextAttachment).slice(0, 3);
        for (var a = 0; a < textAtts.length; a++) {
            try {
                var buf = await fetchRawGet(textAtts[a].content, authHeader, 400 * 1024);
                logs.push({ filename: textAtts[a].filename, snippet: extractLogSnippets(buf.toString('utf8'), 1200) });
            } catch (e) {
                console.error('[TriageLLM] ' + issue.key + ' 下载附件失败 ' + textAtts[a].filename + ': ' + e.message);
            }
        }
        var evidence = { description: detail.description || String(f.description || ''), comments: detail.comments || [], logs: logs };
        var hash = hashOf(['comp-v1', issue.key, f.summary || '', evidence.description, JSON.stringify(evidence.comments), JSON.stringify(logs)].join('\u0001'));
        var cached = llmCache['comp:' + issue.key];
        var res = null;
        if (cached && cached.hash === hash && cached.result) {
            res = cached.result;
        } else if (llmEnabled) {
            try {
                res = await classifyComponentWithLLM(issue, evidence, components, ownerByComponent, histByComponent, rules);
                llmCache['comp:' + issue.key] = { hash: hash, result: res, at: new Date().toISOString() };
            } catch (e) {
                console.error('[TriageLLM] ' + issue.key + ' 无 component 分类失败: ' + e.message);
                res = null;
            }
        }
        if (!res) continue;
        var disp = res.assigneeDisplayName || '';
        var u = null;
        if (disp) {
            if (userCache[disp]) u = userCache[disp];
            else if (userNameMap[disp]) u = { name: userNameMap[disp], displayName: disp };
            else u = await resolveUser(authHeader, disp, userNameMap, userCache);
        }
        out[issue.key] = {
            component: res.component,
            assigneeDisplayName: disp,
            assigneeUser: u,
            confidence: res.confidence,
            reason: res.reason,
            model: res.model,
            sources: { comments: (detail.comments || []).length, logFiles: logs.map(function (l) { return l.filename; }) }
        };
    }
    try { writeJSONAtomic(cacheFile, llmCache); } catch (e) { /* ignore */ }
    return out;
}

function buildSuggestions(ctx, issues, rules, userNameMap, userCache, intakeMap, compMap) {
    intakeMap = intakeMap || {};
    compMap = compMap || {};
    var out = [];
    var stats = { bugsTotal: issues.length, bugsOpen: 0, byRule: {}, byAction: {}, byConfidence: {} };
    var closedSet = (rules.closedStatuses || []).map(function (s) { return String(s).toLowerCase(); });
    var fixedSet = (rules.fixedStatuses || []).map(function (s) { return String(s).toLowerCase(); });
    var closeLabels = (rules.closeLabels || []).map(function (s) { return String(s).toLowerCase(); });
    var intakeSet = (rules.intakeStatuses || []).map(function (s) { return String(s).toLowerCase(); });
    var marker = rules.nudgeMarker || '[auto-triage]';

    issues.forEach(function (issue) {
        var f = issue.fields || {};
        var key = issue.key;
        var statusName = (f.status && f.status.name) || '';
        if (closedSet.indexOf(statusName.toLowerCase()) >= 0) return;
        stats.bugsOpen++;

        var summary = f.summary || '';
        var assignee = f.assignee || null;
        var reporter = f.reporter || null;
        var components = (f.components || []).map(function (c) { return (c && c.name) || ''; }).filter(Boolean);
        var labels = f.labels || [];
        var prio = priorityName(f);
        var sev = mapSeverity(prio);
        var domOwner = matchDomainOwner(ctx.domains, components);
        var slaInfo = sla.slaOf(slaBugOf(issue, rules));
        var daysOpen = daysSince(String(f.created || '').slice(0, 10));
        var silent = daysSince(String(f.updated || '').slice(0, 10));

        function push(rule, action, actionLabel, title, reason, opts) {
            opts = opts || {};
            out.push({
                id: 'triage-' + key + '-' + rule,
                key: key,
                jiraUrl: jiraConfig.baseUrl.replace(/\/+$/, '') + '/browse/' + key,
                summary: summary,
                jiraStatus: statusName,
                priority: prio,
                assignee: assignee ? (assignee.displayName || assignee.name || '') : '',
                assigneeName: assignee ? (assignee.name || '') : '',
                reporter: reporter ? (reporter.displayName || reporter.name || '') : '',
                components: components,
                domain: domOwner.domain || '',
                rule: rule,
                action: action,
                actionLabel: actionLabel,
                title: title,
                reason: reason,
                comment: opts.comment || '',
                payload: opts.payload || null,
                confidence: opts.confidence || 'medium',
                evidence: opts.evidence || {}
            });
            stats.byRule[rule] = (stats.byRule[rule] || 0) + 1;
            stats.byAction[action] = (stats.byAction[action] || 0) + 1;
            stats.byConfidence[opts.confidence || 'medium'] = (stats.byConfidence[opts.confidence || 'medium'] || 0) + 1;
        }

        // 0) 新 Bug 接入检查（最高优先级）：状态 ∈ intakeStatuses（Opened/Open）
        //    描述不完整 → 退回 reporter 补 环境信息/复现步骤；描述完整 → LLM 判 component/assignee → 转 Triaged
        if ((rules.rules.intakeIncomplete || rules.rules.intakeComplete || rules.rules.intakeWaiting) &&
            intakeSet.indexOf(statusName.toLowerCase()) >= 0) {
            var chk = checkDescription(f, rules);
            var repName = reporter ? (reporter.displayName || reporter.name || '') : '';
            if (!chk.complete) {
                var alreadyReporter = !!(assignee && reporter && assignee.name && reporter.name && assignee.name === reporter.name);
                var missTxtW = chk.missing.join('、');
                if (alreadyReporter && rules.rules.intakeWaiting) {
                    // 已退回 reporter 但描述仍不完整：保留在待确认里（催补充 comment），避免"执行一次就消失、看不到后续跟进"
                    push('intakeWaiting', 'comment', '等待 reporter 补描述（催补充）',
                        '已退回 reporter ' + (repName || '（无 reporter）') + '，等待补充：' + missTxtW,
                        '状态=' + statusName + '；描述仍不完整（缺 ' + missTxtW + '，长度 ' + chk.length + '）；assignee 已是 reporter，等待补充后由 intakeComplete 自动分派',
                        {
                            confidence: 'high',
                            comment: (repName ? '@' + repName + ' ' : '') + '该单描述仍不完整，缺：' + missTxtW +
                                '（环境信息：板卡/芯片 ASID、FW/驱动版本、OS、测试配置；复现步骤：操作序列、期望 vs 实际、日志/截图）。请补充后我再自动分派 component / assignee 并流转。 ' + marker,
                            payload: { waitingForReporter: true, reporter: reporter ? { name: reporter.name || '', displayName: repName } : null, missing: chk.missing, targetStatus: statusName },
                            evidence: { status: statusName, descLength: chk.length, hasEnv: chk.hasEnv, hasSteps: chk.hasSteps, missing: chk.missing, waitingForReporter: true }
                        });
                }
                if (rules.rules.intakeIncomplete && !alreadyReporter) {
                    var missTxt = chk.missing.join('、');
                    var repPayload = reporter ? { name: reporter.name || '', displayName: repName } : null;
                    push('intakeIncomplete', 'setAssignee', '退回 reporter 补信息',
                        '描述不完整（缺 ' + missTxt + '）→ 退回 reporter ' + (repName || '（无 reporter）'),
                        '新 Bug 状态=' + statusName + '；描述检查未通过：缺 ' + missTxt + '（长度 ' + chk.length + '）',
                        {
                            confidence: repName ? 'high' : 'medium',
                            comment: (repName ? '@' + repName + ' ' : '') + '该单描述不完整，请补充：' + missTxt +
                                '（环境信息：板卡/芯片 ASID、FW/驱动版本、OS、测试配置；复现步骤：操作序列、期望 vs 实际、日志/截图）。' +
                                '补充后会按描述自动分派 component / assignee 并转 Triaged。 ' + marker,
                            payload: { assignee: repPayload, missing: chk.missing, targetStatus: statusName, keepStatus: true },
                            evidence: { status: statusName, descLength: chk.length, hasEnv: chk.hasEnv, hasSteps: chk.hasSteps, missing: chk.missing }
                        });
                }
                return;
            }
            if (rules.rules.intakeComplete) {
                var lm = intakeMap[key] || null;
                var comp = lm ? (lm.component || '') : '';
                var asgDisp = lm ? (lm.assigneeDisplayName || '') : '';
                var asgUser = lm ? (lm.assigneeUser || null) : null;
                if (!asgUser && asgDisp) asgUser = { name: '', displayName: asgDisp };
                var llmConf = lm ? (lm.confidence || 'medium') : 'low';
                push('intakeComplete', 'intakeTriage', '补 component/assignee → 转 Triaged',
                    lm ? ('描述完整 → LLM: component=' + (comp || '?') + ' / assignee=' + (asgDisp || '?') + ' → 转 Triaged')
                       : ('描述完整 → 待 LLM 判定 component/assignee → 转 Triaged'),
                    lm ? ('描述含环境信息与复现步骤；LLM(' + (lm.model || '') + ') 判定 component=' + comp +
                          '、assignee=' + (asgDisp || '未定') + '；依据：' + (lm.reason || ''))
                       : '描述含环境信息与复现步骤；LLM 未启用或调用失败，需人工分派',
                    {
                        confidence: lm ? llmConf : 'low',
                        comment: 'auto-triage: 描述完整，按描述分派 component=' + (comp || '?') + '、assignee=' + (asgDisp || '?') +
                            '，流转 Triaged。 ' + marker,
                        payload: {
                            component: comp,
                            assignee: asgUser ? { name: asgUser.name || '', displayName: asgUser.displayName || asgDisp } : null,
                            transitionTo: 'Triaged',
                            targetStatus: 'Triaged'
                        },
                        evidence: { status: statusName, descLength: chk.length, hasEnv: chk.hasEnv, hasSteps: chk.hasSteps, llm: lm || null }
                    });
            }
            return;
        }

        // 1) 无 assignee → 按 domain owner 指派（无 component/无 owner 时转 needInfo）
        if (rules.rules.unassigned && !assignee) {
            if (!components.length) {
                if (rules.rules.missingComponent) {
                    var cm1 = compMap[key];
                    if (cm1 && cm1.component && cm1.confidence !== 'low') {
                        var src1 = cm1.sources || {};
                        push('missingComponent', 'setComponent', '补 component（LLM 判读）',
                            'LLM 判定 component=' + cm1.component + (cm1.assigneeDisplayName ? ' / assignee=' + cm1.assigneeDisplayName : ''),
                            '无 component；依据 ' + (src1.comments ? '评论 ' + src1.comments + ' 条' : '描述') +
                                (src1.logFiles && src1.logFiles.length ? '、log 附件 ' + src1.logFiles.join(',') : '') +
                                '；LLM(' + (cm1.model || '') + ')：' + (cm1.reason || ''),
                            {
                                confidence: cm1.confidence,
                                payload: {
                                    component: cm1.component,
                                    assignee: cm1.assigneeUser ? { name: cm1.assigneeUser.name || '', displayName: cm1.assigneeUser.displayName || cm1.assigneeDisplayName || '' } : null
                                },
                                evidence: { status: statusName, component: cm1.component, sources: src1, llm: cm1 }
                            });
                    } else {
                        push('missingComponent', 'needInfo', '信息待补',
                            '补 component / domain（无法判定负责人）',
                            '未关闭且无 component，无法通过 component → domain → owner 判定负责人；assignee 也为空' +
                                (cm1 && cm1.component ? '；LLM 低置信度猜测 component=' + cm1.component + '（' + (cm1.reason || '') + '）' : ''),
                            { confidence: 'medium', evidence: { status: statusName, components: [] } });
                    }
                }
            } else if (domOwner.owner) {
                var u = null;
                if (userCache[domOwner.owner]) u = userCache[domOwner.owner];
                else if (userNameMap[domOwner.owner]) u = { name: userNameMap[domOwner.owner], displayName: domOwner.owner };
                push('unassigned', 'setAssignee', '补 assignee',
                    'assignee 置为 ' + ownerLabelOf(u || { displayName: domOwner.owner, name: '' }),
                    'assignee 为空；component=' + components.join(',') + ' → domain=' + domOwner.domain + ' → owner=' + domOwner.owner,
                    {
                        confidence: u ? 'high' : 'medium',
                        payload: { assignee: u ? { name: u.name, displayName: u.displayName } : null, fallbackDisplayName: domOwner.owner },
                        evidence: { component: components.join(','), domain: domOwner.domain, domainOwner: domOwner.owner, status: statusName }
                    });
            } else {
                push('unassigned', 'needInfo', '信息待补',
                    '补 assignee（component=' + components.join(',') + ' 未匹配到 domain owner）',
                    'assignee 为空；component 在本项目 domains[] 里没有同名 domain/owner，需人工分派',
                    { confidence: 'low', evidence: { component: components.join(','), status: statusName } });
            }
        }

        // 2) 无 component（即使已分配也提示，帮看板 domain 统计不漏）；优先用 LLM 依据评论/log 判读
        if (rules.rules.missingComponent && !components.length && assignee) {
            var cm2 = compMap[key];
            if (cm2 && cm2.component && cm2.confidence !== 'low') {
                var src2 = cm2.sources || {};
                var cmAsg = cm2.assigneeUser || null;
                if (!cmAsg && cm2.assigneeDisplayName) {
                    var cmName = userCache[cm2.assigneeDisplayName] ? userCache[cm2.assigneeDisplayName].name
                        : (userNameMap[cm2.assigneeDisplayName] || '');
                    cmAsg = { name: cmName || '', displayName: cm2.assigneeDisplayName };
                }
                push('missingComponent', 'setComponent', '补 component（LLM 判读）',
                    'LLM 判定 component=' + cm2.component + (cmAsg && cmAsg.displayName ? ' / assignee=' + cmAsg.displayName : ''),
                    '无 component；依据 ' + (src2.comments ? '评论 ' + src2.comments + ' 条' : '描述') +
                        (src2.logFiles && src2.logFiles.length ? '、log 附件 ' + src2.logFiles.join(',') : '') +
                        '；LLM(' + (cm2.model || '') + ')：' + (cm2.reason || ''),
                    {
                        confidence: cm2.confidence,
                        payload: { component: cm2.component, assignee: cmAsg ? { name: cmAsg.name || '', displayName: cmAsg.displayName || '' } : null },
                        evidence: { assignee: assignee.displayName || '', component: cm2.component, sources: src2, llm: cm2 }
                    });
            } else {
                push('missingComponent', 'needInfo', '信息待补',
                    '补 component（domain 统计缺失）',
                    'Bug 未设置 component；domain 列显示 TBD，无法进入 domain 概览与责任人统计' +
                        (cm2 && cm2.component ? '；LLM 低置信度猜测 component=' + cm2.component + '（' + (cm2.reason || '') + '）' : ''),
                    { confidence: 'medium', evidence: { assignee: assignee.displayName || '' } });
            }
        }

        // 3) 无优先级
        if (rules.rules.missingPriority && !prio) {
            push('missingPriority', 'needInfo', '信息待补',
                '补优先级（无法计算心跳/修复 SLA）',
                'Bug 未设置优先级，拿不到心跳与修复 SLA 阈值',
                { confidence: 'high', evidence: { assignee: assignee ? (assignee.displayName || '') : '' } });
        }

        var paused = slaInfo.paused;

        // 4) 静默超期（心跳）→ comment 催进展（无 assignee 的先补 assignee，不重复催）
        if (rules.rules.silenceNudge && !paused && assignee && (slaInfo.warn || slaInfo.red) && slaInfo.cadence !== null) {
            var who = assignee.displayName || assignee.name || '';
            var lvl = slaInfo.red ? '红牌' : '黄牌';
            var nudge = '@' + who + ' 本单已静默 ' + silent + ' 天（' + (slaInfo.red ? '2' : '1') + '× 心跳 = ' + slaInfo.cadence + ' 天，' + lvl +
                '），请更新调试进展并给出 ETA。 ' + marker;
            push('silenceNudge', 'comment', (slaInfo.red ? '🔴 ' : '🟡 ') + '催进展 comment',
                'comment：' + lvl + '催进展（静默 ' + silent + ' 天 / 心跳 ' + slaInfo.cadence + ' 天）',
                '静默 ' + silent + ' 天 > ' + (slaInfo.red ? '2' : '1') + '× 心跳 ' + slaInfo.cadence + ' 天（第 ' + slaInfo.remindN + ' 次提醒周期）',
                {
                    confidence: 'high',
                    comment: nudge,
                    evidence: { silentDays: silent, heartbeat: slaInfo.cadence, red: !!slaInfo.red, remindN: slaInfo.remindN }
                });
        }

        // 5) 修复超期 → comment 要 ETA / 建议挂起
        if (rules.rules.fixOverdue && !paused && slaInfo.fixTarget !== null && (slaInfo.fixOver || 0) > 0) {
            var who2 = assignee ? (assignee.displayName || assignee.name || '') : '';
            var fixTxt = (who2 ? '@' + who2 + ' ' : '') + '本单已开 ' + slaInfo.daysOpen + ' 天，超过 ' + slaInfo.prio.toUpperCase() +
                ' 修复 SLA ' + slaInfo.fixTarget + ' 天（超期 ' + slaInfo.fixOver + ' 天），请更新 ETA；确需延后请在 JIRA 打 sla-paused 暂停追踪。 ' + marker;
            push('fixOverdue', 'comment', '⏰ 修复超期 comment',
                'comment：修复超期提醒（已开 ' + slaInfo.daysOpen + ' 天 / SLA ' + slaInfo.fixTarget + ' 天）',
                '已开 ' + slaInfo.daysOpen + ' 天 > 修复 SLA ' + slaInfo.fixTarget + ' 天，超期 ' + slaInfo.fixOver + ' 天',
                {
                    confidence: 'high',
                    comment: fixTxt,
                    evidence: { daysOpen: slaInfo.daysOpen, slaFix: slaInfo.fixTarget, fixOver: slaInfo.fixOver }
                });
        }

        // 6) 已修复（Implemented/Resolved）超 N 工作日未验证 → comment @reporter
        if (rules.rules.resolvedVerify && fixedSet.indexOf(statusName.toLowerCase()) >= 0) {
            var wd = workdaysSince(String(f.updated || '').slice(0, 10)) || 0;
            if (wd >= (rules.resolvedVerifyWorkdays || 3)) {
                var rep = reporter ? (reporter.displayName || reporter.name || '') : '';
                var vt = (rep ? '@' + rep + ' ' : '') + '本单状态为 ' + statusName + ' 已 ' + wd + ' 个工作日，请确认验证并关闭。 ' + marker;
                push('resolvedVerify', 'comment', '✅ 请验证 comment',
                    'comment：请 reporter 验证（' + statusName + ' 已 ' + wd + ' 工作日）',
                    '状态=' + statusName + '，距最后更新 ' + wd + ' 个工作日 ≥ ' + (rules.resolvedVerifyWorkdays || 3),
                    {
                        confidence: 'medium',
                        comment: vt,
                        evidence: { status: statusName, workdaysSinceUpdate: wd, reporter: rep }
                    });
            }
        }

        // 7) 打了 duplicate / wont_fix 等 label → 建议流转 Closed/Rejected
        if (rules.rules.labelClose && labels.length) {
            var hitLabel = null;
            labels.forEach(function (l) {
                if (!hitLabel && closeLabels.indexOf(String(l).toLowerCase()) >= 0) hitLabel = l;
            });
            if (hitLabel) {
                push('labelClose', 'setStatus', '关闭/拒绝建议',
                    '按 label「' + hitLabel + '」建议流转到 Closed/Rejected（需人工确认目标状态与原因）',
                    'label=' + hitLabel + '，但 JIRA 状态仍为 ' + statusName,
                    {
                        confidence: 'medium',
                        payload: { candidateStatuses: ['Closed', 'Rejected'], label: hitLabel },
                        evidence: { label: hitLabel, status: statusName }
                    });
            }
        }
    });

    // 排序：新 Bug 接入（intake*，最高优先级）→ 置信度 desc → 优先级 → 规则 → key
    var CONF_RANK = { high: 0, medium: 1, low: 2 };
    function isIntakeRule(r) { return String(r || '').indexOf('intake') === 0 ? 0 : 1; }
    out.sort(function (a, b) {
        return (isIntakeRule(a.rule) - isIntakeRule(b.rule)) ||
            (CONF_RANK[a.confidence] - CONF_RANK[b.confidence]) ||
            ((SEV_RANK[a.priority.toLowerCase()] === undefined ? 9 : SEV_RANK[a.priority.toLowerCase()]) -
             (SEV_RANK[b.priority.toLowerCase()] === undefined ? 9 : SEV_RANK[b.priority.toLowerCase()])) ||
            (a.rule < b.rule ? -1 : a.rule > b.rule ? 1 : 0) ||
            (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
    });
    stats.suggestions = out.length;
    return { suggestions: out, stats: stats };
}

// 占位：保留用于将来异步化（当前 buildSuggestions 对 userNameMap 做同步判定，用户名解析在 computeAndStore 里预取）

/** 取已保存的建议（不访问 JIRA） */
function readStored(projectInput, rules) {
    rules = rules || loadRules();
    var ctx = resolveContext(projectInput);
    var file = path.join(ROOT, rules.outputDir || 'data/triage', ctx.projectId + '.json');
    return readJSON(file);
}

/**
 * 计算并落盘（只读 JIRA，不写 JIRA）。
 * @param {string} projectInput - projectId 或 JIRA project key
 * @returns {Promise<object>} 建议结果
 */
async function computeAndStore(projectInput) {
    var rules = loadRules();
    var ctx = resolveContext(projectInput);
    var authHeader = getAuthHeader();
    if (!authHeader) throw new Error('JIRA 认证未配置');
    var issues = await fetchProjectBugs(authHeader, ctx.jiraProject);
    var userNameMap = await buildUserNameMap(authHeader, issues);

    // 解析所有需要的 owner 显示名 → username
    var cacheFile = path.join(ROOT, 'data', 'triage', 'user-map.json');
    var cache = readJSON(cacheFile) || {};
    var need = {};
    issues.forEach(function (issue) {
        var f = issue.fields || {};
        if (f.assignee) return;
        var comps = (f.components || []).map(function (c) { return (c && c.name) || ''; }).filter(Boolean);
        var domOwner = matchDomainOwner(ctx.domains, comps);
        if (domOwner.owner) need[domOwner.owner] = true;
    });
    var names = Object.keys(need);
    for (var i = 0; i < names.length; i++) {
        await resolveUser(authHeader, names[i], userNameMap, cache);
    }
    try { writeJSONAtomic(cacheFile, cache); } catch (e) { /* 缓存写失败不影响主流程 */ }

    // 新 Bug 接入：对描述完整的 Open Bug 跑 LLM 判定 component/assignee（只读分析）
    var intakeMap = {};
    try {
        intakeMap = await computeIntakeLLM(authHeader, issues, rules, ctx, userNameMap, cache);
    } catch (e) {
        console.error('[TriageLLM] 批量分类失败: ' + e.message);
    }

    // 无 component 的 Bug：拉评论/附件 log → LLM 判 component
    var compMap = {};
    try {
        compMap = await computeComponentLLM(authHeader, issues, rules, ctx, userNameMap, cache);
    } catch (e) {
        console.error('[TriageLLM] 无 component 批量分类失败: ' + e.message);
    }

    var built = buildSuggestions(ctx, issues, rules, userNameMap, cache, intakeMap, compMap);
    var payload = {
        success: true,
        mode: 'dryRun',
        readOnly: true,
        project: ctx.projectId,
        jiraProject: ctx.jiraProject,
        projectName: ctx.projectName || ctx.jiraProject,
        generatedAt: new Date().toISOString(),
        rulesVersion: rules.version || 1,
        rules: rules.rules,
        thresholds: {
            slaFix: sla.SLA_FIX,
            heartbeat: sla.SLA_CAD,
            resolvedVerifyWorkdays: rules.resolvedVerifyWorkdays || 3
        },
        stats: built.stats,
        suggestions: built.suggestions
    };
    var outFile = path.join(ROOT, rules.outputDir || 'data/triage', ctx.projectId + '.json');
    writeJSONAtomic(outFile, payload);
    return payload;
}

// ===================== 执行建议（写 JIRA） =====================

/** 按目标状态名找可用的 JIRA 流转并执行 */
async function transitionIssue(authHeader, key, targetNames) {
    var tr = await jiraGet(authHeader, '/rest/api/2/issue/' + encodeURIComponent(key) + '/transitions');
    var list = (tr && tr.transitions) || [];
    var hit = null;
    for (var i = 0; i < targetNames.length && !hit; i++) {
        var want = String(targetNames[i]).toLowerCase();
        for (var j = 0; j < list.length; j++) {
            var t = list[j];
            if (String(t.name || '').toLowerCase() === want ||
                (t.to && String(t.to.name || '').toLowerCase() === want)) { hit = t; break; }
        }
    }
    if (!hit) {
        throw new Error('JIRA 当前无流转到 [' + targetNames.join('/') + ']，可用流转: ' + list.map(function (t) { return t.name; }).join(', '));
    }
    await jiraWrite(authHeader, 'POST', '/rest/api/2/issue/' + encodeURIComponent(key) + '/transitions', { transition: { id: String(hit.id) } });
    return hit.name || (hit.to && hit.to.name) || '';
}

function appendAudit(entry) {
    try {
        var file = path.join(ROOT, 'data', 'triage', 'apply-audit.json');
        var arr = readJSON(file);
        if (!Array.isArray(arr)) arr = [];
        arr.push(entry);
        if (arr.length > 500) arr = arr.slice(arr.length - 500);
        writeJSONAtomic(file, arr);
    } catch (e) { /* ignore */ }
}

/**
 * 执行一条 triage 建议（写 JIRA）。成功后从已存建议里移除该条。
 * @param {string} projectInput - projectId 或 JIRA project key
 * @param {string} suggestionId - suggestion.id（triage-<key>-<rule>）
 * @param {string} actor - 操作人（审计用）
 */
async function applySuggestion(projectInput, suggestionId, actor) {
    var rules = loadRules();
    var ctx = resolveContext(projectInput);
    var stored = readStored(projectInput, rules);
    if (!stored) throw new Error('还没有生成建议，请先点「重新计算」');
    var sug = (stored.suggestions || []).filter(function (s) { return s.id === suggestionId; })[0];
    if (!sug) throw new Error('该建议已不存在（可能已被执行或已刷新），请重新计算');
    var authHeader = getAuthHeader();
    if (!authHeader) throw new Error('JIRA 认证未配置');
    var key = sug.key;
    var action = sug.action;
    var payload = sug.payload || {};
    var marker = rules.nudgeMarker || '[auto-triage]';
    var result = { ok: true, id: sug.id, key: key, rule: sug.rule, action: action, steps: [] };

    if (action === 'comment' || action === 'needInfo') {
        var body = action === 'comment' ? sug.comment : ('请补充：' + sug.title + '（' + sug.reason + '） ' + marker);
        if (!body) throw new Error('该建议没有可发送的 comment 文本');
        var r = await jiraWrite(authHeader, 'POST', '/rest/api/2/issue/' + encodeURIComponent(key) + '/comment', { body: body });
        result.steps.push({ op: 'addComment', ok: true, id: r.data && r.data.id });
    } else if (action === 'setAssignee') {
        var name = payload.assignee && payload.assignee.name;
        if (!name) throw new Error('建议里没有可用的 assignee username（需人工处理）');
        await jiraWrite(authHeader, 'PUT', '/rest/api/2/issue/' + encodeURIComponent(key), { fields: { assignee: { name: name } } });
        result.steps.push({ op: 'setAssignee', ok: true, name: name, displayName: payload.assignee.displayName || '' });
    } else if (action === 'intakeTriage') {
        var comp = payload.component;
        var asgName = payload.assignee && payload.assignee.name;
        if (!comp || !asgName) throw new Error('该建议缺少 component 或 assignee，请人工处理');
        await jiraWrite(authHeader, 'PUT', '/rest/api/2/issue/' + encodeURIComponent(key),
            { fields: { components: [{ name: comp }], assignee: { name: asgName } } });
        result.steps.push({ op: 'setFields', ok: true, component: comp, assignee: asgName });
        var trName = await transitionIssue(authHeader, key, [payload.transitionTo || 'Triaged']);
        result.steps.push({ op: 'transition', ok: true, to: trName });
    } else if (action === 'setComponent') {
        var comp2 = payload.component;
        if (!comp2) throw new Error('建议里没有可用的 component（需人工处理）');
        var fields2 = { components: [{ name: comp2 }] };
        var asg2 = payload.assignee && payload.assignee.name;
        if (asg2) fields2.assignee = { name: asg2 };
        await jiraWrite(authHeader, 'PUT', '/rest/api/2/issue/' + encodeURIComponent(key), { fields: fields2 });
        result.steps.push({ op: 'setComponent', ok: true, component: comp2, assignee: asg2 || '' });
    } else if (action === 'setStatus') {
        var targets = (payload.candidateStatuses && payload.candidateStatuses.length) ? payload.candidateStatuses : ['Closed', 'Rejected'];
        var trName2 = await transitionIssue(authHeader, key, targets);
        result.steps.push({ op: 'transition', ok: true, to: trName2 });
    } else {
        throw new Error('不支持的建议动作: ' + action);
    }

    // 从已存建议里移除该条并更新统计
    stored.suggestions = (stored.suggestions || []).filter(function (s) { return s.id !== suggestionId; });
    var st = stored.stats || (stored.stats = { byRule: {}, byAction: {}, byConfidence: {} });
    st.suggestions = stored.suggestions.length;
    if (st.byRule && st.byRule[sug.rule]) st.byRule[sug.rule]--;
    if (st.byAction && st.byAction[action]) st.byAction[action]--;
    if (st.byConfidence && st.byConfidence[sug.confidence]) st.byConfidence[sug.confidence]--;
    var outFile = path.join(ROOT, rules.outputDir || 'data/triage', ctx.projectId + '.json');
    writeJSONAtomic(outFile, stored);

    appendAudit({
        at: new Date().toISOString(), actor: actor || '', project: ctx.projectId,
        key: key, rule: sug.rule, action: action, title: sug.title, steps: result.steps
    });
    return result;
}

module.exports = {
    loadRules: loadRules,
    resolveContext: resolveContext,
    getAuthHeader: getAuthHeader,
    fetchProjectBugs: fetchProjectBugs,
    buildSuggestions: buildSuggestions,
    computeAndStore: computeAndStore,
    readStored: readStored,
    applySuggestion: applySuggestion,
    _internals: { mapSeverity: mapSeverity, matchDomainOwner: matchDomainOwner, workdaysSince: workdaysSince, checkDescription: checkDescription, extractLogSnippets: extractLogSnippets, isTextAttachment: isTextAttachment, stripJiraMarkup: stripJiraMarkup }
};
