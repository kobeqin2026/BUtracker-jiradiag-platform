// Domain rendering and management

// ===== 域编辑脏标记 (2026-10-04) =====
// 背景: 页面加载自动 JIRA 同步(import-jira)会推进服务端 data.version; 若用户在同步回读完成前保存,
//   客户端携带的 version 是旧值 → POST 409 冲突 → retrySaveWithMerge 合并时 domains 默认"以服务端为准"
//   (防旧快照顶回服务端已更新的 owner/状态) → 用户刚编辑的备注/负责人/状态被丢弃 = "第一次保存不上"。
// 解法: 用户本次会话直接编辑过的域打上脏标记, 合并时该域客户端版本优先; 保存成功后统一清除。
var _dirtyDomainIds = {};
function markDomainDirty(id) { if (id) _dirtyDomainIds[id] = true; }
function getDirtyDomainIds() { return _dirtyDomainIds; }
function clearDirtyDomainIds() { _dirtyDomainIds = {}; }

function renderDomains(domains) {
    var tbody = getTableBody('domains-body');
    updateDomainActionThVisibility();
    
    domains.forEach(function(domain) {
        var row = document.createElement('tr');
        row.setAttribute('data-domain-id', domain.id);
        
        var statusDisplay = App.statusText[domain.status] || domain.status;
        var statusColor = App.statusColors[domain.status] || '#999';
        
        // Name cell (safe)
        var nameCell = document.createElement('td');
        nameCell.textContent = domain.name || '';
        row.appendChild(nameCell);
        
        // Owner cell (safe)
        var ownerCell = document.createElement('td');
        ownerCell.textContent = domain.owner || '';
        row.appendChild(ownerCell);
        
        // Status cell (只读显示; 修改统一通过操作列编辑按钮 → 弹窗)
        var editable = canEditDomain(domain.name);
        var statusCell = document.createElement('td');
        var span = document.createElement('span');
        span.className = 'status-display';
        span.style.backgroundColor = statusColor;
        span.style.color = 'white';
        span.style.padding = '4px 8px';
        span.style.borderRadius = '4px';
        span.textContent = statusDisplay;
        statusCell.appendChild(span);
        row.appendChild(statusCell);
        
        // BU开始时间 cell (只读文本)
        var startCell = document.createElement('td');
        startCell.className = 'domain-date-display';
        startCell.textContent = domain.startDate || '';
        row.appendChild(startCell);
        
        // BU准出时间 cell (只读文本)
        var endCell = document.createElement('td');
        endCell.className = 'domain-date-display';
        endCell.textContent = domain.endDate || '';
        row.appendChild(endCell);
        
        // 满足准出标准 cell: 从 BU Exit Criteria 按 domain 聚合, 进度条 绿=pass/红=fail/灰=未执行
        var criteriaCell = document.createElement('td');
        criteriaCell.appendChild(buildCriteriaProgress(domain.name));
        row.appendChild(criteriaCell);
        
        // 测试用例进度 cell: 异步从后端聚合 JIRA Sub-task 统计, 按组件=Domain 填充 (加载中先占位)
        var tcCell = document.createElement('td');
        tcCell.className = 'tc-progress-cell';
        tcCell.setAttribute('data-domain-name', domain.name || '');
        tcCell.textContent = '…';
        row.appendChild(tcCell);
        
        // Notes cell (safe) — 固定列宽+超长省略+悬停显示全文, 避免长备注撑破表格排版 (2026-10-04)
        // 备注：脏数据（字面 "undefined"/"null"）当空处理，别显示给用户
        var _notesTxt = (domain.notes === undefined || domain.notes === null) ? '' : String(domain.notes).trim();
        if (/^(undefined|null)$/i.test(_notesTxt)) _notesTxt = '';
        var notesCell = document.createElement('td');
        notesCell.className = 'notes-cell';
        notesCell.textContent = _notesTxt;
        notesCell.title = _notesTxt;
        row.appendChild(notesCell);
        
        // Actions cell (编辑: 仅 admin 或该 domain 的 owner 创建; 其他 domain 操作列留空=只读; 删除: 仅 admin)
        // 2026-10-01: 普通用户(无任何可编辑域)整列不渲染 actionsCell
        if (canSeeDomainActions()) {
            var actionsCell = document.createElement('td');
            if (editable) {
                var editBtn = document.createElement('button');
                editBtn.className = 'edit-btn';
                editBtn.textContent = '编辑';
                editBtn.addEventListener('click', function() { editDomain(domain.id); });
                actionsCell.appendChild(editBtn);
            }
            if (isAdmin()) {
                var deleteBtn = document.createElement('button');
                deleteBtn.className = 'delete-btn';
                deleteBtn.textContent = '删除';
                deleteBtn.addEventListener('click', function() { deleteDomain(domain.id); });
                actionsCell.appendChild(deleteBtn);
            }
            
            row.appendChild(actionsCell);
        }
        tbody.appendChild(row);
    });
    
    populateDomainDropdowns();
    fillTestcaseProgressCells();
}

