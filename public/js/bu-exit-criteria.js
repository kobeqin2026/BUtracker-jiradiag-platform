// BU Exit Criteria management

// ===== 准出标准行脏标记 (2026-12-06: 修 "打了 pass 一刷新就没了") =====
// 保存是整包 POST, 409 时会合并重试。旧实现 buExitCriteria 合并方向是"同 id 客户端优先",
// 于是一个 16:53 打开、17:17 才保存的旧页面, 会把别人 16:59~17:17 刚打的一批 pass 全部顶回 not-ready。
// 现在只让"本页真的编辑过/删除过的行"客户端优先, 其余行一律保留服务端最新值。
// 启动时拉 /api/config 注入运行时项目配置(JIRA 基址 / phase1 项目列表), 公开仓库不写死项目 id
(function () {
    try {
        fetch('/api/config', { method: 'GET', credentials: 'same-origin', cache: 'no-store' })
            .then(function (r) { return r.json(); })
            .then(function (j) {
                if (typeof App === 'undefined' || !j) return;
                if (j.jiraBaseUrl && !App.jiraBaseUrl) App.jiraBaseUrl = j.jiraBaseUrl;
                if (j.phase1Projects) App.phase1Projects = j.phase1Projects;
            })
            .catch(function () {});
    } catch (e) { /* ignore */ }
})();

var _dirtyCriteriaIds = {};
var _deletedCriteriaIds = {};
function markCriteriaDirty(id) { if (id) _dirtyCriteriaIds[id] = true; }
function markCriteriaDeleted(id) { if (id) { _deletedCriteriaIds[id] = true; delete _dirtyCriteriaIds[id]; } }
function getDirtyCriteriaIds() { return _dirtyCriteriaIds; }
function getDeletedCriteriaIds() { return _deletedCriteriaIds; }
function clearCriteriaDirty() { _dirtyCriteriaIds = {}; _deletedCriteriaIds = {}; }

function addNewBUExitCriteriaRow() {
    // 权限: domain owner 只能添加自己 domain 的准出标准; 普通用户只读
    var owned = ownedDomainNames();
    if (owned !== null && owned.length === 0) { alert('您只能添加自己Domain的准出标准'); return; }
    
    var currentIndex = App.data.buExitCriteria.length + 1;
    
    var defaultOwner = '';
    var defaultDomain = '';
    // domain owner: 默认自己的 domain; admin: 默认第一个
    var pool = (owned === null) ? App.data.domains : (App.data.domains || []).filter(function(d) { return owned.indexOf(d.name) !== -1; });
    if (pool.length > 0) {
        defaultDomain = pool[0].name;
        defaultOwner = pool[0].owner || '';
    }
    
    var newCriteria = {
        id: 'criteria-' + Date.now(),
        index: currentIndex,
        domain: defaultDomain,
        criteria: '',
        owner: defaultOwner,
        status: 'not-ready',
        updatedAt: Date.now()   // 服务端按行合并的依据(只在内存→服务端往返, 不参与显示)
    };
    
    App.data.buExitCriteria.push(newCriteria);
    markCriteriaDirty(newCriteria.id);
    renderBUExitCriteria(App.data.buExitCriteria);
    persistData();
}

function deleteBUExitCriteria(criteriaId) {
    // 权限: 仅 admin 或该 domain 的 owner
    var criteria = App.data.buExitCriteria.find(function(c) { return c.id === criteriaId; });
    if (criteria && !canEditDomain(criteria.domain)) { alert('您只能修改自己Domain的准出标准'); return; }
    if (confirm('确定要删除这个准出标准吗？')) {
        App.data.buExitCriteria = App.data.buExitCriteria.filter(function(criteria) { return criteria.id !== criteriaId; });
        markCriteriaDeleted(criteriaId);
        reindexBUExitCriteria();
        renderBUExitCriteria(App.data.buExitCriteria);
        persistData();
    }
}

function reindexBUExitCriteria() {
    App.data.buExitCriteria.forEach(function(criteria, index) {
        criteria.index = index + 1;
    });
}

