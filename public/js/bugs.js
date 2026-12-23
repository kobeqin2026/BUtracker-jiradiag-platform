// Bug rendering, filtering, sorting

// ====== BU 时间轴过滤 (依据项目 BU执行时间 startDate~endDate) ======
// Bug 表只显示 BU 执行时间范围内的 bug (reportDate), 与一键总结统计口径一致

function getCurrentBuPeriod() {
    var project = (App.projectsList || []).find(function(p) { return p.id === App.currentProject; });
    if (project && project.startDate && project.endDate) {
        return { start: project.startDate, end: project.endDate };
    }
    return null;
}

// reportDate 为 YYYY-MM-DD, 可直接字典序比较
function isBugInBuPeriod(bug, period) {
    if (!period || !period.start || !period.end) return true; // 未设置BU时间 → 显示全部 (兼容老项目)
    var d = bug.reportDate || '';
    if (!d) return true;                                      // 缺日期保留, 避免数据"消失"
    return d >= period.start && d <= period.end;
}

function updateBuBugRangeHint(allBugs) {
    var hintEl = document.getElementById('bu-bug-range-hint');
    if (!hintEl) return;
    var period = getCurrentBuPeriod();
    var rangeCheckbox = document.getElementById('filter-bug-bu-range');
    var buRangeOn = rangeCheckbox ? rangeCheckbox.checked : true;
    if (period) {
        var text = '📅 BU时间轴: ' + period.start + ' ~ ' + period.end;
        if (buRangeOn) {
            var hiddenCount = (allBugs || []).filter(function(b) { return !isBugInBuPeriod(b, period); }).length;
            text += ' — 仅显示BU执行时间内的Bug';
            if (hiddenCount > 0) text += ' (时间轴外已隐藏 ' + hiddenCount + ' 条)';
        } else {
            text += ' — 已显示全部Bug (取消勾选"仅显示BU执行时间内的Bug"即展示时间轴外Bug)';
        }
        hintEl.textContent = text;
    } else {
        hintEl.textContent = '📅 未设置BU执行时间, 显示全部Bug (可在项目信息区设置BU执行时间)';
    }
}

function applyFiltersToBugs(bugs) {
    return bugs.filter(function(bug) {
        var normalizedSeverity = (bug.severity || '').toLowerCase();
        var filterSeverity = (App.currentBugFilters.severity || '').toLowerCase();
        
        if (App.currentBugFilters.bugId && bug.bugId.toLowerCase().indexOf(App.currentBugFilters.bugId.toLowerCase()) === -1) return false;
        if (App.currentBugFilters.domain && bug.domain.toLowerCase().indexOf(App.currentBugFilters.domain.toLowerCase()) === -1) return false;
        if (App.currentBugFilters.description && bug.description.toLowerCase().indexOf(App.currentBugFilters.description.toLowerCase()) === -1) return false;
        // "critical" = Highest/High (默认只显示Critical，可在筛选框切换)
        if (App.currentBugFilters.severity === 'critical') {
            if (normalizedSeverity !== 'highest' && normalizedSeverity !== 'high') return false;
        } else if (App.currentBugFilters.severity && normalizedSeverity !== filterSeverity) return false;
        if (App.currentBugFilters.status && bug.status !== App.currentBugFilters.status) return false;
        if (App.currentBugFilters.owner && bug.owner.toLowerCase().indexOf(App.currentBugFilters.owner.toLowerCase()) === -1) return false;
        
        // Hide closed/rejected bugs by default, unless explicitly filtered or checkbox is checked
        var isClosedStatus = (bug.status === 'closed' || bug.status === 'rejected');
        var isFilteringForClosed = (App.currentBugFilters.status === 'closed' || App.currentBugFilters.status === 'rejected');
        
        if (!App.currentBugFilters.showClosed && !isFilteringForClosed && isClosedStatus) {
            return false;
        }
        
        // BU 时间轴: 勾选"仅显示BU执行时间内的Bug"时才过滤 (默认勾选, 与一键总结口径一致)
        if (App.currentBugFilters.buRange !== false && !isBugInBuPeriod(bug, getCurrentBuPeriod())) return false;
        
        return true;
    });
}