// 🔍 搜索 JIRA 用户补全负责人候选
function searchJiraOwner() {
    var domain = App.data.domains.find(function(d) { return d.id === App.currentEditDomainId; });
    if (!domain) return;
    var q = window.prompt('输入 JIRA 用户关键字(姓名或工号):', '');
    if (q === null) return;  // 取消
    q = q.trim();
    if (!q) return;
    loadJiraOwnerOptions(domain.jiraProject || '', q);
}

function editDomain(domainId) {
    var domain = App.data.domains.find(function(d) { return d.id === domainId; });
    if (!domain) return;
    // 权限守卫: 仅 admin 或该 domain 的 owner 可编辑
    if (!canEditDomain(domain.name)) { alert('您只能编辑自己的Domain'); return; }
    
    App.currentEditDomainId = domainId;
    document.getElementById('edit-domain-name').value = domain.name || '';
    document.getElementById('edit-domain-owner').value = domain.owner || '';
    document.getElementById('edit-domain-status').value = domain.status || 'not-started';
    document.getElementById('edit-domain-start-date').value = domain.startDate || '';
    document.getElementById('edit-domain-end-date').value = domain.endDate || '';
    // ⚠ 必须 || ''：给 input.value 赋 undefined 会被浏览器转成字符串 "undefined"，
    //   用户随手一保存就把字面 "undefined" 写回 notes（2026-12-04 备注列一堆 undefined 的根因）
    document.getElementById('edit-domain-notes').value = domain.notes || '';
    
    // 负责人从 JIRA 用户列表选择(按 domain.jiraProject)
    loadJiraOwnerOptions(domain.jiraProject || '');
    
    openModal('edit-domain-modal');
}

// 加载 JIRA 用户填充负责人 datalist(组件 lead 全集; 带 q 时追加搜索)
async function loadJiraOwnerOptions(jiraProject, q) {
    var dl = document.getElementById('jira-owner-options');
    var hint = document.getElementById('owner-source-hint');
    if (!dl) return;
    var url = '/api/data/domain-source/users?jiraProject=' + encodeURIComponent(jiraProject);
    if (q) url += '&q=' + encodeURIComponent(q);
    if (q && hint) hint.textContent = '搜索中...';
    try {
        var resp = await fetch(url, {
            method: 'GET',
            credentials: 'same-origin',
            cache: 'no-store'
        });
        if (!resp.ok) throw new Error('HTTP ' + resp.status);
        var j = await resp.json();
        if (!j.success) throw new Error(j.error || '拉取失败');
        var frag = document.createDocumentFragment();
        (j.users || []).forEach(function(u) {
            var opt = document.createElement('option');
            opt.value = u.displayName;
            opt.label = u.displayName + ' (' + u.name + (u.source === 'component-lead' ? ', 组件负责人' : '') + ')';
            frag.appendChild(opt);
        });
        dl.innerHTML = '';
        dl.appendChild(frag);
        if (hint) {
            var leadCount = (j.users || []).filter(function(u) { return u.source === 'component-lead'; }).length;
            hint.textContent = q
                ? '共 ' + (j.users || []).length + ' 个候选(项目 ' + j.project + '), 含搜索补全'
                : leadCount + ' 位组件负责人(项目 ' + j.project + ')';
        }
    } catch (e) {
        if (!q) {
            dl.innerHTML = '';
            if (hint) hint.textContent = 'JIRA 用户加载失败: ' + e.message;
        }
        console.error('loadJiraOwnerOptions:', e.message);
    }
}

