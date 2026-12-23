// ====== 一键总结 Daily Bring-up 状态 (方案C: 规则骨架 + LLM 润色) ======
// 依赖: apiCall (data.js), App (globals.js), escapeHtml 不可用则用本地安全创建

// 本地安全 HTML 转义
function summaryEscapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// 当前日期 YYYY-MM-DD (本地时区)
function summaryTodayStr() {
    var d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

// 当前时刻 YYYY-MM-DDTHH:MM (datetime-local 值, 支持同一天多次更新的快照选择)
function summaryNowLocal() {
    var d = new Date();
    var date = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    var time = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    return date + 'T' + time;
}

// 自动选取"最新有真实进度的日期"作为总结默认日期, 避免默认落在无进度的今天导致"今日无进度记录"
// 规则: 今天(本地)有进度 → 用今天当前时刻; 否则取最新有进度的日期, 全天口径(23:59)
function latestProgressDateTime() {
    var all = (App && App.data && App.data.dailyProgress) || [];
    if (!all.length) return null;
    var today = summaryTodayStr();
    var hasToday = all.some(function(p) { return p && p.date === today; });
    if (hasToday) return summaryNowLocal();
    var maxDate = '';
    all.forEach(function(p) { if (p && p.date && p.date > maxDate) maxDate = p.date; });
    return maxDate ? (maxDate + 'T23:59') : null;
}
function defaultSummaryDateTime() {
    var d = latestProgressDateTime();
    return d || summaryNowLocal();
}

// 打开总结弹窗 (默认自动生成一次; 传 {noAuto:true} 为纯查看, 不触发 LLM, 且只保留 历史总结/数据明细 两个 tab)
function openDailySummaryModal(opts) {
    var modal = document.getElementById('daily-summary-modal');
    if (!modal) return;
    modal.style.display = 'flex';
    // 查看模式隐藏 AI 总结 tab (一键总结/生成时恢复显示)
    var aiTabBtn = document.getElementById('summary-tab-ai');
    if (aiTabBtn) aiTabBtn.style.display = (opts && opts.noAuto) ? 'none' : 'inline-block';
    // 默认今天当前时刻 (若有进度用今天; 否则自动落在最新有进度的日期, 全天口径)
    document.getElementById('daily-summary-date').value = defaultSummaryDateTime();
    // 全天汇总日期默认今天
    var exportDate = document.getElementById('daily-summary-export-date');
    if (exportDate) exportDate.value = summaryTodayStr();
    // 邮件导出日期默认"今天之前最新有进度日期"; 清零进度条状态
    var mailDate = document.getElementById('daily-summary-mail-date');
    if (mailDate && !mailDate.value) mailDate.value = defaultMailExportDateStr();
    var dmProg = document.getElementById('daily-summary-mail-progress');
    if (dmProg) dmProg.style.display = 'none';
    document.getElementById('daily-summary-status').textContent = '';
    if (opts && opts.noAuto) {
        // 纯查看: 不触发 LLM, 直接展示历史快照列表 (已有的全部快照, 点击查看详情)
        switchSummaryTab('history');
        return;
    }
    generateDailySummary();
}

function closeDailySummaryModal() {
    document.getElementById('daily-summary-modal').style.display = 'none';
}

// Tab 切换
function switchSummaryTab(tab) {
    document.getElementById('summary-tab-ai').className = 'summary-tab-btn' + (tab === 'ai' ? ' active' : '');
    document.getElementById('summary-tab-data').className = 'summary-tab-btn' + (tab === 'data' ? ' active' : '');
    var historyBtn = document.getElementById('summary-tab-history');
    if (historyBtn) historyBtn.className = 'summary-tab-btn' + (tab === 'history' ? ' active' : '');
    var content = document.getElementById('daily-summary-content');
    // 重新按当前 tab 渲染
    if (tab === 'ai' && window._summaryResult) renderSummaryAI(window._summaryResult);
    else if (tab === 'data' && window._summaryResult) renderSummaryData(window._summaryResult);
    else if (tab === 'history') loadSummaryHistory();
    else if (tab === 'data') {
        // 查看模式: 尚无当前快照 → 自动加载最新一条历史快照的数据明细
        if (content) content.innerHTML = '<div style="color: var(--muted); font-size: 14px; padding: 30px; text-align:center;">⏳ 加载最新快照数据明细...</div>';
        loadLatestSummary().then(function(item) {
            if (item) viewSummaryHistory(item.date, item.time || '');
            else if (content) content.innerHTML = '<div style="color: var(--muted); font-size: 14px; padding: 30px; text-align:center;">暂无历史快照，「一键总结Daily状态」生成后即可查看数据明细</div>';
        });
    }
}

// 获取最新一条历史快照的 date/time (查看模式"数据明细"tab 无当前快照时使用)
async function loadLatestSummary() {
    try {
        var res = await apiCall('/api/data/daily-summary/history?project=' + encodeURIComponent(App.currentProject), { cache: 'no-store' });
        if (!res || !res.success || !res.items || !res.items.length) return null;
        var last = res.items[res.items.length - 1];
        return { date: last.date, time: last.time || '' };
    } catch (e) {
        console.error('[DailySummary] loadLatestSummary error:', e.message);
        return null;
    }
}

// 查看BU daily状态: 纯查看 (打开查看窗口, 不触发 LLM 总结)
function manualGenerateDailySummary() {
    openDailySummaryModal({ noAuto: true });
}

// 一键总结Daily状态: 打开查看窗口并触发一次 LLM 总结 (以当前时刻生成并存档)
function oneClickDailySummary() {
    openDailySummaryModal({ noAuto: true });
    var dt = document.getElementById('daily-summary-date');
    if (dt) dt.value = defaultSummaryDateTime();
    generateDailySummary();
}

// 生成总结
async function generateDailySummary() {
    var dateTime = document.getElementById('daily-summary-date').value;
    var date = dateTime ? dateTime.slice(0, 10) : '';
    var time = dateTime && dateTime.length > 10 ? dateTime.slice(11) : '';
    var statusEl = document.getElementById('daily-summary-status');
    var contentEl = document.getElementById('daily-summary-content');
    var genBtn = document.getElementById('daily-summary-gen-btn');

    if (!date) { statusEl.textContent = '请选择总结时刻'; return; }
    var t0 = Date.now();
    var waitTimer = null;
    function updateWait() {
        if (!waitTimer) return;
        var n = Math.floor((Date.now() - t0) / 1000);
        statusEl.textContent = '生成中... (已等待 ' + n + 's，含各域逐条总结，通常 30~90 秒，视 LLM 负载而定)';
        statusEl.style.color = 'var(--muted)';
    }
    updateWait();
    waitTimer = setInterval(updateWait, 1000);
    genBtn.disabled = true;
    contentEl.innerHTML = '<div style="color: var(--muted); font-size: 14px; padding: 30px; text-align:center;">⏳ 正在生成总结，请稍候...</div>';

    try {
        var result = await apiCall('/api/data/daily-summary?project=' + encodeURIComponent(App.currentProject), {
            method: 'POST',
            body: JSON.stringify({ projectId: App.currentProject, date: date, time: time }),
            cache: 'no-store'
        });

        if (!result || !result.success) {
            throw new Error((result && result.error) || '生成失败');
        }

        window._summaryResult = result;
        if (waitTimer) { clearInterval(waitTimer); waitTimer = null; }
        // 自动存档到历史 (键=日期+时刻: 同时刻覆盖, 不同时刻新增快照) — 失败不影响展示
        var savedInfo = null;
        try { savedInfo = await saveSummaryToHistory(result); } catch (e) { console.error('[DailySummary] 存档失败:', e); }
        var tsText = (result.time ? ' ' + result.time : ' 全天');
        statusEl.textContent = (result.aiFailed ? '⚠ LLM润色失败，显示规则版数据明细' : '✓ 生成完成') +
            (savedInfo ? ' · 已存档(当日第' + savedInfo.dayCount + '条)' : '') + ' · 快照:' + result.date + tsText;
        statusEl.style.color = result.aiFailed ? 'var(--yellow)' : 'var(--green)';

        // 默认展示 AI 总结 tab；AI 失败则展示数据明细
        if (result.aiFailed || !result.ai) {
            switchSummaryTab('data');
        } else {
            switchSummaryTab('ai');
        }
    } catch (err) {
        console.error('[DailySummary] error:', err);
        if (waitTimer) { clearInterval(waitTimer); waitTimer = null; }
        statusEl.textContent = '生成失败: ' + err.message;
        statusEl.style.color = 'var(--red)';
        contentEl.innerHTML = '<div style="color: var(--red); font-size: 14px; padding: 30px; text-align:center;">生成失败: ' + summaryEscapeHtml(err.message) + '</div>';
    } finally {
        genBtn.disabled = false;
        if (waitTimer) { clearInterval(waitTimer); waitTimer = null; }
    }
}

// ---------- 安全 DOM 构建辅助 ----------
function summaryEl(tag, className, text) {
    var el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined && text !== null) el.textContent = String(text);
    return el;
}