function sortBugs(bugs) {
    var severityPriority = { 'highest': 0, 'high': 1, 'medium': 2, 'low': 3, 'lowest': 4 };
    
    if (!App.currentBugSort.field) {
        return bugs.sort(function(a, b) {
            // 1. Status: Closed/Rejected go to bottom
            var statusPriorityA = (a.status === 'closed' || a.status === 'rejected') ? 1 : 0;
            var statusPriorityB = (b.status === 'closed' || b.status === 'rejected') ? 1 : 0;
            if (statusPriorityA !== statusPriorityB) return statusPriorityA - statusPriorityB;
            
            // 2. Severity
            var priorityA = severityPriority[(a.severity || '').toLowerCase()] !== undefined ? severityPriority[(a.severity || '').toLowerCase()] : 999;
            var priorityB = severityPriority[(b.severity || '').toLowerCase()] !== undefined ? severityPriority[(b.severity || '').toLowerCase()] : 999;
            if (priorityA !== priorityB) return priorityA - priorityB;
            
            // 3. Date
            return new Date(b.reportDate) - new Date(a.reportDate);
        });
    }
    
    return bugs.sort(function(a, b) {
        var valA = a[App.currentBugSort.field];
        var valB = b[App.currentBugSort.field];
        
        if (App.currentBugSort.field === 'bugId') {
            valA = valA || '';
            valB = valB || '';
        } else if (App.currentBugSort.field === 'severity') {
            valA = severityPriority[(valA || '').toLowerCase()] !== undefined ? severityPriority[(valA || '').toLowerCase()] : 999;
            valB = severityPriority[(valB || '').toLowerCase()] !== undefined ? severityPriority[(valB || '').toLowerCase()] : 999;
        } else if (App.currentBugSort.field === 'reportDate') {
            valA = new Date(valA);
            valB = new Date(valB);
        } else {
            valA = (valA || '').toString().toLowerCase();
            valB = (valB || '').toString().toLowerCase();
        }
        
        var comparison = valA > valB ? 1 : valA < valB ? -1 : 0;
        return App.currentBugSort.direction === 'asc' ? comparison : -comparison;
    });
}

function updateBugSortIndicators() {
    document.querySelectorAll('.bug-table th').forEach(function(th) {
        th.classList.remove('sort-asc', 'sort-desc');
    });
    
    if (App.currentBugSort.field) {
        var th = document.querySelector('.bug-table th[data-sort="' + App.currentBugSort.field + '"]');
        if (th) {
            th.classList.add(App.currentBugSort.direction === 'asc' ? 'sort-asc' : 'sort-desc');
        }
    }
}