function populateDomainOwnerDropdowns() {
    var domainSelect = document.getElementById('edit-bu-criteria-domain');
    var ownerSelect = document.getElementById('edit-bu-criteria-owner');
    
    domainSelect.innerHTML = '';
    ownerSelect.innerHTML = '';
    
    var defaultDomainOption = document.createElement('option');
    defaultDomainOption.value = '';
    defaultDomainOption.textContent = '请选择Domain';
    domainSelect.appendChild(defaultDomainOption);
    
    var defaultOwnerOption = document.createElement('option');
    defaultOwnerOption.value = '';
    defaultOwnerOption.textContent = '请选择Owner';
    ownerSelect.appendChild(defaultOwnerOption);
    
    // domain owner: 编辑弹窗只允许选自己的 domain (不能把标准改成其他 domain)
    var editableDomains = ownedDomainNames(); // null=admin全部
    var domainPool = (editableDomains === null) ? App.data.domains : (App.data.domains || []).filter(function(d) { return editableDomains.indexOf(d.name) !== -1; });
    domainPool.forEach(function(domain) {
        var option = document.createElement('option');
        option.value = domain.name;
        option.textContent = domain.name;
        domainSelect.appendChild(option);
    });
    
    var uniqueOwners = Array.from(new Set(App.data.domains.map(function(d) { return d.owner; })));
    uniqueOwners.forEach(function(owner) {
        if (owner) {
            var option = document.createElement('option');
            option.value = owner;
            option.textContent = owner;
            ownerSelect.appendChild(option);
        }
    });
}

// BU Exit Criteria 域名 → 域概览 (Domain Overview) 域名 的别名映射
// 目的: sign-off owner 与域概览负责人 (JIRA组件lead) 对应, 而不显示 Confluence 页面手填值
var CRITERIA_DOMAIN_MAP = {
    'firmware': 'FW',
    'pcie': 'PCIE',
    'ethernet': 'ETH',
    'diagnostic': 'Diag',
    'ucie': 'UCIE',
    'iodie': 'IOD', 'iodieethernet': 'IOD', 'iodcl': 'IOD', 'iodieucie': 'IOD',
    // 2026-09-28: DFT 是独立域, 不应归属 JTAG 域 —— 否则准出标准 DFT 行显示错 owner
    'dft': 'DFT'
};

function normDomainName(s) {
    return String(s || '').trim().toLowerCase().replace(/[\s\-/]/g, '');
}

// 解析 criteria 的显示 owner: 优先域概览对应域负责人 (JIRA/Confluence 组件lead), 未匹配回退 criteria 自带值
function resolveCriteriaOwner(criteria, domains) {
    var key = CRITERIA_DOMAIN_MAP[normDomainName(criteria.domain)] || normDomainName(criteria.domain);
    key = normDomainName(key); // alias 值 (如 'FW'/'Diag') 同样规范化后再比较
    var dom = (domains || []).find(function(d) { return normDomainName(d.name) === key; });
    if (dom && dom.owner) return dom.owner;
    return criteria.signoffOwner || criteria.owner || '-';
}

function renderBUExitCriteria(criteriaList) {
    var tbody = getTableBody('bu-exit-criteria-body');
    updateDomainActionThVisibility();
    
    if (criteriaList.length === 0) {
        tbody.appendChild(emptyTableRow(canSeeDomainActions() ? 6 : 5, '暂无准出标准记录'));
        return;
    }
    
    criteriaList.forEach(function(criteria, idx) {
        var statusDisplay = criteria.status === 'not-ready' ? 'Not ready' :
                           criteria.status === 'fail' ? 'Fail' :
                           criteria.status === 'waiver' ? 'Waived' : 'Pass';
        var statusClass = criteria.status === 'not-ready' ? '' :
                         criteria.status === 'fail' ? 'severity-highest' :
                         criteria.status === 'waiver' ? 'status-waived' : 'status-completed';
        
        var domainEntry = App.data.domains.find(function(d) { return d.name === criteria.domain; });
        // sign-off owner 与域概览负责人对应 (含域名别名映射), 未匹配回退 criteria.signoffOwner/owner
        var displayOwner = resolveCriteriaOwner(criteria, App.data.domains);
        
        var displayIndex = criteria.index !== undefined ? criteria.index : (idx + 1);
        
        var row = document.createElement('tr');
        row.setAttribute('data-criteria-id', criteria.id);
        
        // Index (safe)
        var indexCell = document.createElement('td');
        indexCell.textContent = String(displayIndex);
        row.appendChild(indexCell);
        
        // Domain (safe)
        var domainCell = document.createElement('td');
        domainCell.textContent = criteria.domain || '';
        row.appendChild(domainCell);
        
        // Criteria content (safe)
        var criteriaCell = document.createElement('td');
        criteriaCell.className = 'bu-criteria-content';
        criteriaCell.textContent = criteria.criteria || '';
        row.appendChild(criteriaCell);
        
        // Owner (safe)
        var ownerCell = document.createElement('td');
        ownerCell.textContent = displayOwner || '';
        row.appendChild(ownerCell);
        
        // Status (safe)
        var statusCell = document.createElement('td');
        statusCell.className = statusClass;
        statusCell.textContent = statusDisplay;
        row.appendChild(statusCell);
        
        // Actions (编辑/删除: admin 或该 domain 的 owner; 其他只读)
        // 2026-10-01: 普通用户(无任何可编辑域)整列不渲染 actionsCell
        if (canSeeDomainActions()) {
            var criteriaEditable = canEditDomain(criteria.domain);
            var actionsCell = document.createElement('td');
            var editBtn = document.createElement('button');
            editBtn.className = 'edit-btn' + (criteriaEditable ? ' visible' : '');
            editBtn.textContent = '编辑';
            editBtn.addEventListener('click', function() { editBUExitCriteria(criteria.id); });
            if (criteriaEditable) actionsCell.appendChild(editBtn);
            
            var deleteBtn = document.createElement('button');
            deleteBtn.className = 'delete-btn' + (criteriaEditable ? ' visible' : '');
            deleteBtn.textContent = '删除';
            deleteBtn.addEventListener('click', function() { deleteBUExitCriteria(criteria.id); });
            if (criteriaEditable) actionsCell.appendChild(deleteBtn);
            
            row.appendChild(actionsCell);
        }
        tbody.appendChild(row);
    });

    // Check if all criteria pass → show success banner
    updateBUSuccessBanner(criteriaList);

    // 域概览"满足准出标准"进度条联动: 准出标准状态/增删/批量导入变化后同步重渲染域表
    if (typeof renderDomains === 'function') renderDomains(App.data.domains);
}