function closeEditDomainModal() {
    closeModal('edit-domain-modal');
    App.currentEditDomainId = null;
}

function saveEditedDomain() {
    if (!App.currentEditDomainId) return;
    
    var domain = App.data.domains.find(function(d) { return d.id === App.currentEditDomainId; });
    if (!domain) return;
    
    domain.name = document.getElementById('edit-domain-name').value.trim();
    domain.owner = document.getElementById('edit-domain-owner').value.trim();
    var newStatus = document.getElementById('edit-domain-status').value;
    if (newStatus !== domain.status) {
        domain.status = newStatus;
        // 用户手动修改状态 → 打标, 自动一致性(reconcile)不再覆盖手动状态 (2026-09-10)
        domain.statusManual = true;
    }
    // 选择"未完成"时清空 BU开始时间/BU准出时间 (2026-09-10 用户点名: 未开始域不应有执行窗口)
    if (newStatus === 'not-started') {
        document.getElementById('edit-domain-start-date').value = '';
        document.getElementById('edit-domain-end-date').value = '';
    }
    domain.startDate = document.getElementById('edit-domain-start-date').value || '';
    domain.endDate = document.getElementById('edit-domain-end-date').value || '';
    if (domain.startDate && domain.endDate && domain.startDate > domain.endDate) {
        alert('BU开始时间不能晚于BU准出时间');
        return;
    }
    // 备注落库前清洗：input 里可能残留浏览器把 undefined 转成的字面 "undefined"/"null"
    var _notesVal = (document.getElementById('edit-domain-notes').value || '').trim();
    if (/^(undefined|null)$/i.test(_notesVal)) _notesVal = '';
    domain.notes = _notesVal;
    
    // 本次会话编辑过该域 → 合并冲突时客户端优先 (防备注/负责人被 stale 合并丢弃, 2026-10-04)
    markDomainDirty(domain.id);
    
    saveAndRefresh('edit-domain-modal', renderDomains, 'domains', function() { App.currentEditDomainId = null; });
}

function deleteDomainFromModal() {
    if (confirm('确定要删除这个Domain吗？')) {
        deleteDomain(App.currentEditDomainId);
        closeEditDomainModal();
    }
}

function updateDomainStatus(domainId, newStatus) {
    var domain = App.data.domains.find(function(d) { return d.id === domainId; });
    if (domain) {
        if (!canEditDomain(domain.name)) { alert('您只能编辑自己的Domain'); return; }
        domain.status = newStatus;
        domain.statusManual = true; // 手动状态不被自动一致性覆盖 (2026-09-10)
        if (newStatus === 'not-started') { domain.startDate = ''; domain.endDate = ''; } // 选未完成清空BU窗口 (2026-09-10)
        markDomainDirty(domain.id);
        persistData();
        renderDomains(App.data.domains);
    }
}

// inline 更新 domain 执行时间 (startDate/endDate), 带先后关系校验
function updateDomainTime(domainId, field, value) {
    var domain = App.data.domains.find(function(d) { return d.id === domainId; });
    if (!domain) return;
    if (!canEditDomain(domain.name)) { alert('您只能编辑自己的Domain'); return; }
    if (value) {
        var other = field === 'startDate' ? 'endDate' : 'startDate';
        if (domain[other] && ((field === 'startDate' && value > domain[other]) || (field === 'endDate' && value < domain[other]))) {
            alert('BU开始时间不能晚于BU准出时间');
            renderDomains(App.data.domains); // 回滚重渲染
            return;
        }
    }
    domain[field] = value;
    markDomainDirty(domain.id);
    persistData();
    renderDomains(App.data.domains);
}