function renderBugs(bugs) {
    var tbody = getTableBody('bugs-body');
    updateBuBugRangeHint(bugs);
    
    if (bugs.length === 0) {
        tbody.appendChild(emptyTableRow(isAdmin() ? 9 : 8, '暂无Bug记录'));
        return;
    }
    
    var sortedBugs = sortBugs(applyFiltersToBugs(bugs));
    updateBugSortIndicators();
    
    if (sortedBugs.length === 0) {
        // 有数据但被筛选/BU时间轴过滤掉 → 明确提示
        var period = getCurrentBuPeriod();
        var hint = '';
        var rangeCheckbox = document.getElementById('filter-bug-bu-range');
        var buRangeOn = rangeCheckbox ? rangeCheckbox.checked : true;
        if (period && buRangeOn) {
            var outside = bugs.filter(function(b) { return !isBugInBuPeriod(b, period); }).length;
            if (outside > 0) hint = 'BU时间轴 (' + period.start + ' ~ ' + period.end + ') 内暂无Bug, 时间轴外有 ' + outside + ' 条已隐藏 (取消勾选可查看)';
        }
        if (!hint) hint = '没有符合筛选条件的Bug (可尝试重置筛选)';
        tbody.appendChild(emptyTableRow(isAdmin() ? 9 : 8, hint));
        return;
    }
    
    sortedBugs.forEach(function(bug) {
        var row = document.createElement('tr');
        row.setAttribute('data-bug-id', bug.id);
        // Mark closed/rejected rows for styling
        if (bug.status === 'closed' || bug.status === 'rejected') {
            row.classList.add('status-closed-row');
        }
        
        // Bug ID cell (JIRA link or plain text - safe)
        var idCell = document.createElement('td');
        var jiraLink = createJiraLink(bug.bugId, bug.jiraUrl);
        idCell.appendChild(jiraLink);
        row.appendChild(idCell);
        
        // Description (safe)
        var descCell = document.createElement('td');
        descCell.className = 'bug-description';
        descCell.textContent = bug.description || '';
        row.appendChild(descCell);
        
        // Domain (safe)
        var domainCell = document.createElement('td');
        domainCell.textContent = bug.domain || '';
        row.appendChild(domainCell);
        
        // Severity (safe)
        var sevCell = document.createElement('td');
        var severityDisplay = App.severityText[bug.severity] || bug.severity;
        var severityClass = App.severityColorClasses[bug.severity] || '';
        sevCell.className = severityClass;
        sevCell.textContent = severityDisplay || '';
        row.appendChild(sevCell);
        
        // Status (safe)
        var statusCell = document.createElement('td');
        statusCell.className = 'bug-status-static';
        statusCell.textContent = App.bugStatusText[bug.status] || bug.status || '';
        row.appendChild(statusCell);
        
        // Report date (safe)
        var dateCell = document.createElement('td');
        dateCell.textContent = bug.reportDate || '';
        row.appendChild(dateCell);
        
        // Owner (safe)
        var ownerCell = document.createElement('td');
        ownerCell.textContent = bug.owner || '';
        row.appendChild(ownerCell);
        
        // Debug Progress (safe - LLM summary from JIRA comments or manual input)
        // 2026-10-01: 渲染为时间戳记录列表(新→旧), 每条 AI归纳 前带时间戳; 仅管理员可见 AI归纳/添加/每条编辑按钮
        // 2026-10-02: 每条记录各自带 ✏️(编辑该条), 行级不再提供单一"编辑"
        // 2026-10-11: 只留最新的一条 — 不再累积历史, 仅展示/保存唯一的最新记录(hasProgress=false 仍标"⚠ 无显著进展")
        var progressCell = document.createElement('td');
        progressCell.className = 'debug-progress-cell';
        var progressRecords = bugProgressRecords(bug);
        if (progressRecords.length === 0) {
            var emptyProgress = document.createElement('span');
            emptyProgress.className = 'debug-progress-text';
            emptyProgress.textContent = '—';
            progressCell.appendChild(emptyProgress);
        } else {
            for (var ri = progressRecords.length - 1; ri >= 0; ri--) {
                progressCell.appendChild(createDebugProgressItem(progressRecords[ri], bug));
            }
        }
        if (isAdmin()) {
            var progressActions = document.createElement('div');
            progressActions.className = 'progress-actions';
            var aiBtn = document.createElement('button');
            aiBtn.className = 'progress-ai-btn user-only ' + userVisibleClass();
            aiBtn.textContent = '✨ AI归纳';
            aiBtn.addEventListener('click', function() { summarizeBugProgress(bug.id, aiBtn); });
            progressActions.appendChild(aiBtn);
            var progressAddBtn = document.createElement('button');
            progressAddBtn.className = 'user-only ' + userVisibleClass();
            progressAddBtn.textContent = '➕ 添加';
            progressAddBtn.addEventListener('click', function() { addBugProgress(bug.id); });
            progressActions.appendChild(progressAddBtn);
            progressCell.appendChild(progressActions);
        }
        row.appendChild(progressCell);
        
        // Actions (2026-10-01: 仅管理员可见可操作; 非管理员整列不渲染)
        if (isAdmin()) {
            var actionsCell = document.createElement('td');
            var editBtn = document.createElement('button');
            editBtn.className = 'edit-btn user-only ' + userVisibleClass();
            editBtn.textContent = '编辑';
            editBtn.addEventListener('click', function() { editBug(bug.id); });
            actionsCell.appendChild(editBtn);
            
            var deleteBtn = document.createElement('button');
            deleteBtn.className = 'delete-btn user-only ' + userVisibleClass();
            deleteBtn.textContent = '删除';
            deleteBtn.addEventListener('click', function() { deleteBug(bug.id); });
            actionsCell.appendChild(deleteBtn);
            
            row.appendChild(actionsCell);
        }
        tbody.appendChild(row);
    });
}

function editBug(bugId) {
    var bug = App.data.bugs.find(function(b) { return b.id === bugId; });
    if (!bug) return;
    
    App.currentEditBugId = bugId;
    document.getElementById('edit-bug-id').value = bug.bugId;
    document.getElementById('edit-bug-domain').value = bug.domain;
    document.getElementById('edit-bug-description').value = bug.description;
    document.getElementById('edit-bug-severity').value = bug.severity;
    document.getElementById('edit-bug-status').value = bug.status;
    document.getElementById('edit-bug-owner').value = bug.owner;
    
    openModal('edit-bug-modal');
}

function closeEditBugModal() {
    closeModal('edit-bug-modal');
    App.currentEditBugId = null;
}

function saveEditedBug() {
    if (!App.currentEditBugId) return;
    
    var bug = App.data.bugs.find(function(b) { return b.id === App.currentEditBugId; });
    if (!bug) return;
    
    bug.bugId = document.getElementById('edit-bug-id').value.trim();
    bug.domain = document.getElementById('edit-bug-domain').value.trim();
    bug.description = document.getElementById('edit-bug-description').value.trim();
    bug.severity = document.getElementById('edit-bug-severity').value;
    bug.status = document.getElementById('edit-bug-status').value;
    bug.owner = document.getElementById('edit-bug-owner').value.trim();
    
    saveAndRefresh('edit-bug-modal', renderBugs, 'bugs', function() { App.currentEditBugId = null; });
}