function updateBUSuccessBanner(criteriaList) {
    console.log('[BU-SUCCESS] called with', criteriaList.length, 'criteria');
    var banner = document.getElementById('bu-success-banner');
    if (!banner) { console.log('[BU-SUCCESS] banner element NOT found'); return; }

    if (criteriaList.length > 0 && criteriaList.every(function(c) { return c.status === 'pass' || c.status === 'waiver'; })) {
        // Get project name from projectsList
        var projectName = App.currentProject;
        console.log('[BU-SUCCESS] all pass, project:', projectName, 'projectsList:', App.projectsList.length);
        if (App.projectsList && App.projectsList.length > 0) {
            var proj = App.projectsList.find(function(p) { return p.id === App.currentProject; });
            if (proj) projectName = proj.name;
        }
        // 阶段名按项目区分: phase1 项目列表由 /api/config 下发(env PHASE1_PROJECTS), 其余历史项目沿用 stage1
        var PHASE_LABEL = {};
        ((App.phase1Projects || []).forEach(function (pid) { PHASE_LABEL[String(pid).toLowerCase()] = 'phase1'; }));
        var phase = PHASE_LABEL[String(App.currentProject || '').toLowerCase()] || 'stage1';
        banner.textContent = '🎉 ' + projectName + ' 项目' + phase + '顺利 Bringup 成功！';
        banner.style.display = 'block';
        console.log('[BU-SUCCESS] banner SHOWN:', banner.textContent);
    } else {
        banner.style.display = 'none';
        console.log('[BU-SUCCESS] banner HIDDEN (not all pass)');
    }
}

function editBUExitCriteria(criteriaId) {
    var criteria = App.data.buExitCriteria.find(function(c) { return c.id === criteriaId; });
    if (!criteria) return;
    // 权限: 仅 admin 或该 domain 的 owner
    if (!canEditDomain(criteria.domain)) { alert('您只能修改自己Domain的准出标准'); return; }

    App.currentEditBUExitCriteriaId = criteriaId;
    populateDomainOwnerDropdowns();
    
    document.getElementById('edit-bu-criteria-domain').value = criteria.domain;
    document.getElementById('edit-bu-criteria-content').value = criteria.criteria;
    document.getElementById('edit-bu-criteria-status').value = criteria.status;
    
    updateOwnerDropdown();
    openModal('edit-bu-exit-criteria-modal');
}

function updateOwnerDropdown() {
    var domainSelect = document.getElementById('edit-bu-criteria-domain');
    var ownerSelect = document.getElementById('edit-bu-criteria-owner');
    var selectedDomain = domainSelect.value;
    
    ownerSelect.innerHTML = '';
    
    var domainEntry = App.data.domains.find(function(d) { return d.name === selectedDomain; });
    if (domainEntry) {
        var option = document.createElement('option');
        option.value = domainEntry.owner;
        option.textContent = domainEntry.owner;
        ownerSelect.appendChild(option);
        ownerSelect.value = domainEntry.owner;
    } else {
        var option = document.createElement('option');
        option.value = '';
        option.textContent = '';
        ownerSelect.appendChild(option);
    }
}