function deleteDomain(domainId) {
    // 删除仅限 admin (domain owner 无删除权限)
    if (!isAdmin()) { alert('仅管理员可删除Domain'); return; }
    if (confirm('确定要删除这个Domain吗？')) {
        var doomed = (App.data.domains || []).filter(function(d) { return d && d.id === domainId; })[0];
        var doomedName = doomed ? String(doomed.name || '') : '';
        // 记删除痕迹: 服务端据此落"删除墓碑", 之后任何 stale 页面(包括本页 409 合并重试)都写不回来
        if (typeof markDomainDeleted === 'function') markDomainDeleted(domainId, doomedName);
        App.data.domains = App.data.domains.filter(function(domain) { return domain.id !== domainId; });
        // 同名准出标准行一起收掉 (否则页面上还留一行孤立的 SLT 准出标准)
        if (doomedName && Array.isArray(App.data.buExitCriteria)) {
            App.data.buExitCriteria = App.data.buExitCriteria.filter(function(c) {
                if (!c || String(c.domain || '') !== doomedName) return true;
                if (typeof markCriteriaDeleted === 'function') markCriteriaDeleted(c.id);
                return false;
            });
            if (typeof renderBUExitCriteria === 'function') renderBUExitCriteria(App.data.buExitCriteria);
        }
        renderDomains(App.data.domains);
        persistData();
    }
}

function addNewDomain() {
    var newDomainName = document.getElementById('new-domain-name').value.trim();
    var newDomainOwner = document.getElementById('new-domain-owner').value.trim();
    
    if (!newDomainName) {
        alert('请输入Domain名称');
        return;
    }
    
    var newDomain = {
        id: 'domain-' + Date.now(),
        name: newDomainName,
        owner: newDomainOwner || 'TBD',
        status: 'not-started',
        startDate: '',
        endDate: '',
        notes: ''
    };
    
    App.data.domains.push(newDomain);
    // 本页主动新建 → 服务端据此清掉同名"删除墓碑", 允许重建同名域
    if (typeof markDomainAdded === 'function') markDomainAdded(newDomain.id);
    renderDomains(App.data.domains);
    document.getElementById('new-domain-name').value = '';
    document.getElementById('new-domain-owner').value = '';
    persistData();
}

// ===== 满足准出标准 进度条 =====
// 从 BU Exit Criteria 按 domain 聚合 (复用 bu-exit-criteria.js 的域名别名映射)
function criteriaDomainKey(name) {
    var norm = function(s) { return String(s || '').trim().toLowerCase().replace(/[\s\-/]/g, ''); };
    var map = (typeof CRITERIA_DOMAIN_MAP !== 'undefined') ? CRITERIA_DOMAIN_MAP : {};
    return norm(map[norm(name)] || name);
}