function deleteBugFromModal() {
    if (confirm('确定要删除这个Bug吗？')) {
        deleteBug(App.currentEditBugId);
        closeEditBugModal();
    }
}

function handleBugSort(field) {
    if (App.currentBugSort.field === field) {
        App.currentBugSort.direction = App.currentBugSort.direction === 'asc' ? 'desc' : 'asc';
    } else {
        App.currentBugSort.field = field;
        App.currentBugSort.direction = 'asc';
    }
    renderBugs(App.data.bugs);
}

function applyBugFilters() {
    App.currentBugFilters = {
        bugId: document.getElementById('filter-bug-id').value.trim(),
        domain: document.getElementById('filter-bug-domain').value.trim(),
        description: document.getElementById('filter-bug-description').value.trim(),
        severity: document.getElementById('filter-bug-severity').value,
        status: document.getElementById('filter-bug-status').value,
        owner: document.getElementById('filter-bug-owner').value.trim(),
        showClosed: document.getElementById('filter-bug-show-closed').checked,
        buRange: document.getElementById('filter-bug-bu-range').checked
    };
    renderBugs(App.data.bugs);
}

function resetBugFilters() {
    document.getElementById('filter-bug-id').value = '';
    document.getElementById('filter-bug-domain').value = '';
    document.getElementById('filter-bug-description').value = '';
    document.getElementById('filter-bug-severity').value = '';
    document.getElementById('filter-bug-status').value = '';
    document.getElementById('filter-bug-owner').value = '';
    document.getElementById('filter-bug-show-closed').checked = false;
    document.getElementById('filter-bug-bu-range').checked = true;
    
    App.currentBugFilters = { severity: '', showClosed: false, buRange: true };
    renderBugs(App.data.bugs);
}

// ==================== 从 JIRA 项目 Bug 同步到本地 (2026-09-30) ====================
// 从当前项目配置的 jiraProject(如 DEMO-A) 拉取 JIRA Bug 并 upsert 进本地 bugs 数组(主页面Bug表)。
// 配合默认严重性=所有严重性, 让 Medium 等其他严重性也默认可见。
async function syncJiraBugsToProject() {
    // 手动按钮：与 30 分钟自动更新走同一条链路（拉未关闭 + 同步既有单状态）
    return autoRefreshJiraBugs({ reason: 'manual' });
}

// ==================== BU Bug tracking 自动更新（2026-12-04） ====================
// 需求：页面常开不刷新，JIRA 新报的 Bug 看不到、已关闭的还挂在表里。
// 每 30 分钟自动跑一次：① import-jira 拉「未关闭」单（JQL 排除 Done/Closed/Rejected）并 upsert 进本地
// ② sync-jira-status 刷新本地已有单的最新状态 → 期间被关掉的变成 closed，默认筛选（不勾「显示已关闭」）下不再显示。
// 前端只读 JIRA + 写本地数据，不碰 JIRA。
var JIRA_BUG_AUTO_REFRESH_MS = 30 * 60 * 1000;   // 默认 30 分钟
var JIRA_BUG_AUTO_SYNC_KEY = 'bug_auto_sync_minutes';
var _jiraBugAutoTimer = null;
var _bugSyncState = { lastTime: '', lastResult: '', lastError: '', project: '' };

// 用户可设的自动更新间隔（分钟），0 = 关闭自动、只能手动。存 localStorage，按浏览器记住。
function getJiraBugAutoSyncMinutes() {
    var raw = null;
    try { raw = localStorage.getItem(JIRA_BUG_AUTO_SYNC_KEY); } catch (e) {}
    if (raw === null || raw === '') return 30;
    var n = parseInt(raw, 10);
    if (isNaN(n) || n < 0) return 30;
    return n;
}

function renderBugSyncInfo() {
    var el = document.getElementById('bug-auto-sync-info');
    if (!el) return;
    var m = getJiraBugAutoSyncMinutes();
    var text = m > 0 ? ('自动更新：每 ' + m + ' 分钟') : '自动更新：已关闭（仅手动同步）';
    if (_bugSyncState.lastTime) {
        text += '｜上次';
        if (_bugSyncState.lastResult === 'fail') text += '失败 ' + _bugSyncState.lastTime + '：' + (_bugSyncState.lastError || '未知错误');
        else text += ' ' + _bugSyncState.lastTime + (_bugSyncState.project ? ' · JIRA ' + _bugSyncState.project : '');
    } else {
        text += '｜尚未同步';
    }
    text += ' · 只显示未关闭';
    el.textContent = text;
}

function _bugSyncInfo(text) {
    var el = document.getElementById('bug-auto-sync-info');
    if (el && text) el.textContent = text;
}