function summaryCard(title, bodyEl, accentClass) {
    var card = summaryEl('div', 'summary-card' + (accentClass ? ' ' + accentClass : ''));
    var h = summaryEl('div', 'summary-card-title', title);
    card.appendChild(h);
    if (bodyEl) card.appendChild(bodyEl);
    return card;
}

// 渲染 AI 总结 tab
function renderSummaryAI(result) {
    var container = document.getElementById('daily-summary-content');
    container.innerHTML = '';
    var ai = result.ai || {};
    var frag = document.createDocumentFragment();

    // LLM 内容为空时的兜底提示 (服务不稳定/降级快照), 避免白屏
    if (!ai.overallStatus && (!ai.domainSummaries || !ai.domainSummaries.length) && !ai.criteriaVerdict && !ai.criticalBugsHighlight && !ai.riskAndNextSteps) {
        var warnCard = summaryCard('⚠ LLM 润色无内容', null, 'card-accent-yellow');
        warnCard.appendChild(summaryEl('div', 'summary-text',
            '本次 AI 总结未返回内容（生成时 LLM 服务不稳定）。可点击上方「🔄 生成总结」重新生成（已加自动重试），或查看「📋 数据明细」tab。'));
        frag.appendChild(warnCard);
        container.appendChild(frag);
        return;
    }

    // 总体状态
    if (ai.overallStatus) {
        frag.appendChild(summaryCard('📌 总体状态', summaryEl('div', 'summary-text', ai.overallStatus), 'card-accent-blue'));
    }

    // 每 domain 总结
    if (ai.domainSummaries && ai.domainSummaries.length) {
        var list = summaryEl('div', 'summary-list');
        ai.domainSummaries.forEach(function(ds) {
            var row = summaryEl('div', 'summary-domain-row');
            var name = summaryEl('span', 'summary-domain-name', ds.domain);
            row.appendChild(name);
            row.appendChild(summaryEl('span', 'summary-domain-summary', ds.summary || ''));
            list.appendChild(row);
        });
        frag.appendChild(summaryCard('🧩 各 Domain 当天状态', list));
    }

    // JIRA 测试用例进度 (与人工准出标准并列)
    var tcCardAI = buildTestcaseCard(result.skeleton && result.skeleton.testcases, ai.testcaseVerdict);
    if (tcCardAI) frag.appendChild(tcCardAI);

    // 准出标准判定
    if (ai.criteriaVerdict) {
        var verdict = ai.criteriaVerdict;
        var vClass = 'card-accent-yellow';
        if (verdict.indexOf('通过') !== -1 || verdict.indexOf('符合') !== -1) vClass = 'card-accent-green';
        else if (verdict.indexOf('未') !== -1 || verdict.indexOf('不') !== -1) vClass = 'card-accent-red';
        frag.appendChild(summaryCard('✅ BU准出标准判定', summaryEl('div', 'summary-text', verdict), vClass));
    }

    // Critical bug 调试进展 (突出)
    if (ai.criticalBugsHighlight && ai.criticalBugsHighlight !== '无') {
        var critCard = summaryCard('🔥 Critical Bug 调试进展', null, 'card-accent-red');
        var critBody = summaryEl('div', 'critical-highlight-box');
        critBody.appendChild(summaryEl('div', 'summary-text', ai.criticalBugsHighlight));
        // 附规则明细: 各 critical bug 的 debugProgress
        if (result.skeleton && result.skeleton.criticalBugs && result.skeleton.criticalBugs.length) {
            var critList = summaryEl('div', 'summary-list');
            result.skeleton.criticalBugs.forEach(function(b) {
                var row = summaryEl('div', 'summary-bug-row');
                var head = summaryEl('div', 'summary-bug-head');
                head.appendChild(summaryEl('span', 'bug-key', b.bugId));
                head.appendChild(summaryEl('span', 'bug-meta', ' [' + (b.domain || 'TBD') + '] ' + (b.statusLabel || b.status || '') + (b.owner ? ' / ' + b.owner : '')));
                row.appendChild(head);
                if (b.debugProgress) {
                    row.appendChild(summaryEl('div', 'debug-progress-text', '🔎 ' + b.debugProgress));
                    var src = b.debugProgressSource === 'manual' ? '手动填写' : (b.debugProgressSource === 'llm' ? 'LLM总结' : '');
                    if (src) row.appendChild(summaryEl('div', 'debug-progress-src', '来源: ' + src + (b.debugProgressUpdatedAt ? ' · ' + b.debugProgressUpdatedAt : '')));
                } else {
                    row.appendChild(summaryEl('div', 'debug-progress-text', '⚠ 暂无调试进展'));
                }
                critList.appendChild(row);
            });
            critBody.appendChild(critList);
        }
        critCard.appendChild(critBody);
        frag.appendChild(critCard);
    } else if (!ai.criticalBugsHighlight && result.skeleton && result.skeleton.criticalBugs && result.skeleton.criticalBugs.length) {
        // LLM 没单独写, 规则层给出
        var critCard2 = summaryCard('🔥 Critical Bug 列表 (highest/high)', null, 'card-accent-red');
        var critList2 = summaryEl('div', 'summary-list');
        result.skeleton.criticalBugs.forEach(function(b) {
            var row = summaryEl('div', 'summary-bug-row');
            var head = summaryEl('div', 'summary-bug-head');
            head.appendChild(summaryEl('span', 'bug-key', b.bugId));
            head.appendChild(summaryEl('span', 'bug-meta', ' [' + (b.domain || 'TBD') + '] ' + (b.statusLabel || b.status || '') + (b.owner ? ' / ' + b.owner : '')));
            row.appendChild(head);
            if (b.debugProgress) row.appendChild(summaryEl('div', 'debug-progress-text', '🔎 ' + b.debugProgress));
            else row.appendChild(summaryEl('div', 'debug-progress-text', '⚠ 暂无调试进展'));
            critList2.appendChild(row);
        });
        critCard2.appendChild(critList2);
        frag.appendChild(critCard2);
    }

    // 风险与下一步
    if (ai.riskAndNextSteps) {
        frag.appendChild(summaryCard('⚠️ 风险与下一步', summaryEl('div', 'summary-text', ai.riskAndNextSteps), 'card-accent-yellow'));
    }

    // 当天各 Domain 进度明细 (AI 总结下方补充详细行, 每条进度一行带时刻)
    var dsums = (result.skeleton && result.skeleton.domainSummaries) || [];
    var hasProg = dsums.some(function(d) { return d.dayProgress && d.dayProgress.length; });
    if (hasProg) {
        var progCard = summaryCard('📋 当天各 Domain 进度明细', null, 'card-accent-blue');
        var progBody = summaryEl('div', 'summary-list');
        dsums.forEach(function(d) {
            if (!d.dayProgress || !d.dayProgress.length) return;
            var head = summaryEl('div', 'summary-domain-name', d.name);
            head.style.marginTop = '6px';
            progBody.appendChild(head);
            d.dayProgress.forEach(function(p) {
                var line = '🕐 ' + (p.time || '') + ' ' + (p.workDone || '');
                if (p.nextSteps) line += ' → ' + p.nextSteps;
                if (p.blockers) line += ' ⛔ ' + p.blockers;
                progBody.appendChild(summaryEl('div', 'debug-progress-text', line));
            });
        });
        progCard.appendChild(progBody);
        frag.appendChild(progCard);
    }

    // 全部 bug 汇总提示
    if (result.skeleton && result.skeleton.allBugs) {
        var totalHint = summaryEl('div', 'summary-text muted-hint',
            '全部Bug共 ' + result.skeleton.allBugs.length + ' 条，见"数据明细"tab 或复制Markdown查看完整列表。');
        frag.appendChild(totalHint);
    }

    container.appendChild(frag);
}