// ===== 状态一致性: 准出标准全部 pass → 自动置为已完成 + 记录 BU准出时间 =====
// 一旦某 domain 的 BU 准出标准全部通过(pass==total), 状态自动变为 completed(已完成),
// 并记录当下日期为 BU准出时间(endDate; 仅首次完成时写入, 不覆盖已有值)。
// 反向: 标准被改回(不再全部pass)且当前为 completed → 自动回退为 not-started(未开始)并清空 endDate。
// 在所有写操作(persistData)前调用; 返回是否有变化。
function reconcileDomainCompletion() {
    var changed = false;
    var now = new Date();
    var today = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0');
    var criteriaList = (App.data.buExitCriteria || []);
    (App.data.domains || []).forEach(function(dm) {
        var cList = criteriaList.filter(function(c) { return criteriaDomainKey(c.domain) === criteriaDomainKey(dm.name); });
        if (!cList.length) return; // 无准出标准的 domain 不自动完成也不回退
        var total = cList.length;
        var satisfied = cList.filter(function(c) { return c.status === 'pass' || c.status === 'waiver'; }).length;
        var allPass = (satisfied === total);
        if (allPass) {
            // 自动完成: 仅从未被手动设置过状态(未开始/无状态)自动置完成; 手动状态一律尊重
            // (statusManual=true = 用户通过编辑弹窗/状态下拉手动改过, 2026-09-10 修复 not-started 被拉回)
            if (!dm.statusManual && dm.status !== 'completed' && dm.status !== 'in-progress' && dm.status !== 'blocked') {
                dm.status = 'completed'; dm.endDate = dm.endDate || today; changed = true;
            }
            else if (dm.status === 'completed' && !dm.endDate) { dm.endDate = today; changed = true; }
        } else if (dm.status === 'completed' && !dm.statusManual) {
            // 标准不再全部pass: 回退为未开始并清空 BU准出时间 (双向一致); 用户手动设的 completed 不自动回退
            dm.status = 'not-started';
            if (dm.endDate) { dm.endDate = ''; changed = true; }
            else { changed = true; }
            console.log('[Domain] 准出标准不再全部通过, ' + dm.name + ' 回退为未开始并清空结束时间');
        }
    });
    if (changed) {
        console.log('[Domain] 状态一致性调整完成, completed domains:', App.data.domains.filter(function(d) { return d.status === 'completed'; }).map(function(d) { return d.name + '(结束:' + d.endDate + ')'; }).join(', ') || '无');
    }
    return changed;
}

// @param {string} domainName - 域概览中的域名
// @returns {HTMLElement} 进度条容器 (绿=pass / 红=fail / 灰=not-ready)
function buildCriteriaProgress(domainName) {
    var wrap = document.createElement('div');
    wrap.style.cssText = 'display:flex; align-items:center; gap:6px; min-width:140px;';

    var cList = (App.data.buExitCriteria || []).filter(function(c) {
        return criteriaDomainKey(c.domain) === criteriaDomainKey(domainName);
    });
    var total = cList.length;
    var pass = cList.filter(function(c) { return c.status === 'pass'; }).length;
    var fail = cList.filter(function(c) { return c.status === 'fail'; }).length;
    var waiver = cList.filter(function(c) { return c.status === 'waiver'; }).length;
    var notReady = total - pass - fail - waiver;

    if (total === 0) {
        wrap.textContent = '—';
        wrap.title = '该域无准出标准';
        return wrap;
    }

    var bar = document.createElement('div');
    bar.style.cssText = 'flex:1; height:8px; border-radius:4px; background:#3a4157; overflow:hidden; display:flex;';
    var segs = [
        { n: pass, color: '#2ecc71' },      // 绿: 通过
        { n: fail, color: '#e74c3c' },      // 红: 不通过
        { n: waiver, color: '#e0a800' },    // 黄: 豁免
        { n: notReady, color: '#6b7280' }   // 灰: 未执行
    ];
    segs.forEach(function(seg) {
        if (seg.n > 0) {
            var el = document.createElement('div');
            el.style.cssText = 'height:100%; background:' + seg.color + ';';
            el.style.width = (seg.n / total * 100) + '%';
            bar.appendChild(el);
        }
    });
    wrap.appendChild(bar);

    var label = document.createElement('span');
    label.textContent = pass + '/' + total;
    label.style.cssText = 'font-size:12px; color:#8b93a7; white-space:nowrap;';
    wrap.appendChild(label);
    wrap.title = '准出标准共 ' + total + ' 条: 通过 ' + pass + ' / 不通过 ' + fail + ' / 豁免 ' + waiver + ' / 未执行 ' + notReady;
    return wrap;
}

// ===== 测试用例进度 (BU测试计划 JIRA Sub-task 统计, 组件=Domain) =====
// 数据源: 后端 GET /api/data/testcase-progress (服务端聚合 JIRA, 状态归一: done=Validated / inprogress=进行中+Blocked / todo=Opened / waived=WAIVED)
// 按项目缓存: 切项目重新拉取; renderDomains 重渲染时秒填缓存, 不重复请求; 失败下次渲染可重试。
var _tcCache = {};    // {projectId: {byComponent:{...}, updatedAt}}
var _tcFetching = {}; // {projectId: true}