document.addEventListener('DOMContentLoaded', function() {
    var domainSelect = document.getElementById('edit-bu-criteria-domain');
    if (domainSelect) {
        domainSelect.addEventListener('change', updateOwnerDropdown);
    }
});

function closeEditBUExitCriteriaModal() {
    closeModal('edit-bu-exit-criteria-modal');
    App.currentEditBUExitCriteriaId = null;
}

function saveEditedBUExitCriteria() {
    if (!App.currentEditBUExitCriteriaId) return;

    var criteria = App.data.buExitCriteria.find(function(c) { return c.id === App.currentEditBUExitCriteriaId; });
    if (!criteria) return;
    // 权限: 仅 admin 或该 domain 的 owner
    if (!canEditDomain(criteria.domain)) { alert('您只能修改自己Domain的准出标准'); return; }
    
    criteria.domain = document.getElementById('edit-bu-criteria-domain').value;
    criteria.criteria = document.getElementById('edit-bu-criteria-content').value.trim();
    criteria.owner = document.getElementById('edit-bu-criteria-owner').value;
    criteria.status = document.getElementById('edit-bu-criteria-status').value;
    criteria.updatedAt = Date.now();   // 本行确实被编辑 → 服务端按行合并时以本页版本为准

    // 本行是本页真正编辑过的 → 409 合并时客户端优先 (其余行保留服务端最新值)
    markCriteriaDirty(criteria.id);
    saveAndRefresh('edit-bu-exit-criteria-modal', renderBUExitCriteria, 'buExitCriteria', function() { App.currentEditBUExitCriteriaId = null; });
}

function deleteBUExitCriteriaFromModal() {
    if (confirm('确定要删除这个准出标准吗？')) {
        deleteBUExitCriteria(App.currentEditBUExitCriteriaId);
        closeEditBUExitCriteriaModal();
    }
}

function showBulkUploadBUModal() {
    document.getElementById('bulk-upload-text').value = '';
    document.getElementById('bulk-separator').value = 'tab';
    document.getElementById('bulk-clear-existing').checked = false;
    openModal('bulk-upload-bu-modal');
}

function closeBulkUploadBUModal() {
    closeModal('bulk-upload-bu-modal');
}

function processBulkUploadBU() {
    var text = document.getElementById('bulk-upload-text').value.trim();
    var separatorType = document.getElementById('bulk-separator').value;
    var clearExisting = document.getElementById('bulk-clear-existing').checked;
    
    if (!text) {
        alert('请输入要导入的数据');
        return;
    }
    
    var separator = separatorType === 'tab' ? '\t' : ',';
    var lines = text.split('\n').filter(function(line) { return line.trim(); });
    
    if (lines.length === 0) {
        alert('没有检测到有效数据');
        return;
    }
    
    if (clearExisting) {
        // 清空现有行 → 逐条记删除, 否则服务端按行合并会把这些行原样保留(回灌)
        (App.data.buExitCriteria || []).forEach(function(c) { if (c && c.id) markCriteriaDeleted(c.id); });
        App.data.buExitCriteria = [];
    }
    
    var successCount = 0;
    var errorLines = [];
    
    lines.forEach(function(line, index) {
        var parts = line.split(separator).map(function(p) { return p.trim(); });
        
        if (parts.length < 2) {
            errorLines.push(index + 1);
            return;
        }
        
        var domainName = parts[0] || '';
        var criteriaText = parts[1] || '';
        
        if (!domainName || !criteriaText) {
            errorLines.push(index + 1);
            return;
        }
        
        var owner = '';
        var matchedDomain = App.data.domains.find(function(d) {
            return d.name === domainName || d.name.indexOf(domainName) !== -1 || domainName.indexOf(d.name) !== -1;
        });
        if (matchedDomain) {
            owner = matchedDomain.owner || '';
        }
        
        var newIndex = App.data.buExitCriteria.length + 1;
        
        var newCriteria = {
            id: 'criteria-' + Date.now() + '-' + index,
            index: newIndex,
            domain: domainName,
            criteria: criteriaText,
            owner: owner,
            status: 'not-ready',
            updatedAt: Date.now()
        };
        
        App.data.buExitCriteria.push(newCriteria);
        successCount++;
    });
    
    renderBUExitCriteria(App.data.buExitCriteria);
    persistData();
    closeBulkUploadBUModal();
    
    var message = '成功导入 ' + successCount + ' 条记录';
    if (errorLines.length > 0) {
        message += '\n第 ' + errorLines.join(', ') + ' 行格式错误已跳过';
    }
    alert(message);
}