// ---------- 规则明细渲染 ----------
function summaryTable(headers, rows) {
    var table = summaryEl('table', 'summary-table');
    var thead = summaryEl('thead');
    var tr = summaryEl('tr');
    headers.forEach(function(h) { tr.appendChild(summaryEl('th', '', h)); });
    thead.appendChild(tr);
    table.appendChild(thead);
    var tbody = summaryEl('tbody');
    rows.forEach(function(cells) {
        var r = summaryEl('tr');
        cells.forEach(function(c) {
            var td = summaryEl('td');
            if (c && c._el) td.appendChild(c._el);        // 预构建 DOM 节点 (安全)
            else if (c && c._html) td.innerHTML = c._html; // 仅受控样式 span (无用户数据)
            else td.textContent = (c === null || c === undefined) ? '' : String(c);
            r.appendChild(td);
        });
        tbody.appendChild(r);
    });
    table.appendChild(tbody);
    return table;
}

function statusBadgeHtml(label, kind) {
    var color = kind === 'ok' ? 'var(--green)' : kind === 'bad' ? 'var(--red)' : kind === 'warn' ? 'var(--yellow)' : 'var(--muted)';
    return '<span style="display:inline-block; padding:1px 8px; border-radius:10px; font-size:12px; background:' + color + '22; color:' + color + '; border:1px solid ' + color + '55;">' + summaryEscapeHtml(label) + '</span>';
}

// 今日进展单元格 (DOM 构建, 安全)
function progressCellEl(dayProgress) {
    var wrap = summaryEl('div');
    (dayProgress || []).forEach(function(p) {
        var parts = [];
        if (p.workDone) parts.push('✅ ' + p.workDone);
        if (p.nextSteps) parts.push('➡️ ' + p.nextSteps);
        if (p.blockers) parts.push('⛔ ' + p.blockers);
        if (!parts.length) parts.push('(记录无内容)');
        parts.forEach(function(t, i) {
            var line = summaryEl('div', 'progress-line');
            line.textContent = t;
            wrap.appendChild(line);
        });
    });
    return wrap;
}

// JIRA 测试用例进度卡片 (AI tab / 数据明细 tab 共用)
// 口径: 完成=Validated(含豁免); 用例准出 = 该域用例全部执行完(未执行0/执行中0)且无失败
// 与 BU准出标准(人工签核项)是两套口径, 卡片里分开标注, 不合并
function buildTestcaseCard(tc, aiVerdict) {
    if (!tc) return null;
    var card = summaryCard('🧪 各 Domain 测试用例进度 (JIRA' + (tc.plan ? ' ' + tc.plan : '') + ')', null,
        tc.available ? '' : 'card-accent-yellow');
    if (!tc.available) {
        card.appendChild(summaryEl('div', 'summary-text muted-hint',
            'JIRA 用例数据不可用: ' + (tc.error || '未知原因') + '（本次总结不含用例进度）'));
        return card;
    }
    card.appendChild(summaryEl('div', 'summary-text',
        '合计 ' + tc.total + ' 条：完成 ' + (tc.done + tc.waived) + ' (含豁免 ' + tc.waived + ') / 执行中 ' + tc.inprogress +
        ' / 未执行 ' + tc.todo + ' / 失败 ' + tc.fail + ' → 完成率 ' + tc.completionRate + '%'));
    if (aiVerdict) {
        var vEl = summaryEl('div', 'summary-text', '🤖 ' + aiVerdict);
        vEl.style.marginTop = '6px';
        card.appendChild(vEl);
    }
    var rows = (tc.domains || []).map(function(d) {
        var kind = !d.total ? '' : (d.state === 'fail' ? 'bad' : (d.state === 'ready' ? 'ok' : 'warn'));
        var rate = d.total ? ((d.done + d.waived) + '/' + d.total + ' (' + d.completionRate + '%)') : '—';
        return [d.name, d.plan || '—', rate, d.inprogress, d.todo, d.fail, { _html: statusBadgeHtml(d.stateLabel, kind) }];
    });
    card.appendChild(summaryTable(['Domain', 'JIRA计划', '完成/总数', '执行中', '未执行', '失败', '用例准出'], rows));
    card.appendChild(summaryEl('div', 'summary-text muted-hint',
        '口径: 完成=Validated, 完成/总数含豁免; 用例准出=该域用例全部执行完且无失败。与 BU准出标准(人工签核项)是两套口径。'));
    return card;
}

// 渲染数据明细 tab
function renderSummaryData(result) {
    var container = document.getElementById('daily-summary-content');
    container.innerHTML = '';
    var skel = result.skeleton;
    if (!skel) { container.appendChild(summaryEl('div', 'summary-text', '无数据')); return; }
    var frag = document.createDocumentFragment();

    // 1. 每 domain 当天状态
    var domCard = summaryCard('🧩 各 Domain 当天状态 (' + (skel.domainSummaries ? skel.domainSummaries.length : 0) + ' 个Domain)', null);
    var domRows = (skel.domainSummaries || []).map(function(d) {
        var statusKind = d.status === 'completed' ? 'ok' : (d.status === 'blocked' ? 'bad' : (d.status === 'in-progress' ? 'warn' : ''));
        var hasProgress = d.dayProgress && d.dayProgress.length;
        var doneCell = null;
        if (hasProgress) {
            doneCell = { _el: progressCellEl(d.dayProgress) };
        } else if (d.latestProgress) {
            doneCell = { _el: summaryEl('span', 'muted-hint', '今日无记录 (最近' + d.latestProgress.date + ': ' + (d.latestProgress.workDone || '') + ')') };
        } else {
            doneCell = { _el: summaryEl('span', 'muted-hint', '今日无进度记录') };
        }
        return [d.name || '-', d.owner || '-', { _html: statusBadgeHtml(d.statusLabel || d.status || '-', statusKind) }, d.startDate || '-', d.endDate || '-', doneCell];
    });
    domCard.appendChild(summaryTable(['Domain', '负责人', '状态', 'BU开始', 'BU准出', '今日进展 / 下一步 / 阻塞'], domRows));
    frag.appendChild(domCard);

    // 1.5 JIRA 测试用例进度 (按 domain, 数据源与 Domain 概览表同一接口)
    var tcCardData = buildTestcaseCard(skel.testcases, null);
    if (tcCardData) frag.appendChild(tcCardData);

    // 2. BU准出标准
    var c = skel.criteria || { total: 0, pass: 0, fail: 0, notReady: 0, items: [] };
    var verdictLine = c.total === 0 ? '未配置BU准出标准' :
        (c.allPass ? '✅ 全部通过，符合BU准出标准' : '❌ 未全部通过 (通过' + c.pass + '/不通过' + c.fail + '/未就绪' + c.notReady + ')');
    var critCard = summaryCard('✅ BU准出标准 (' + c.total + '条) — ' + verdictLine, null,
        c.total === 0 ? '' : (c.allPass ? 'card-accent-green' : 'card-accent-red'));
    var critRows = (c.items || []).map(function(it) {
        var kind = it.status === 'pass' ? 'ok' : (it.status === 'fail' ? 'bad' : 'warn');
        return [it.domain || '-', it.criteria || '-', it.signoffOwner || '-', { _html: statusBadgeHtml(it.statusLabel || it.status || '-', kind) }];
    });
    critCard.appendChild(summaryTable(['Domain', '准出标准', '签核人', '状态'], critRows));
    frag.appendChild(critCard);

    // 3. Critical bugs (突出)
    var critBugs = skel.criticalBugs || [];
    var critCard2 = summaryCard('🔥 Critical Bug (' + critBugs.length + ') — highest/high 突出显示', null, critBugs.length ? 'card-accent-red' : '');
    if (critBugs.length === 0) {
        critCard2.appendChild(summaryEl('div', 'summary-text muted-hint', '当前无 Critical (highest/high) Bug'));
    } else {
        var critRows2 = critBugs.map(function(b) {
            return [b.bugId || '-', b.domain || 'TBD', b.severity || '-', b.statusLabel || b.status || '-', b.owner || '-',
                b.debugProgress ? b.debugProgress : '⚠ 暂无调试进展'];
        });
        critCard2.appendChild(summaryTable(['Bug ID', 'Domain', 'Severity', '状态', 'Owner', 'Debug Progress'], critRows2));
    }
    frag.appendChild(critCard2);

    // 4. 全部 bugs
    var allBugs = skel.allBugs || [];
    var allCard = summaryCard('🐛 全部 Bug (' + allBugs.length + ')', null);
    if (allBugs.length === 0) {
        allCard.appendChild(summaryEl('div', 'summary-text muted-hint', '当前无Bug'));
    } else {
        var allRows = allBugs.map(function(b) {
            var sevKind = (b.severity === 'highest' || b.severity === 'high' || b.severity === 'critical') ? 'bad' : '';
            return [b.bugId || '-', b.domain || 'TBD', { _html: statusBadgeHtml(b.severity || '-', sevKind) }, b.statusLabel || b.status || '-', b.owner || '-', b.reportDate || '-'];
        });
        allCard.appendChild(summaryTable(['Bug ID', 'Domain', 'Severity', '状态', 'Owner', '报告日期'], allRows));
    }
    frag.appendChild(allCard);

    container.appendChild(frag);
}