// 计划链接: JIRA 基础地址由 /api/config 下发(env JIRA_BASE_URL), 首次使用时拉一次并缓存
var _tcBasePromise = null;
function tcEnsureJiraBase() {
    if (App.jiraBaseUrl) return Promise.resolve(App.jiraBaseUrl);
    if (!_tcBasePromise) {
        _tcBasePromise = fetch('/api/config', { method: 'GET', credentials: 'same-origin', cache: 'no-store' })
            .then(function(r) { return r.json(); })
            .then(function(j) {
                if (j && j.jiraBaseUrl) App.jiraBaseUrl = j.jiraBaseUrl;
                if (j && j.phase1Projects) App.phase1Projects = j.phase1Projects;
                return App.jiraBaseUrl || '';
            })
            .catch(function() { return ''; });
    }
    return _tcBasePromise;
}

// 把"这个域的用例来自哪个 Test Plan"挂到单元格上: 悬停显示计划, 点击打开 JIRA 计划页
function bindTcPlanLink(cell, stats) {
    if (!stats || !stats.plan) return;
    cell.setAttribute('data-plan', stats.plan);
    cell.setAttribute('data-plan-summary', stats.planSummary || '');
    cell.style.cursor = 'pointer';
    cell.onclick = function() {
        tcEnsureJiraBase().then(function(base) {
            if (base) window.open(base + stats.plan, '_blank');
            else alert('JIRA 地址未配置(/api/config 的 jiraBaseUrl 为空), 无法打开 ' + stats.plan);
        });
    };
}

// 渲染单个单元格: 有统计显示 完成/执行中 + 迷你进度条, 否则占位
function renderTcCell(cell, byComponent) {
    var name = cell.getAttribute('data-domain-name');
    if (!name) return;
    var stats = byComponent[name] || null;
    if (!stats) {
        // 忽略大小写兜底 (JIRA 组件名大小写敏感坑: UCIe ≠ UCIE)
        var lower = String(name).toLowerCase();
        for (var k in byComponent) {
            if (String(k).toLowerCase() === lower) { stats = byComponent[k]; break; }
        }
    }
    var planTxt = (stats && stats.plan) ? ('计划 ' + stats.plan + (stats.planSummary ? ' ' + stats.planSummary : '')) : '';
    if (!stats || stats.total === 0) {
        cell.textContent = '—';
        if (stats && stats.plan) {
            // 计划已关联但计划下还没挂用例: 仍可点开核对 (不算"没关联")
            cell.title = planTxt + ' 下暂无测试用例（点击打开计划核对）';
            bindTcPlanLink(cell, stats);
        } else {
            // matched=false = JIRA 项目里既没有该域对应组件, 也没有标题含该域名的 Test Plan
            cell.title = (!stats || stats.matched === false)
                ? 'JIRA 项目中既无该域对应组件, 也无标题含该域名的 Test Plan'
                : '该域测试用例 0 条';
        }
        return;
    }
    // 进度条(对齐满足准出标准条): 颜色分段 绿=pass(通过) / 红=fail(失败) / 灰=未进行; 右侧纯数字标签 完成/总数
    var wrap = document.createElement('div');
    wrap.style.cssText = 'display:flex; align-items:center; gap:6px; min-width:140px;';
    var bar = document.createElement('div');
    bar.style.cssText = 'flex:1; height:8px; border-radius:4px; background:#3a4157; overflow:hidden; display:flex;';
    var segs = [
        { n: stats.done, color: '#2ecc71' },
        { n: stats.fail, color: '#e74c3c' },
        { n: stats.todo, color: '#6b7280' }
    ];
    segs.forEach(function(seg) {
        if (seg.n > 0) {
            var el = document.createElement('div');
            el.style.cssText = 'height:100%; background:' + seg.color + ';';
            el.style.width = (seg.n / stats.total * 100) + '%';
            bar.appendChild(el);
        }
    });
    wrap.appendChild(bar);
    // 纯数字标签: 完成数/总用例数 (无文字)
    var label = document.createElement('span');
    label.textContent = stats.done + '/' + stats.total;
    label.style.cssText = 'font-size:12px; color:#8b93a7; white-space:nowrap;';
    wrap.appendChild(label);
    cell.textContent = '';
    cell.appendChild(wrap);
    // 悬停: 状态明细 + 统计口径来源(哪个计划 / 哪个组件), 点击打开计划
    var srcTxt = (stats.source === 'domain.testPlan') ? '口径: 该域指定的 Test Plan'
        : (stats.source === 'plan-name') ? '口径: 标题匹配的 Test Plan'
        : (stats.source === 'component(plan-empty)') ? '口径: 按组件 ' + (stats.component || '') + ' 统计(计划内暂无用例)'
        : (stats.source === 'component') ? '口径: 按组件 ' + (stats.component || '') + ' 统计'
        : (String(stats.source || '').indexOf('owner-split') !== -1)
            ? '口径: 计划 ' + (stats.plan || '') + ' 内按用例负责人拆分（本域 ' + stats.total + ' 条）'
        : '口径: 计划';
    var splitTxt = '';
    if (stats.splitByOwner && stats.ownerBreakdown && stats.ownerBreakdown.length) {
        splitTxt = '\n负责人拆分: ' + stats.ownerBreakdown.map(function (o) { return o.owner + ' ' + o.total + ' 条'; }).join(' · ');
    }
    cell.title = '共 ' + stats.total + ' 条：通过 ' + stats.done + ' · 失败 ' + stats.fail +
        ' · 未进行 ' + stats.todo + ' · 执行中 ' + stats.inprogress + ' · 豁免 ' + stats.waived +
        '\n' + srcTxt + (planTxt ? ' · ' + planTxt : '') + (stats.plan ? '（点击打开计划）' : '') + splitTxt;
    if (stats.plan) bindTcPlanLink(cell, stats);
}