// 设置/切换自动更新间隔：0 = 关闭；其它 = N 分钟。清旧定时器再按新值重建（幂等）
function setJiraBugAutoRefreshInterval(minutes) {
    var m = parseInt(minutes, 10);
    if (isNaN(m) || m < 0) m = 30;
    try { localStorage.setItem(JIRA_BUG_AUTO_SYNC_KEY, String(m)); } catch (e) {}
    if (_jiraBugAutoTimer) { clearInterval(_jiraBugAutoTimer); _jiraBugAutoTimer = null; }
    if (m > 0) {
        _jiraBugAutoTimer = setInterval(function() {
            // 未登录不跑：避免会话过期时自动请求 401 把用户踢回登录门
            if (typeof App === 'undefined' || !App || !App.currentUser) return;
            if (App._jiraBugAutoBusy) return;
            autoRefreshJiraBugs({ reason: 'auto' });
        }, m * 60 * 1000);
    }
    var sel = document.getElementById('bug-auto-sync-interval');
    if (sel && String(sel.value) !== String(m)) sel.value = String(m);
    renderBugSyncInfo();
}

function startJiraBugAutoRefresh() {
    setJiraBugAutoRefreshInterval(getJiraBugAutoSyncMinutes());
}

async function autoRefreshJiraBugs(opts) {
    opts = opts || {};
    var isAuto = opts.reason === 'auto';
    // 未登录（登录门后面）不跑：JIRA 同步接口要会话，未登录只会拿 401
    var loggedIn = (typeof isLoggedIn === 'function') ? isLoggedIn() : !!App.currentUser;
    if (!loggedIn) {
        if (!isAuto) showSyncStatus('请先登录后再从 JIRA 同步 Bug', 'warning');
        return false;
    }
    // projectsList 可能还没加载（登录门刚过就触发）→ 先补一次，否则找不到 jiraProject
    if (!(App.projectsList || []).length && typeof loadProjects === 'function') {
        try { await loadProjects(); } catch (e) {}
    }
    var proj = (App.projectsList || []).find(function(p) { return p.id === App.currentProject; });
    if (!proj || !proj.jiraProject) {
        if (!isAuto) showSyncStatus('当前项目未配置 JIRA 项目(jiraProject)，无法从JIRA同步 Bug', 'warning');
        _bugSyncInfo('自动同步：本项目未配置 JIRA 项目，仅显示本地 Bug');
        return false;
    }
    if (App._jiraBugAutoBusy) return false;
    App._jiraBugAutoBusy = true;
    try {
        if (!isAuto) showSyncStatus('正在从 JIRA(' + proj.jiraProject + ')拉取最新 Bug...', 'info');

        // ① 拉未关闭的 Bug（新报的补进来；已存在的覆盖 JIRA 字段，保留本地 debugProgress）
        var r = await apiCall('/api/data/import-jira', {
            method: 'POST',
            body: JSON.stringify({ project: proj.jiraProject, persistProjectId: App.currentProject })
        });
        if (!r || !r.success) throw new Error((r && r.error) || 'JIRA 导入失败');

        // ② 刷新本地已有单的状态（关单信息只在 JIRA，不刷新就会一直显示成未关闭）
        var keys = (App.data.bugs || []).filter(function(b) { return b.jiraKey; }).map(function(b) { return b.jiraKey; });
        if (keys.length) {
            var s = await apiCall('/api/data/sync-jira-status', { method: 'POST', body: JSON.stringify({ jiraKeys: keys }) });
            if (s && s.success && s.bugs) {
                var changed = 0;
                (App.data.bugs || []).forEach(function(bug) {
                    if (!bug.jiraKey) return;
                    var info = s.bugs[bug.jiraKey];
                    if (!info) return;
                    if (bug.status !== info.status || bug.jiraStatus !== info.jiraStatus) changed++;
                    bug.status = info.status;
                    bug.jiraStatus = info.jiraStatus;
                    if (info.owner) bug.owner = info.owner;
                });
                if (changed) await persistData();
            }
        }

        // ③ 与服务端对齐（①的落库发生在后端，前端要重拉一次才看到新单）
        await loadDataFromAPI();

        var t = new Date();
        _bugSyncState.lastTime = ('0' + t.getHours()).slice(-2) + ':' + ('0' + t.getMinutes()).slice(-2);
        _bugSyncState.lastResult = 'ok';
        _bugSyncState.lastError = '';
        _bugSyncState.project = proj.jiraProject;
        renderBugSyncInfo();
        if (!isAuto) {
            showSyncStatus('✓ 已同步 JIRA ' + proj.jiraProject + '：未关闭 ' + (r.bugs ? r.bugs.length : 0) + ' 条（新增 ' + (r.imported || 0) + ' / 更新 ' + (r.updated || 0) + '）', 'success');
        }
        return true;
    } catch (e) {
        var msg = (e && e.message) || String(e);
        _bugSyncState.lastTime = new Date().toTimeString().slice(0, 5);
        _bugSyncState.lastResult = 'fail';
        _bugSyncState.lastError = msg;
        renderBugSyncInfo();
        if (!isAuto) showSyncStatus('从JIRA同步Bug失败: ' + msg, 'warning');
        else console.warn('[BugAutoSync] ' + msg);
        return false;
    } finally {
        App._jiraBugAutoBusy = false;
    }
}