// ---------- 复制 Markdown ----------
function buildSummaryMarkdown(result) {
    var skel = result.skeleton;
    var ai = result.ai || {};
    var L = [];
    var projectName = (skel.project && skel.project.name) ? skel.project.name : App.currentProject;
    var timeline = (skel.project && skel.project.startDate) ? (' (BU: ' + skel.project.startDate + ' ~ ' + (skel.project.endDate || '-') + ')') : '';
    L.push('# ' + projectName + ' Daily Bring-up 状态总结 — ' + skel.date + (result.time ? ' ' + result.time : '') + timeline);
    L.push('');

    if (ai.overallStatus) { L.push('## 📌 总体状态'); L.push(ai.overallStatus); L.push(''); }
    if (ai.riskAndNextSteps) { L.push('## ⚠️ 风险与下一步'); L.push(ai.riskAndNextSteps); L.push(''); }

    L.push('## 🧩 Domain 当天状态');
    (skel.domainSummaries || []).forEach(function(d) {
        var line = '- **' + d.name + '** (' + (d.owner || '无') + ', ' + (d.statusLabel || d.status || '') + (d.startDate || d.endDate ? ', 执行: ' + (d.startDate || '?') + ' ~ ' + (d.endDate || '?') : '') + ')';
        L.push(line);
        if (d.dayProgress && d.dayProgress.length) {
            d.dayProgress.forEach(function(p) {
                if (p.workDone) L.push('    - 完成: ' + p.workDone);
                if (p.nextSteps) L.push('    - 下一步: ' + p.nextSteps);
                if (p.blockers) L.push('    - 阻塞: ' + p.blockers);
            });
        } else if (d.latestProgress) {
            L.push('    - 今日无记录 (最近' + d.latestProgress.date + ': ' + (d.latestProgress.workDone || '') + ')');
        } else {
            L.push('    - 今日无进度记录');
        }
    });
    L.push('');

    var tcMd = skel.testcases;
    if (tcMd) {
        L.push('## 🧪 JIRA 测试用例执行进度 (' + (tcMd.plan || '') + ')');
        if (!tcMd.available) {
            L.push('- JIRA 用例数据不可用: ' + (tcMd.error || '未知原因'));
        } else {
            L.push('- 合计 ' + tcMd.total + ' 条：完成 ' + (tcMd.done + tcMd.waived) + (tcMd.waived ? ' (含豁免 ' + tcMd.waived + ')' : '') +
                ' / 执行中 ' + tcMd.inprogress + ' / 未执行 ' + tcMd.todo + ' / 失败 ' + tcMd.fail + ' → 完成率 ' + tcMd.completionRate + '%');
            L.push('');
            L.push('| Domain | JIRA计划 | 完成/总数 | 执行中 | 未执行 | 失败 | 用例准出 |');
            L.push('| --- | --- | --- | --- | --- | --- | --- |');
            (tcMd.domains || []).forEach(function(d) {
                var rate = d.total ? ((d.done + d.waived) + '/' + d.total + ' (' + d.completionRate + '%)') : '—';
                L.push('| ' + d.name + ' | ' + (d.plan || '—') + ' | ' + rate + ' | ' + d.inprogress + ' | ' + d.todo + ' | ' + d.fail + ' | ' + d.stateLabel + ' |');
            });
            L.push('');
            L.push('> 口径: 完成=Validated(含豁免); 用例准出=该域用例全部执行完且无失败。与BU准出标准(人工签核项)是两套口径。');
        }
        L.push('');
    }

    var c = skel.criteria || {};
    L.push('## ✅ BU准出标准 (' + (c.total || 0) + '条)');
    if (ai.criteriaVerdict) L.push(ai.criteriaVerdict);
    if (c.total === 0) L.push('未配置BU准出标准');
    else L.push(c.allPass ? '规则判定: 全部通过 ✅' : '规则判定: 通过' + c.pass + '/不通过' + c.fail + '/未就绪' + c.notReady + ' ❌');
    (c.items || []).forEach(function(it) {
        L.push('- [' + (it.statusLabel || it.status || '') + '] ' + (it.domain || '') + ' — ' + (it.criteria || '') + (it.signoffOwner ? ' (签核: ' + it.signoffOwner + ')' : ''));
    });
    L.push('');

    L.push('## 🔥 Critical Bug 调试进展 (highest/high)');
    var critBugs = skel.criticalBugs || [];
    if (ai.criticalBugsHighlight && ai.criticalBugsHighlight !== '无') L.push(ai.criticalBugsHighlight);
    if (critBugs.length === 0) L.push('- 无');
    critBugs.forEach(function(b) {
        L.push('- **' + b.bugId + '** [' + (b.domain || 'TBD') + '] ' + (b.statusLabel || b.status || '') + (b.owner ? ' / ' + b.owner : ''));
        if (b.debugProgress) L.push('    - 调试进展: ' + b.debugProgress);
        else L.push('    - 暂无调试进展');
    });
    L.push('');

    L.push('## 🐛 全部 Bug (' + (skel.allBugs || []).length + ')');
    L.push('| Bug ID | Domain | Severity | 状态 | Owner | 报告日期 |');
    L.push('| --- | --- | --- | --- | --- | --- |');
    (skel.allBugs || []).forEach(function(b) {
        L.push('| ' + (b.bugId || '-') + ' | ' + (b.domain || 'TBD') + ' | ' + (b.severity || '-') + ' | ' + (b.statusLabel || b.status || '-') + ' | ' + (b.owner || '-') + ' | ' + (b.reportDate || '-') + ' |');
    });
    L.push('');
    if (skel.lastUpdated) { L.push('> 数据最后更新: ' + skel.lastUpdated); }
    return L.join('\n');
}

// 复制文本到剪贴板 (兼容 http 非安全上下文), 状态提示
// 注意: http 内网下 navigator.clipboard 不可用 → execCommand fallback; 失败时弹出可手动复制的文本框, 绝不静默"已复制"
function copyTextToClipboard(text, okMsg) {
    var st = document.getElementById('daily-summary-status');
    function showOk() {
        if (st) { st.textContent = okMsg || '✓ 已复制'; st.style.color = 'var(--green)'; }
    }
    function showFail() {
        if (st) { st.textContent = '⚠ 浏览器拒绝自动复制，请在弹出文本框内 Ctrl+A / Ctrl+C 手动复制'; st.style.color = 'var(--red)'; }
        var box = document.getElementById('manual-copy-box');
        if (!box) {
            box = document.createElement('textarea');
            box.id = 'manual-copy-box';
            box.style.cssText = 'position:fixed; top:64px; right:16px; width:440px; height:320px; z-index:10000; background:#0d1117; color:#e6e9f2; border:1px solid #2a3350; border-radius:8px; padding:10px; font-size:12px; font-family:monospace; resize:both;';
            box.setAttribute('readonly', '');
            document.body.appendChild(box);
        }
        box.value = text;
        box.focus();
        box.select();
    }
    function fallback() {
        var ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.top = '-1000px';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        var ok = false;
        try { ta.focus(); ta.select(); ok = document.execCommand('copy'); } catch (e) { ok = false; }
        document.body.removeChild(ta);
        if (ok) showOk(); else showFail();
    }
    if (window.isSecureContext && navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(showOk).catch(fallback);
    } else {
        fallback();
    }
}
// 复制当前查看的快照 (单条) 为 Markdown
function copyDailySummaryMarkdown() {
    if (!window._summaryResult) { alert('请先生成总结'); return; }
    var md = buildSummaryMarkdown(window._summaryResult);
    var t = window._summaryResult.date + (window._summaryResult.time ? ' ' + window._summaryResult.time : ' 全天');
    copyTextToClipboard(md, '✓ 已复制当前快照 (' + t + ')');
}

// 复制指定日期的全天归纳汇总 Markdown — 两步复制:
// 第1步(点击): LLM 归纳构建内容并准备 (异步, 手势上下文已失效) → 提示再次点击
// 第2步(再次点击): 用户手势内同步写入剪贴板, 成功率高 (http 内网 execCommand 需要手势)
window._pendingDayCopy = null;