// 用缓存刷新当前表格全部测试用例进度单元格 (renderDomains 重渲染后立即回填)
function fillTcCellsFromCache(projectId) {
    var cache = _tcCache[projectId];
    if (!cache) return;
    var rows = document.querySelectorAll('#domains-body tr');
    rows.forEach(function(tr) {
        var cell = tr.querySelector('.tc-progress-cell');
        if (cell) renderTcCell(cell, cache.byComponent);
    });
}

// 入口: 有缓存立即填; 无缓存/失败后触发一次拉取 (每项目最多并发一次)
function fillTestcaseProgressCells() {
    var projectId = App.currentProject;
    if (!projectId) return;
    fillTcCellsFromCache(projectId);
    if (_tcCache[projectId] || _tcFetching[projectId]) return;
    _tcFetching[projectId] = true;
    fetch('/api/data/testcase-progress?project=' + encodeURIComponent(projectId), {
        method: 'GET',
        credentials: 'same-origin',
        cache: 'no-store'
    })
    .then(function(r) { return r.json(); })
    .then(function(j) {
        _tcFetching[projectId] = false;
        if (j && j.success && j.byComponent) {
            _tcCache[projectId] = { byComponent: j.byComponent, updatedAt: j.updatedAt };
            fillTcCellsFromCache(projectId);
        } else {
            markTcCellsError((j && j.error) ? j.error : '未知错误');
        }
    })
    .catch(function(err) {
        _tcFetching[projectId] = false;
        markTcCellsError(String(err && err.message ? err.message : err));
    });
}

// 拉取失败: 未填充的单元格标记 ⚠ + 悬浮错误原因 (下次 renderDomains 自动重试)
function markTcCellsError(msg) {
    var rows = document.querySelectorAll('#domains-body tr');
    rows.forEach(function(tr) {
        var cell = tr.querySelector('.tc-progress-cell');
        if (cell && cell.textContent === '…') {
            cell.textContent = '⚠';
            cell.title = '测试用例进度获取失败: ' + msg;
        }
    });
}