// ==================== Debug Progress (AI归纳 + 手工输入) ====================

// 2026-10-11: 只留最新的一条 — 恒返回唯一的最新记录 (镜像字段 debugProgress 等本身即最新一条), 不再读取历史累积
function bugProgressRecords(bug) {
    if (!bug) return [];
    var text = bug.debugProgress;
    if (!text || !String(text).trim()) return [];
    var rec = { text: text, timestamp: bug.debugProgressUpdatedAt, source: bug.debugProgressSource };
    if (bug.debugProgressHasProgress === false) rec.hasProgress = false;
    return [rec];
}

// 取"上一次 AI 归纳"的文本 (用于判断本次是否明显进展): 最新记录(镜像字段)且来源为 llm
function getPrevAiSummary(bug) {
    if (!bug) return '';
    if (bug.debugProgressSource === 'llm' && bug.debugProgress) return bug.debugProgress;
    return '';
}

// 2026-10-11: 只留最新的一条 — 新记录直接覆盖旧记录(不累积历史); 镜像字段本身即最新一条, 并清掉历史累积
function appendBugProgressRecord(bug, rec) {
    bug.debugProgress = rec.text;
    bug.debugProgressSource = rec.source;
    bug.debugProgressUpdatedAt = rec.timestamp;
    if (rec.hasProgress === false) bug.debugProgressHasProgress = false;
    else delete bug.debugProgressHasProgress;
    delete bug.debugProgressHistory;
}

// ISO → YYYY-MM-DD HH:mm 时间戳展示
function fmtDebugTs(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso);
    var p = function(n) { return (n < 10 ? '0' : '') + n; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
}

// LLM summarize debug progress from JIRA comments
async function summarizeBugProgress(bugId, btn) {
    var bug = App.data.bugs.find(function(b) { return b.id === bugId; });
    if (!bug) return;
    
    var jiraKey = bug.jiraKey || '';
    if (!jiraKey && bug.bugId && /^[A-Z0-9]+-\d+$/i.test(bug.bugId)) {
        jiraKey = bug.bugId;
    }
    if (!jiraKey) {
        alert('该Bug没有关联JIRA单号，无法AI归纳，请点击"✏️ 编辑"手工填写调试进展。');
        return;
    }
    
    var originalText = btn.textContent;
    btn.disabled = true;
    btn.innerHTML = '<span class="progress-ai-spin">⏳</span>归纳中...';
    
    try {
        var result = await apiCall('/api/data/bug-debug-progress/summarize', {
            method: 'POST',
            body: JSON.stringify({ jiraKey: jiraKey, previousSummary: getPrevAiSummary(bug) })
        });
        
        if (!result.success) {
            alert(result.error || 'AI归纳失败');
            return;
        }
        
        if (result.noComments || !result.summary) {
            alert(result.warning || '该Bug在JIRA没有评论，无法归纳。请点击"✏️ 编辑"手工填写调试进展。');
            return;
        }
        
        // 2026-10-02: 每次触发AI归纳都记录一条独立时间戳的记录(不再因"与上次无明显进展"而跳过记录);
        //   hasProgress 附在记录上, 渲染时对 false 标注"⚠ 无显著进展"以保留该信号
        appendBugProgressRecord(bug, {
            text: result.summary,
            timestamp: result.updatedAt || new Date().toISOString(),
            source: 'llm',
            hasProgress: (result.hasProgress === false ? false : true)
        });
        
        await persistData();
        renderBugs(App.data.bugs);
        showSyncStatus('✓ 已用AI从JIRA ' + result.commentCount + ' 条评论归纳调试进展，已新增时间戳记录', 'success');
    } catch (error) {
        console.error('AI summarize debug progress failed:', error);
        alert('AI归纳失败: ' + error.message);
    } finally {
        btn.disabled = false;
        btn.textContent = originalText;
    }
}