async function copyDaySummaryMarkdown() {
    var st = document.getElementById('daily-summary-status');
    // 第2步: 内容已就绪 → 手势内写入剪贴板
    if (window._pendingDayCopy) {
        var p = window._pendingDayCopy;
        window._pendingDayCopy = null;
        var btn2 = document.getElementById('daily-summary-copyday-btn');
        if (btn2) { btn2.style.boxShadow = ''; btn2.textContent = '📋 复制全天Markdown'; }
        copyTextToClipboard(p.text, p.okMsg);
        return;
    }
    // 第1步: 生成全天归纳内容
    var date = document.getElementById('daily-summary-export-date').value;
    if (!date) { alert('请先选择汇总日期'); return; }
    if (st) { st.textContent = '⏳ 正在LLM归纳 ' + date + ' 全天数据（含各域逐条总结，通常10-30秒）...'; st.style.color = 'var(--muted)'; }
    var t0 = Date.now();
    var waitTimer = setInterval(function() {
        // 实时反馈已用时 (LLM 耗时不定, 避免用户以为卡死)
        if (!st || window._pendingDayCopy) { clearInterval(waitTimer); return; }
        var sec = Math.round((Date.now() - t0) / 1000);
        st.textContent = '⏳ 正在LLM归纳 ' + date + ' 全天数据（含各域逐条总结，通常10-30秒）... 已等待 ' + sec + 's';
    }, 1000);
    try {
        var summRes = await apiCall('/api/data/daily-summary/summarize-day?project=' + encodeURIComponent(App.currentProject), {
            method: 'POST',
            body: JSON.stringify({ projectId: App.currentProject, date: date }),
            cache: 'no-store'
        });
        if (!summRes || !summRes.success) throw new Error((summRes && summRes.error) || '归纳失败');
        var summary = summRes.summary || {};
        var snapshots = summRes.snapshots || [];
        var md = buildDaySummaryMarkdown(date, snapshots, summary, !!summRes.aiFailed, tcViewFromRaw(await fetchTcProgressForSummary()));
        var snapCount = snapshots.length;
        clearInterval(waitTimer);
        window._pendingDayCopy = {
            text: md,
            okMsg: '✓ 已复制 ' + date + ' 全天归纳汇总 (' + snapCount + ' 个时刻快照' + (summRes.aiFailed ? ', 规则降级版' : ', AI归纳') + ')'
        };
        var btn = document.getElementById('daily-summary-copyday-btn');
        if (btn) { btn.style.boxShadow = '0 0 0 2px var(--green), 0 0 8px rgba(61,220,132,.5)'; btn.textContent = '📋 点击复制（内容已就绪）'; }
        if (st) {
            st.textContent = '✅ 全天汇总完成 (' + snapCount + ' 个时刻快照' + (summRes.aiFailed ? ', 规则降级版' : ', AI归纳') + ')，请再次点击『复制全天Markdown』按钮写入剪贴板';
            st.style.color = 'var(--green)';
        }
    } catch (err) {
        clearInterval(waitTimer);
        console.error('[DailySummary] copy day error:', err);
        if (st) { st.textContent = '汇总失败: ' + err.message; st.style.color = 'var(--red)'; }
    }
}

// BU 第 N 天 (从项目 BU 开始日算起): 返回 'BU 第 N 天' 或 ''
function buDayOf(date, proj) {
    try {
        if (!proj || !proj.startDate || !date) return '';
        var s0 = new Date(String(proj.startDate).slice(0, 10) + 'T00:00:00');
        var t0 = new Date(String(date).slice(0, 10) + 'T00:00:00');
        if (isNaN(s0.getTime()) || isNaN(t0.getTime())) return '';
        var diff = Math.round((t0.getTime() - s0.getTime()) / 86400000) + 1;
        return diff >= 1 ? 'BU 第 ' + diff + ' 天' : '';
    } catch (e) { return ''; }
}

// 取当前项目 JIRA 用例进度 (优先复用 domains.js 的 _tcCache; 未加载则按需拉一次)
async function fetchTcProgressForSummary() {
    var pid = App.currentProject || '';
    try { if (typeof _tcCache !== 'undefined' && _tcCache[pid] && _tcCache[pid].byComponent) return _tcCache[pid]; } catch (e) {}
    try {
        var r = await apiCall('/api/data/testcase-progress?project=' + encodeURIComponent(pid), { cache: 'no-store' });
        if (r && r.success) {
            try { if (typeof _tcCache !== 'undefined') _tcCache[pid] = r; } catch (e2) {}
            return r;
        }
    } catch (e) { console.error('[DailySummary] fetch tc progress error:', e.message); }
    return null;
}

// JIRA 用例进度视图 (全天Markdown用): 原始 byComponent + 当前项目域列表 → 与后端 skeleton.testcases 同结构
function tcViewFromRaw(raw) {
    if (!raw || !raw.byComponent) return null;
    var bc = raw.byComponent;
    var ds = (App.data && App.data.domains) || [];
    var plan = '', planKeys = null;
    if (raw.projects) {
        var pk = Object.keys(raw.projects)[0];
        if (pk) { plan = raw.projects[pk].plan || ''; planKeys = raw.projects[pk].planKeys || null; }
    }
    var out = { available: true, plan: plan, planKeys: planKeys, total: 0, done: 0, fail: 0, inprogress: 0, todo: 0, waived: 0, completionRate: 0, domains: [] };
    ds.forEach(function(d) {
        var v = bc[d.name];
        var total = v ? (v.total || 0) : 0, done = v ? (v.done || 0) : 0, fail = v ? (v.fail || 0) : 0;
        var ip = v ? (v.inprogress || 0) : 0, todo = v ? (v.todo || 0) : 0, wv = v ? (v.waived || 0) : 0;
        var stateLabel = total > 0 ? (fail > 0 ? '未通过(有失败用例)' : ((todo === 0 && ip === 0) ? '用例已全部执行' : '执行中(有未执行)')) : '无JIRA用例';
        out.domains.push({
            name: d.name, total: total, done: done, fail: fail, inprogress: ip, todo: todo, waived: wv,
            completionRate: total ? Math.round((done + wv) * 100 / total) : 0, stateLabel: stateLabel
        });
        out.total += total; out.done += done; out.fail += fail; out.inprogress += ip; out.todo += todo; out.waived += wv;
    });
    out.completionRate = out.total ? Math.round((out.done + out.waived) * 100 / out.total) : 0;
    return out;
}