// ===== JIRA 组件同步(组件 = Domain, lead = owner) =====
// JIRA 组件页: 按 env JIRA_BASE_URL 定位 components-page

// 加载 JIRA 项目下拉(供选择从哪个项目导组件)
async function loadJiraDomainProjects() {
    var sel = document.getElementById('jira-domain-source-select');
    if (!sel) return;
    try {
        var resp = await fetch('/api/data/domain-source/projects', {
            method: 'GET',
            credentials: 'same-origin',
            cache: 'no-store'
        });
        if (!resp.ok) throw new Error('HTTP ' + resp.status);
        var j = await resp.json();
        if (!j.success) throw new Error(j.error || '拉取失败');
        var saved = localStorage.getItem('domainSourceJiraProject') || '';
        var frag = document.createDocumentFragment();
        (j.projects || []).forEach(function(p) {
            var opt = document.createElement('option');
            opt.value = p.key;
            opt.textContent = p.key + ' - ' + p.name;
            if (p.key === saved) opt.selected = true;
            frag.appendChild(opt);
        });
        sel.innerHTML = '';
        sel.appendChild(frag);
        if (!saved || !(j.projects || []).some(function(p) { return p.key === saved; })) {
            sel.selectedIndex = 0;
        }
    } catch (e) {
        sel.innerHTML = '<option value="">项目加载失败</option>';
        console.error('loadJiraDomainProjects:', e.message);
    }
}

function getSelectedJiraProject() {
    var sel = document.getElementById('jira-domain-source-select');
    var proj = (sel && sel.value) || '';
    if (!proj) { alert('请先选择JIRA项目'); return ''; }
    localStorage.setItem('domainSourceJiraProject', proj);
    return proj;
}

async function syncDomainsFromJira() {
    if (!App.currentProject) { alert('请先选择项目'); return; }
    var jiraProj = getSelectedJiraProject();
    if (!jiraProj) return;
    var btn = document.getElementById('sync-domains-btn');
    var oldText = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = '同步中...'; }
    try {
        var resp = await fetch('/api/data/domain-source/sync?project=' + encodeURIComponent(App.currentProject) + '&jiraProject=' + encodeURIComponent(jiraProj), {
            method: 'POST',
            credentials: 'same-origin',
            cache: 'no-store'
        });
        if (!resp.ok) throw new Error('HTTP ' + resp.status);
        var j = await resp.json();
        if (!j.success) throw new Error(j.error || '同步失败');
        var s = j.summary;
        var msg = '从 JIRA [' + jiraProj + '] 同步完成: 新建 ' + (s.created || []).length + ' 个, 更新 ' + (s.updated || []).length + ' 个';
        if (s.errors && s.errors.length) msg += ', 错误 ' + s.errors.length + ': ' + s.errors.join('; ');
        alert(msg);
        await loadDataFromAPI();
        renderDomains(App.data.domains);
    } catch (e) {
        alert('同步失败: ' + e.message);
    } finally {
        if (btn) { btn.disabled = false; btn.textContent = oldText; }
    }
}

async function previewJiraDomains() {
    var jiraProj = getSelectedJiraProject();
    if (!jiraProj) return;
    try {
        var resp = await fetch('/api/data/domain-source?jiraProject=' + encodeURIComponent(jiraProj), {
            method: 'GET',
            credentials: 'same-origin',
            cache: 'no-store'
        });
        if (!resp.ok) throw new Error('HTTP ' + resp.status);
        var j = await resp.json();
        if (!j.success) throw new Error(j.error || '拉取失败');
        var list = (j.components || []).map(function(c) {
            var lead = (c.lead && (c.lead.displayName || c.lead.name)) || '(无负责人)';
            return c.name + ' → ' + lead;
        }).join('\n');
        alert('JIRA 项目 [' + jiraProj + '] 组件(' + (j.components || []).length + ' 个):\n\n' + list);
    } catch (e) {
        alert('拉取失败: ' + e.message);
    }
}