// 2026-10-02: 单条 debug-progress 记录渲染(时间戳+文本+无显著进展标注); 管理员可见该条 ✏️ 编辑按钮(编辑当前bug某一条记录)
function createDebugProgressItem(rec, bug) {
    var item = document.createElement('div');
    item.className = 'debug-progress-item';
    if (rec.timestamp) {
        var tsSpan = document.createElement('span');
        tsSpan.className = 'debug-progress-ts';
        tsSpan.textContent = fmtDebugTs(rec.timestamp);
        item.appendChild(tsSpan);
    }
    var pt = document.createElement('span');
    pt.className = 'debug-progress-text';
    pt.textContent = rec.text || '';
    item.appendChild(pt);
    if (rec.hasProgress === false) {
        var nop = document.createElement('span');
        nop.className = 'debug-progress-noprogress';
        nop.textContent = '⚠ 无显著进展';
        nop.style.cssText = 'color:#e67e22;margin-left:6px;font-size:11px;';
        item.appendChild(nop);
    }
    if (isAdmin()) {
        var editRecBtn = document.createElement('button');
        editRecBtn.className = 'debug-progress-edit-btn user-only ' + userVisibleClass();
        editRecBtn.textContent = '✏️';
        editRecBtn.title = '编辑这条调试进展';
        editRecBtn.addEventListener('click', function() { editBugProgress(bug.id, rec); });
        item.appendChild(editRecBtn);
    }
    return item;
}

// 2026-10-11: 只留最新的一条 → 编辑即为修改唯一的最新记录 (rec 参数保留仅为兼容旧调用, 忽略)
function editBugProgress(bugId, rec) {
    var bug = App.data.bugs.find(function(b) { return b.id === bugId; });
    if (!bug) return;
    App.currentEditProgressBugId = bugId;
    App.currentEditProgressRec = null;
    App.currentProgressMode = 'editLatest';
    document.getElementById('edit-progress-bugid').value = bug.bugId || '';
    document.getElementById('edit-progress-text').value = bug.debugProgress || '';
    setProgressModalMode('edit');
    openModal('edit-progress-modal');
}

// 2026-10-02: 手动"添加"一条调试进展记录(不预填现有内容), 保存 → append source='manual' + 独立时间戳
function addBugProgress(bugId) {
    var bug = App.data.bugs.find(function(b) { return b.id === bugId; });
    if (!bug) return;
    App.currentEditProgressBugId = bugId;
    App.currentEditProgressRec = null;
    App.currentProgressMode = 'add';
    document.getElementById('edit-progress-bugid').value = bug.bugId || '';
    document.getElementById('edit-progress-text').value = '';
    setProgressModalMode('add');
    openModal('edit-progress-modal');
}

function setProgressModalMode(mode) {
    var titleEl = document.querySelector('#edit-progress-modal .modal-title');
    if (titleEl) titleEl.textContent = (mode === 'add') ? '添加调试进展' : '调试进度 (Debug Progress)';
}

function closeEditProgressModal() {
    closeModal('edit-progress-modal');
    App.currentEditProgressBugId = null;
    App.currentEditProgressRec = null;
    App.currentProgressMode = null;
}

function saveEditedProgress() {
    if (!App.currentEditProgressBugId) return;
    var bug = App.data.bugs.find(function(b) { return b.id === App.currentEditProgressBugId; });
    if (!bug) return;
    var text = document.getElementById('edit-progress-text').value.trim();
    if (!text) { alert('调试进展内容不能为空'); return; }

    if (App.currentProgressMode === 'add') {
        // 2026-10-11: 只留最新一条 → 手动添加即覆盖为唯一的最新记录(source='manual' + 独立时间戳)
        appendBugProgressRecord(bug, { text: text, timestamp: new Date().toISOString(), source: 'manual' });
    } else {
        // 2026-10-11: 只留最新的一条 → 编辑即为原地更新唯一的最新记录
        bug.debugProgress = text;
        bug.debugProgressUpdatedAt = new Date().toISOString();
        bug.debugProgressSource = bug.debugProgressSource || 'manual';
        delete bug.debugProgressHasProgress; // 手动编辑后不再保留 LLM 的 hasProgress 标注
        delete bug.debugProgressHistory;
    }
    saveAndRefresh('edit-progress-modal', renderBugs, 'bugs', function() {
        App.currentEditProgressBugId = null;
        App.currentEditProgressRec = null;
        App.currentProgressMode = null;
    });
}

// ==================== 批量 AI 归纳所有 Debug Progress (2026-10-03) ====================
// 遍历所有有JIRA单号的Bug逐个执行AI归纳:
//   - 已有Debug Progress(任意来源) → 仅当LLM判定有新增内容(hasProgress!==false)才更新为最新一条记录; 无新增→跳过
//   - 尚无Debug Progress → 首次归纳, 直接生成一条记录
// 逐条调用后端 /api/data/bug-debug-progress/summarize (单条请求, 不阻塞, 逐条刷新进度条)
function getLatestProgressText(bug) {
    if (!bug) return '';
    if (bug.debugProgress && String(bug.debugProgress).trim()) return bug.debugProgress;
    var recs = bugProgressRecords(bug);
    if (recs.length && recs[recs.length - 1] && recs[recs.length - 1].text) return recs[recs.length - 1].text;
    return '';
}