// 构建"全天归纳汇总"Markdown: LLM 归纳(整体进展/亮点/风险/建议) + 实时各Domain全天动态
// @param {string} date - 'YYYY-MM-DD'
// @param {Array} snapshots - [{time, aiFailed, overall}] 历史时刻快照索引
// @param {Object} summary - {dayOverview, highlights[], risks[], nextSteps[], derived}
// @param {boolean} aiFailed
// @param {Object} tc - JIRA 用例进度视图 (tcViewFromRaw 产物; 可选)
function buildDaySummaryMarkdown(date, snapshots, summary, aiFailed, tc) {
    var L = [];
    var derived = (summary && summary.derived) || {};
    // 项目信息 (实时)
    var proj = (App.projectsList || []).find(function(p) { return p.id === App.currentProject; });
    var projectName = (proj && proj.name) ? proj.name : App.currentProject;
    var timeline = (proj && proj.startDate) ? (' (BU: ' + proj.startDate + ' ~ ' + (proj.endDate || '-') + ')') : '';
    L.push('# ' + projectName + ' Daily Bring-up 状态总结 — ' + date + ' 全天归纳汇总' + (buDayOf(date, proj) ? '（' + buDayOf(date, proj) + '）' : '') + timeline);
    L.push('');
    L.push('> ' + (aiFailed ? '⚠ 规则降级版（LLM归纳失败，基于实时数据）' : '✨ AI 归纳') + ' ｜ 历史快照 ' + (snapshots.length ? snapshots.length + ' 个' : '0 个（该日尚未生成总结快照，基于当前实时数据归纳）') + (snapshots.length ? '：' + snapshots.map(function(s) { return s.time; }).join(' / ') : ''));
    L.push('');

    // 1. 当天整体进展
    L.push('## 📌 当天整体进展');
    L.push(summary.dayOverview || derived.lastOverall || '无');
    L.push('');

    // 2. 主要进展
    L.push('## 🚀 主要进展');
    var hs = (summary && summary.highlights && summary.highlights.length) ? summary.highlights : [];
    if (!hs.length) L.push('- 无');
    hs.forEach(function(h) { L.push('- ' + h); });
    L.push('');

    // 3. 风险与阻塞
    L.push('## ⚠️ 风险与阻塞');
    var rs = (summary && summary.risks && summary.risks.length) ? summary.risks : [];
    if (!rs.length) L.push('- 无');
    rs.forEach(function(r) { L.push('- ' + r); });
    L.push('');

    // 4. 各 Domain 全天动态 (LLM 归纳每 domain 全天进展; LLM 失败时降级为规则压缩一句, 不逐条罗列)
    L.push('## 📋 各 Domain 全天动态');
    var perDomains = (summary && summary.perDomains) || [];
    if (perDomains.length) {
        perDomains.forEach(function(pd) {
            var dmInfo = (App.data.domains || []).find(function(d) { return String(d.name).trim() === String(pd.domain).trim(); });
            var statusLabel = dmInfo ? ((App.statusText && App.statusText[dmInfo.status]) || dmInfo.status) : '';
            L.push('### ' + pd.domain + (dmInfo ? ' (' + (dmInfo.owner || '无') + (statusLabel ? ', ' + statusLabel : '') + ')' : ''));
            L.push('- ' + pd.summary);
        });
    } else {
        // 降级: 规则压缩 (每个 domain 合并为一句, 不逐条复制)
        var domMap = {};
        (App.data.dailyProgress || []).forEach(function(p) {
            if ((p.date || '') !== date) return;
            var nm = p.domain || '未知';
            if (!domMap[nm]) {
                var dm = (App.data.domains || []).find(function(d) { return d.name === nm; });
                domMap[nm] = { name: nm, owner: (dm && dm.owner) || '', statusLabel: (dm && (App.statusText && App.statusText[dm.status])) ? App.statusText[dm.status] : (dm ? dm.status : ''), startDate: (dm && dm.startDate) || '', endDate: (dm && dm.endDate) || '', recs: [] };
            }
            domMap[nm].recs.push({ time: p.time || '', workDone: p.content || p.workDone || '', nextSteps: p.nextSteps || '', blockers: p.blockers || '' });
        });
        var domNames = Object.keys(domMap);
        if (!domNames.length) { L.push('- 当天各Domain均无进度记录'); }
        domNames.forEach(function(nm) {
            var d = domMap[nm];
            d.recs.sort(function(a, b) { return a.time < b.time ? -1 : (a.time > b.time ? 1 : 0); });
            var parts = d.recs.map(function(p) {
                var s = (p.time ? p.time + ' ' : '') + p.workDone;
                if (p.nextSteps) s += '(下一步:' + p.nextSteps + ')';
                if (p.blockers) s += '(阻塞:' + p.blockers + ')';
                return s;
            });
            L.push('### ' + nm + ' (' + (d.owner || '无') + ', ' + d.statusLabel + (d.startDate || d.endDate ? ', 执行: ' + (d.startDate || '?') + ' ~ ' + (d.endDate || '?') : '') + ')');
            L.push('- ' + parts.join('；'));
        });
    }
    L.push('');

    // 5. BU准出 (实时: 汇总统计 + 分域表格 + 未通过项)
    var crit = derived.criteria || {};
    L.push('## ✅ BU准出标准 (' + (derived.totalDomains || 0) + ' 个域, ' + (derived.activeDomains || 0) + ' 个有进度)');
    if (crit.total === 0) {
        L.push('- 未配置BU准出标准');
    } else {
        L.push('- 共 ' + crit.total + ' 条：通过 ' + crit.pass + ' / 不通过 ' + crit.fail + ' / 未就绪 ' + crit.notReady + (crit.allPass ? ' → 全部通过 ✅' : ' → 未全部通过'));
        // 分域统计
        var critByDomain = {};
        (App.data.buExitCriteria || []).forEach(function(c) {
            var dk = (typeof criteriaDomainKey === 'function') ? criteriaDomainKey(c.domain) : String(c.domain || '').trim();
            if (!critByDomain[dk]) critByDomain[dk] = { pass: 0, fail: 0, notReady: 0, fails: [] };
            var st = String(c.status || '').toLowerCase();
            if (st === 'pass') critByDomain[dk].pass++;
            else if (st === 'fail') { critByDomain[dk].fail++; critByDomain[dk].fails.push(c.criteria || c.name || ''); }
            else critByDomain[dk].notReady++;
        });
        // 表格
        L.push('');
        L.push('| Domain | 通过 | 不通过 | 未就绪 | 判定 |');
        L.push('| --- | --- | --- | --- | --- |');
        Object.keys(critByDomain).sort().forEach(function(dk) {
            var g = critByDomain[dk];
            var stotal = g.pass + g.fail + g.notReady;
            var verdict = (stotal > 0 && g.fail === 0 && g.notReady === 0) ? '✅ 达标' : (g.fail > 0 ? '❌ 未达标' : '⏳ 进行中');
            L.push('| ' + dk + ' | ' + g.pass + ' | ' + g.fail + ' | ' + g.notReady + ' | ' + verdict + ' |');
        });
        L.push('| **合计 (' + crit.total + ')** | **' + crit.pass + '** | **' + crit.fail + '** | **' + crit.notReady + '** | ' + (crit.allPass ? '✅ 全部通过' : '❌ 未全部通过') + ' |');
        var allFails = [];
        Object.keys(critByDomain).forEach(function(dk) {
            critByDomain[dk].fails.forEach(function(f) {
                allFails.push(dk + ': ' + f);
            });
        });
        if (allFails.length) {
            L.push('');
            L.push('- ⚠ 未通过项(' + allFails.length + '): ' + allFails.join('；'));
        }
    }
    L.push('');

    // 5.5 JIRA 测试用例执行进度 (与人工准出口径并列; 数据不可用则明确说明)
    if (tc) {
        L.push('### 🧪 测试用例执行进度 (JIRA' + (tc.plan ? ' ' + tc.plan : '') + ')');
        L.push('- 合计 ' + tc.total + ' 条：完成 ' + (tc.done + tc.waived) + ' / 执行中 ' + tc.inprogress +
            ' / 未执行 ' + tc.todo + ' / 失败 ' + tc.fail + ' → 完成率 ' + tc.completionRate + '%');
        var tcWith = (tc.domains || []).filter(function(d) { return d.total > 0; });
        if (tcWith.length) {
            L.push('- 分域完成/总数: ' + tcWith.map(function(d) {
                return d.name + ' ' + (d.done + d.waived) + '/' + d.total + (d.fail ? '(失败' + d.fail + ')' : '');
            }).join(' / '));
        }
        var tcReady = tcWith.filter(function(d) { return d.todo === 0 && d.inprogress === 0 && d.fail === 0; }).map(function(d) { return d.name; });
        L.push('- 用例已全部执行完的域: ' + (tcReady.length ? tcReady.join('、') : '无'));
        var tcNo = (tc.domains || []).filter(function(d) { return !d.total; }).map(function(d) { return d.name; });
        if (tcNo.length) L.push('- 无 JIRA 用例的域: ' + tcNo.join('、'));
        L.push('> 用例准出=该域用例全部执行完且无失败; 与上方人工签核准出标准为两套口径。');
        L.push('');
    }

    // 6. Critical Bug (实时: critical + BU 时间轴内 + 未关闭)
    L.push('## 🔥 Critical Bug（BU 时间轴内）');
    var cb = [];
    try {
        var buPeriod = (typeof getCurrentBuPeriod === 'function') ? getCurrentBuPeriod() : null;
        cb = (App.data.bugs || []).filter(function(b) {
            if (!isCriticalBug(b)) return false;
            if (buPeriod && typeof isBugInBuPeriod === 'function' && !isBugInBuPeriod(b, buPeriod)) return false;
            if (b.status === 'closed' || b.statusLabel === 'Closed' || b.status === 'CLOSED') return false;
            return true;
        });
    } catch (e) { cb = []; }
    if (!cb.length) L.push('- 无');
    cb.forEach(function(b) {
        L.push('- **' + (b.bugId || '-') + '** [' + (b.domain || 'TBD') + '] ' + (b.statusLabel || b.status || '') + (b.owner ? ' / ' + b.owner : '') + (b.debugProgress ? ' — ' + b.debugProgress : ''));
    });
    L.push('');

    // 6.5 完整 Bug List (实时, 全部)
    var allBugs = App.data.bugs || [];
    L.push('## 🐛 Bug List (全部 ' + allBugs.length + ' 条)');
    if (!allBugs.length) {
        L.push('- 无');
    } else {
        L.push('| Bug ID | Domain | Severity | Status | Owner |');
        L.push('| --- | --- | --- | --- | --- |');
        allBugs.forEach(function(b) {
            L.push('| ' + (b.bugId || '-') + ' | ' + (b.domain || 'TBD') + ' | ' + (b.severity || '-') + ' | ' + (b.statusLabel || b.status || '-') + ' | ' + (b.owner || '-') + ' |');
        });
    }
    L.push('');

    // 7. 快照索引 (历史时刻一句话概览)
    L.push('## ⏱ 历史快照索引');
    if (!snapshots.length) L.push('- 该日暂无历史总结快照（可先"生成总结"存档，再复制时会附上各时刻概览）');
    snapshots.forEach(function(s) {
        var badge = s.aiFailed ? '规则版' : 'AI版';
        L.push('- **' + s.time + '** [' + badge + ']' + (s.overall ? ': ' + s.overall : ''));
    });
    L.push('');
    return L.join('\n');
}

// ==================== 历史总结 (递增存储, 查看bringup 14天进度) ====================

// 生成成功后自动存档 → POST /api/data/daily-summary/save
// 键 = 日期+时刻: 同一天同时刻 → 覆盖更新; 不同时刻(当天多次更新) → 新增快照
async function saveSummaryToHistory(result) {
    var res = await apiCall('/api/data/daily-summary/save?project=' + encodeURIComponent(App.currentProject), {
        method: 'POST',
        body: JSON.stringify({
            projectId: App.currentProject,
            date: result.date,
            time: result.time || '',
            aiFailed: !!result.aiFailed,
            skeleton: result.skeleton,
            ai: result.ai || null
        }),
        cache: 'no-store'
    });
    if (!res || !res.success) return null;
    return { ok: true, mode: res.mode, dayCount: res.dayCount || 1 };
}

// 加载历史列表 (轻量) 并渲染
async function loadSummaryHistory() {
    var contentEl = document.getElementById('daily-summary-content');
    if (!contentEl) return;
    contentEl.innerHTML = '<div style="color: var(--muted); font-size: 14px; padding: 30px; text-align:center;">⏳ 加载历史总结...</div>';
    try {
        var res = await apiCall('/api/data/daily-summary/history?project=' + encodeURIComponent(App.currentProject), { cache: 'no-store' });
        if (!res || !res.success) throw new Error((res && res.error) || '加载失败');
        renderSummaryHistory((res.items || []).slice()); // 后端已按日期升序
    } catch (err) {
        console.error('[DailySummary] history load error:', err);
        contentEl.innerHTML = '<div style="color: var(--red); font-size: 14px; padding: 30px; text-align:center;">加载失败: ' + summaryEscapeHtml(err.message) + '</div>';
    }
}

// 渲染历史列表: 按日期分组 (最近日期在最上方), 组内同一日期的多个时刻快照按 time 升序 (同一天多次更新 → 多次总结)
function renderSummaryHistory(items) {
    var container = document.getElementById('daily-summary-content');
    if (!container) return;
    container.innerHTML = '';
    var frag = document.createDocumentFragment();

    if (!items.length) {
        frag.appendChild(summaryEl('div', 'summary-text muted-hint',
            '暂无历史总结。点击"生成总结"后会自动存档，按日期+时刻递增记录，可回看BU 14天bringup进度。'));
        container.appendChild(frag);
        return;
    }

    var days = [];
    items.forEach(function(item) {
        var day = days.find(function(g) { return g.date === item.date; });
        if (!day) { day = { date: item.date, snaps: [] }; days.push(day); }
        day.snaps.push(item);
    });

    frag.appendChild(summaryEl('div', 'summary-text',
        '📅 历史总结共 ' + items.length + ' 条快照 / ' + days.length + ' 天（最近日期在最上方，组内按时刻递增）— 点击任意一条查看完整总结'));
    frag.appendChild(summaryEl('div', 'summary-text muted-hint',
        '同一天多次更新可生成多个时刻快照（如 09:30 / 15:20），记录保存在 data/' + summaryEscapeHtml(App.currentProject) + '.daily-summaries.json'));

    // 日期降序: 最近的日期排最上方
    days.sort(function(a, b) { return a.date < b.date ? 1 : (a.date > b.date ? -1 : 0); });
    days.forEach(function(day) {
        // 日期组头
        var head = summaryEl('div', 'summary-text');
        head.style.cssText = 'font-weight:600; color:var(--accent); font-size:13px; margin:12px 0 6px; border-bottom:1px dashed var(--border); padding-bottom:4px;';
        head.textContent = '📅 ' + day.date + ' (' + day.snaps.length + ' 个时刻)';
        frag.appendChild(head);

        day.snaps.forEach(function(item) {
            var row = summaryEl('div', 'summary-history-row');
            row.style.cssText = 'display:flex; align-items:flex-start; gap:12px; padding:8px 12px; background:var(--panel2); border:1px solid var(--border); border-radius:8px; margin-bottom:6px; cursor:pointer;';
            row.addEventListener('click', function() { viewSummaryHistory(item.date, item.time || ''); });

            // 左侧: 时刻 + AI/规则徽章
            var left = summaryEl('div');
            var timeEl = summaryEl('div', '', item.time || '全天');
            timeEl.style.cssText = 'font-weight:600; color:var(--text); font-size:13px; min-width:44px;';
            left.appendChild(timeEl);
            var badgeColor = item.aiFailed ? 'var(--yellow)' : 'var(--green)';
            var badge = summaryEl('span', '', item.aiFailed ? '规则版' : 'AI版');
            badge.style.cssText = 'display:inline-block; padding:0 8px; border-radius:10px; font-size:11px; margin-top:3px; background:' + badgeColor + '22; color:' + badgeColor + '; border:1px solid ' + badgeColor + '55;';
            left.appendChild(badge);
            row.appendChild(left);

            // 右侧: 总体状态概览 + 统计
            var right = summaryEl('div');
            right.style.cssText = 'flex:1; min-width:0;';
            if (item.overview) {
                var ov = summaryEl('div', 'summary-text muted-hint', item.overview);
                // 完整展示多行 (不截断), 少下拉即可看全概要
                ov.style.cssText = 'font-size:12.5px; color:var(--muted); line-height:1.65; white-space:pre-wrap; margin-top:2px;';
                right.appendChild(ov);
            } else {
                right.appendChild(summaryEl('div', 'muted-hint', '(无AI总结，仅规则版数据)'));
            }
            var meta = 'Domain ' + item.counts.domains + ' · Critical ' + item.counts.criticalBugs + ' · Bug ' + item.counts.allBugs + ' · 准出 ' + item.counts.criteriaPass + '/' + item.counts.criteriaTotal;
            if (item.updatedAt) meta += ' · 更新 ' + String(item.updatedAt).split('T')[0];
            var metaEl = summaryEl('div', 'muted-hint', meta);
            metaEl.style.cssText = 'font-size:11px; color:var(--muted); margin-top:4px;';
            right.appendChild(metaEl);
            row.appendChild(right);

            row.appendChild(summaryEl('span', '', '查看 →'));
            frag.appendChild(row);
        });
    });

    container.appendChild(frag);
}

// 查看某天某个时刻的历史快照: 拉取该日全部快照 → 定位 time → 复用 AI总结/数据明细 渲染
async function viewSummaryHistory(date, time) {
    var contentEl = document.getElementById('daily-summary-content');
    if (!contentEl) return;
    contentEl.innerHTML = '<div style="color: var(--muted); font-size: 14px; padding: 30px; text-align:center;">⏳ 加载 ' + summaryEscapeHtml(date) + (time ? ' ' + summaryEscapeHtml(time) : '') + ' 总结...</div>';
    try {
        var res = await apiCall('/api/data/daily-summary/history/' + encodeURIComponent(date) + '?project=' + encodeURIComponent(App.currentProject), { cache: 'no-store' });
        if (!res || !res.success) throw new Error((res && res.error) || '加载失败');
        var snaps = res.items || [];
        var item = snaps.find(function(s) { return (s.time || '') === (time || ''); }) || snaps[snaps.length - 1];
        window._summaryResult = { success: true, date: item.date, time: item.time || '', skeleton: item.skeleton, ai: item.ai, aiFailed: item.aiFailed };
        var st = document.getElementById('daily-summary-status');
        if (st) {
            st.textContent = '📅 查看历史快照: ' + item.date + (item.time ? ' ' + item.time : ' 全天') + (item.aiFailed ? ' (规则版)' : '');
            st.style.color = 'var(--accent)';
        }
        // 查看模式(仅历史+数据两tab)下点击快照 → 展示数据明细; 否则按原逻辑(AI优先)
        var aiTabBtn = document.getElementById('summary-tab-ai');
        var aiTabHidden = aiTabBtn ? getComputedStyle(aiTabBtn).display === 'none' : true;
        if (aiTabHidden || item.aiFailed || !item.ai) switchSummaryTab('data');
        else switchSummaryTab('ai');
    } catch (err) {
        console.error('[DailySummary] history view error:', err);
        contentEl.innerHTML = '<div style="color: var(--red); font-size: 14px; padding: 30px; text-align:center;">加载失败: ' + summaryEscapeHtml(err.message) + '</div>';
    }
}