function setBatchProgressUI(fillEl, textEl, done, total, added, skipped, noComments, errors) {
    var pct = total ? Math.round(done / total * 100) : 100;
    fillEl.style.width = pct + '%';
    var parts = [done + '/' + total, '更新' + added, '跳过' + skipped, '无评论' + noComments];
    if (errors) parts.push('失败' + errors);
    textEl.textContent = parts.join('  |  ');
}

async function batchSummarizeAllProgress() {
    if (!isAdmin()) return;
    var allBugs = App.data.bugs || [];
    var bugs = allBugs.filter(function(b) {
        var key = b.jiraKey || (b.bugId && /^[A-Z0-9]+-\d+$/i.test(b.bugId) ? b.bugId : '');
        return !!key;
    });
    var total = bugs.length;
    if (!total) {
        alert('没有可AI归纳的Bug（需有关联JIRA单号）。');
        return;
    }
    if (!confirm('将对 ' + total + ' 条有关联JIRA单号的Bug执行AI归纳：\n\n' +
        '· 已有Debug Progress的，仅当JIRA有新增内容才更新为最新一条记录；\n' +
        '· 无新增内容则跳过（保留原记录）；\n' +
        '· 尚无Debug Progress的，首次归纳生成一条记录。\n\n' +
        '每条会调用 JIRA + LLM，共约 ' + total + ' 次，耗时约几分钟，点击“确定”开始。')) {
        return;
    }

    var btn = document.getElementById('batch-ai-btn');
    var statusEl = document.getElementById('batch-ai-status');
    var progWrap = document.getElementById('batch-ai-progress');
    var fillEl = document.getElementById('batch-ai-progress-fill');
    var textEl = document.getElementById('batch-ai-progress-text');
    var origLabel = btn.textContent;

    btn.disabled = true;
    btn.textContent = '⏳ 批量归纳中...';
    progWrap.style.display = 'flex';
    statusEl.style.display = 'none';
    setBatchProgressUI(fillEl, textEl, 0, total, 0, 0, 0, 0);

    var done = 0, added = 0, skipped = 0, noComments = 0, errors = 0;
    try {
        for (var i = 0; i < bugs.length; i++) {
            var bug = bugs[i];
            var jiraKey = bug.jiraKey || (bug.bugId && /^[A-Z0-9]+-\d+$/i.test(bug.bugId) ? bug.bugId : '');
            var prev = getLatestProgressText(bug);
            try {
                var result = await apiCall('/api/data/bug-debug-progress/summarize', {
                    method: 'POST',
                    body: JSON.stringify({ jiraKey: jiraKey, previousSummary: prev })
                });
                if (result && result.success) {
                    if (result.noComments) {
                        noComments++;
                    } else if (!result.summary) {
                        skipped++;  // LLM 未产出内容 → 视为无新增, 跳过
                    } else if (prev && result.hasProgress === false) {
                        skipped++;  // 已有进展但无新增内容 → 忽略
                    } else {
                        appendBugProgressRecord(bug, {
                            text: result.summary,
                            timestamp: result.updatedAt || new Date().toISOString(),
                            source: 'llm',
                            hasProgress: (result.hasProgress === false ? false : true)
                        });
                        added++;
                    }
                } else {
                    errors++;
                }
            } catch (e) {
                errors++;
                console.error('[_bugprogress] batch summarize failed [' + jiraKey + ']:', e);
            }
            done++;
            setBatchProgressUI(fillEl, textEl, done, total, added, skipped, noComments, errors);
        }

        if (added > 0) {
            await persistData();
            renderBugs(App.data.bugs);
        }

        var sumMsg = '批量AI归纳完成：更新 ' + added + ' 条，跳过(无新增) ' + skipped + ' 条，无评论 ' + noComments + ' 条' + (errors ? '，失败 ' + errors + ' 条' : '');
        statusEl.textContent = '✓ ' + sumMsg;
        statusEl.style.display = 'block';
        showSyncStatus('✓ ' + sumMsg, 'success');
    } catch (e) {
        var errMsg = '批量AI归纳中断：' + (e && e.message || e);
        statusEl.textContent = errMsg;
        statusEl.style.display = 'block';
        showSyncStatus(errMsg, 'warning');
        console.error('[_bugprogress] batch summarize aborted:', e);
    } finally {
        btn.disabled = false;
        btn.textContent = origLabel;
        progWrap.style.display = 'none';
    }
}