// ==================== 前日增量"邮件正文"导出 (subject+body, 供手动发送) ====================

// 昨天日期 YYYY-MM-DD (本地时区)
function summaryYesterdayStr() {
    var d = new Date(Date.now() - 86400000);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

// 邮件导出默认日期: 优先取"今天之前最新有真实进度的日期"(前日增量语义), 避免默认落在无数据日期导致空内容
function defaultMailExportDateStr() {
    var all = (App && App.data && App.data.dailyProgress) || [];
    var today = summaryTodayStr();
    var maxPast = '';
    all.forEach(function(p) { if (p && p.date && p.date < today && p.date > maxPast) maxPast = p.date; });
    return maxPast || summaryYesterdayStr();
}

// 打开邮件导出弹窗 (给日期输入框默认日期, 与控制条双向同步)
function openMailExportModal() {
    var modal = document.getElementById('mail-export-modal');
    if (!modal) return;
    var dateInput = document.getElementById('mail-export-date');
    var inline = document.getElementById('daily-summary-mail-date');
    if (dateInput) {
        if (!dateInput.value) dateInput.value = (inline && inline.value) ? inline.value : defaultMailExportDateStr();
        if (inline) inline.value = dateInput.value; // 两处显示一致
    }
    var meProg = document.getElementById('mail-export-progress');
    if (meProg) meProg.style.display = 'none';
    modal.style.display = 'flex';
}

function closeMailExportModal() {
    var modal = document.getElementById('mail-export-modal');
    if (modal) modal.style.display = 'none';
}

// 生成"前日增量"邮件正文 (调后端 mail-export, 单一渲染来源), 填入 subject/body
// 日期读取规则: 从 mail-export-modal 触发(重生成) → mail-export-date; 从 daily-summary 控制条触发 → daily-summary-mail-date
async function exportMailContent() {
    var inMailModal = (function() {
        var m = document.getElementById('mail-export-modal');
        if (!m) return false;
        var dis = m.style.display;
        return (dis === 'flex' || dis === 'block' || m.offsetParent !== null);
    })();
    var dateInput = inMailModal ? document.getElementById('mail-export-date') : document.getElementById('daily-summary-mail-date');
    var otherDate = inMailModal ? document.getElementById('daily-summary-mail-date') : document.getElementById('mail-export-date');
    var subjEl = document.getElementById('mail-export-subject');
    var bodyEl = document.getElementById('mail-export-body');
    if (!dateInput) dateInput = otherDate;
    if (!dateInput) return;
    if (!dateInput.value) dateInput.value = defaultMailExportDateStr();
    if (otherDate) otherDate.value = dateInput.value; // 双向同步, 两处显示一致
    var date = dateInput.value;

    // 进度反馈挂在用户当前看到的那个状态区 (inMailModal → mail-export-modal; 否则 daily-summary 控制条)
    var pfx = inMailModal ? 'mail-export' : 'daily-summary-mail';
    var st = document.getElementById(inMailModal ? 'mail-export-status' : 'daily-summary-status');
    var progWrap = document.getElementById(pfx + '-progress');
    var progFill = document.getElementById(pfx + '-progress-fill');
    var progText = document.getElementById(pfx + '-progress-text');

    // 生成期间禁用导出/重新生成按钮, 防重复点击
    var genBtns = [];
    ['daily-summary-mail-btn', 'mail-export-gen-btn'].forEach(function(id) {
        var b = document.getElementById(id);
        if (b) { b.disabled = true; genBtns.push(b); }
    });

    // 进度条 + 秒级倒计数 (LLM 归纳通常 10-30s; 超过即转"不确定模式"滑动条, 避免走完却未结束)
    var t0 = Date.now(), timer = null, running = true, BUDGET = 30;
    function tick() {
        if (!running) return;
        var el = Math.floor((Date.now() - t0) / 1000);
        if (progFill) {
            if (el >= BUDGET) {
                progFill.classList.add('ml-indeterminate');
                progFill.style.width = '100%';
            } else {
                progFill.classList.remove('ml-indeterminate');
                progFill.style.width = Math.min(100, Math.floor(el / BUDGET * 100)) + '%';
            }
        }
        if (progText) {
            progText.textContent = el >= BUDGET
                ? '生成中... 已等待 ' + el + ' 秒（超过通常时长，LLM 可能在重试，请多等片刻）'
                : '生成中... 已等待 ' + el + ' 秒（含各域总结，通常10-30秒）';
        }
        timer = setTimeout(tick, 1000);
    }
    if (st) { st.textContent = '⏳ 正在生成 ' + date + ' 前日增量邮件正文...'; st.style.color = 'var(--muted)'; }
    if (progWrap) progWrap.style.display = 'block';
    tick();

    function finish(msg, color) {
        running = false;
        if (timer) clearTimeout(timer);
        if (progWrap) progWrap.style.display = 'none';
        genBtns.forEach(function(b) { b.disabled = false; });
        var mSt = document.getElementById('mail-export-status');
        if (mSt) { mSt.textContent = msg; mSt.style.color = color; }
        if (st && st !== mSt) { st.textContent = msg; st.style.color = color; }
    }

    try {
        var res = await apiCall('/api/data/daily-summary/mail-export?project=' + encodeURIComponent(App.currentProject), {
            method: 'POST',
            body: JSON.stringify({ projectId: App.currentProject, date: date }),
            cache: 'no-store'
        });
        if (!res || !res.success) throw new Error((res && res.error) || '生成失败');
        if (subjEl) subjEl.value = res.subject;
        if (bodyEl) bodyEl.value = res.body;
        openMailExportModal();
        finish('✓ 已生成 ' + date + '（' + (res.aiFailed ? '规则降级版' : 'AI归纳') + '），可复制发送或下载 .msg（Outlook 邮件）', 'var(--green)');
    } catch (e) {
        console.error('[MailExport] error:', e);
        if (bodyEl) bodyEl.value = '';
        if (subjEl) subjEl.value = '';
        finish('生成失败: ' + e.message, 'var(--red)');
    }
}

// 下载邮件为 .msg (Outlook 邮件文件, 由后端 gen_msg.py 生成)
async function downloadMailFile() {
    var subj = (document.getElementById('mail-export-subject') && document.getElementById('mail-export-subject').value) || '';
    var body = (document.getElementById('mail-export-body') && document.getElementById('mail-export-body').value) || '';
    var dateInput = document.getElementById('mail-export-date') || document.getElementById('daily-summary-mail-date');
    var date = (dateInput && dateInput.value) || defaultMailExportDateStr();
    if (!subj && !body) { alert('请先生成邮件正文'); return; }
    var st = document.getElementById('mail-export-status');
    try {
        if (st) { st.textContent = '⏳ 正在生成 .msg 文件...'; st.style.color = 'var(--muted)'; }
        var resp = await fetch('/api/data/daily-summary/mail-export/msg', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ projectId: App.currentProject, date: date, subject: subj, body: body }),
            credentials: 'same-origin'
        });
        if (resp.status === 401) { handleTokenExpired(); throw new Error('登录已过期'); }
        if (!resp.ok) {
            var jew = await resp.json().catch(function() { return {}; });
            throw new Error(jew.error || ('HTTP ' + resp.status));
        }
        var blob = await resp.blob();
        var a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = (App.currentProject || 'gpu').replace(/[^A-Za-z0-9_-]/g, '') + '-' + date + '.msg';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(function() { URL.revokeObjectURL(a.href); }, 1000);
        if (st) { st.textContent = '✓ 已下载 .msg（直接双击用 Outlook 打开，Subject + 正文已填好）'; st.style.color = 'var(--green)'; }
    } catch (e) {
        console.error('[MailExport-msg] error:', e);
        if (st) { st.textContent = '下载 .msg 失败: ' + e.message; st.style.color = 'var(--red)'; }
    }
}