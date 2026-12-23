// ==================== URL Routing & Init ====================

// Reserved paths that are NOT project IDs
var RESERVED_PATHS = ['api', 'js', 'css', 'images', 'fonts', 'favicon.ico'];

// Parse projectId from URL path
// Supports: /<project-id>/, /project/<id> (legacy)
// Falls back to '' for root URL
function getProjectIdFromURL() {
    var pathname = window.location.pathname;

    // Match direct project path: /<project-id>/
    var directMatch = pathname.match(/^\/([^\/\?]+)\/?$/);
    if (directMatch && RESERVED_PATHS.indexOf(directMatch[1]) === -1) {
        return decodeURIComponent(directMatch[1]);
    }

    // Legacy: Match /project/xxx or /project/xxx/
    var legacyMatch = pathname.match(/^\/project\/([^\/]+)\/?$/);
    if (legacyMatch) {
        return decodeURIComponent(legacyMatch[1]);
    }

    return '';
}

// Update browser URL to direct project path without page reload
function updateProjectURL(projectId) {
    var newPath = projectId ? '/' + encodeURIComponent(projectId) + '/' : '/';
    if (window.location.pathname !== newPath) {
        history.pushState({ projectId: projectId }, '', newPath);
    }
}

// Show/hide project switcher based on URL mode
function setProjectSwitcherVisibility(show) {
    var switcher = document.querySelector('.project-switcher');
    if (switcher) {
        switcher.style.display = show ? '' : 'none';
    }
    var backLink = document.getElementById('back-to-list-link');
    if (backLink) {
        backLink.style.display = show ? 'none' : 'inline-block';
    }
}

// Handle browser back/forward navigation
window.addEventListener('popstate', function(event) {
    var projectId = getProjectIdFromURL();
    if (projectId && projectId !== App.currentProject) {
        switchProjectById(projectId);
    }
});

async function initProjects() {
    var urlProjectId = getProjectIdFromURL();
    var isDirectProjectURL = !!urlProjectId;

    // Priority 1: URL path
    if (urlProjectId) {
        App.currentProject = urlProjectId;
    }
    // Priority 2: localStorage
    else {
        var savedProject = localStorage.getItem('currentProject');
        if (savedProject) {
            App.currentProject = savedProject;
        }
    }

    await loadProjects();

    // If the URL project is not in the list, fall back to first project
    var foundProject = App.projectsList.find(function(p) { return p.id === App.currentProject; });
    if (!foundProject && App.projectsList.length > 0) {
        App.currentProject = App.projectsList[0].id;
    }

    var select = document.getElementById('project-select');
    if (select) {
        select.value = App.currentProject;
    }

    // Sync URL to current project
    updateProjectURL(App.currentProject);

    // On direct project URL: hide switcher, update title
    // On root URL: show switcher for browsing all projects
    if (isDirectProjectURL) {
        setProjectSwitcherVisibility(false);
        var proj = App.projectsList.find(function(p) { return p.id === App.currentProject; });
        var projName = proj ? proj.name : App.currentProject;
        document.title = projName + ' - GPU Bring Up Tracker';
        var h1 = document.querySelector('h1');
        if (h1) h1.textContent = projName;
    } else {
        setProjectSwitcherVisibility(true);
    }

    updateProjectTimeline();
}

// Switch to a project by ID (called from popstate or manually)
async function switchProjectById(projectId) {
    if (!projectId || projectId === App.currentProject) return;

    await saveDataToAPI();

    App.currentProject = projectId;
    localStorage.setItem('currentProject', projectId);
    updateProjectURL(projectId);

    await loadDataFromAPI();

    var select = document.getElementById('project-select');
    if (select) select.value = projectId;

    renderProjectSelect();
    updateProjectTimeline();

    var proj = App.projectsList.find(function(p) { return p.id === projectId; });
    var projName = proj ? proj.name : projectId;
    showSyncStatus('已切换到项目: ' + projName, 'success');

    // Update title and switcher visibility
    setProjectSwitcherVisibility(false);
    document.title = projName + ' - GPU Bring Up Tracker';
    var h1 = document.querySelector('h1');
    if (h1) h1.textContent = projName;
}

function populateDomainDropdowns() {
    var dailyDomainSelect = document.getElementById('daily-domain-select');
    var filterDailyDomainSelect = document.getElementById('filter-daily-domain');
    var editDailyDomainSelect = document.getElementById('edit-daily-domain');
    
    dailyDomainSelect.innerHTML = '<option value="">选择Domain</option>';
    filterDailyDomainSelect.innerHTML = '<option value="">所有Domain</option>';
    if (editDailyDomainSelect) {
        editDailyDomainSelect.innerHTML = '<option value="">选择Domain</option>';
    }
    
    // domain_owner 添加进度时: 只列出自己的 domain 并自动选中第一个 (自动识别domain)
    var owned = ownedDomainNames(); // null=admin全部, []=普通用户, [names]=自己的domain
    var forAdd = (owned === null) ? App.data.domains.map(function(d) { return d.name; }) : (owned || []);
    var firstTopAdd = null;
    
    App.data.domains.forEach(function(domain) {
        var option3 = document.createElement('option');
        option3.value = domain.name;
        option3.textContent = domain.name;
        if (forAdd.some(function(n) { return n === domain.name; })) {
            dailyDomainSelect.appendChild(option3);
            if (!firstTopAdd) firstTopAdd = domain.name;
        }
        
        var option4 = document.createElement('option');
        option4.value = domain.name;
        option4.textContent = domain.name;
        filterDailyDomainSelect.appendChild(option4);
        
        if (editDailyDomainSelect) {
            var option5 = document.createElement('option');
            option5.value = domain.name;
            option5.textContent = domain.name;
            editDailyDomainSelect.appendChild(option5);
        }
    });
    
    // domain_owner: 自动识别并预选自己的 domain (admin 保持空选)
    if (owned !== null && owned.length === 1 && firstTopAdd) {
        dailyDomainSelect.value = firstTopAdd;
    } else if (owned !== null && owned.length > 1) {
        dailyDomainSelect.value = firstTopAdd;
    }
}

async function saveData() {
    saveToLocalStorage(App.data);
    
    var apiSuccess = await saveDataToAPI();
    
    App.data.lastUpdated = new Date().toLocaleString('zh-CN');
    document.getElementById('last-update').textContent = App.data.lastUpdated.split(' ')[0];
    document.getElementById('timestamp').textContent = App.data.lastUpdated;
    
    var messageEl = document.getElementById('save-message');
    messageEl.textContent = apiSuccess ? '数据已保存到服务器！' : '数据已保存到本地缓存！';
    setTimeout(function() {
        messageEl.textContent = '';
    }, 3000);
}
function deleteBug(bugId) {
    if (confirm('确定要删除这个Bug吗？')) {
        App.data.bugs = App.data.bugs.filter(function(bug) { return bug.id !== bugId; });
        renderBugs(App.data.bugs);
        persistData();
    }
}

// Initialize on page load
document.addEventListener('DOMContentLoaded', async function() {
    await loadSavedUser();
    await initProjects();
    await loadDataFromAPI();
    
    // Safety: ensure BU success banner is checked after all data loaded
    if (typeof updateBUSuccessBanner === 'function') {
        updateBUSuccessBanner(App.data.buExitCriteria || []);
    }
    
    document.querySelectorAll('.bug-table th[data-sort]').forEach(function(th) {
        th.addEventListener('click', function() {
            var field = th.getAttribute('data-sort');
            handleBugSort(field);
        });
    });
    
    document.getElementById('filter-bug-id').addEventListener('input', applyBugFilters);
    document.getElementById('filter-bug-domain').addEventListener('input', applyBugFilters);
    document.getElementById('filter-bug-description').addEventListener('input', applyBugFilters);
    document.getElementById('filter-bug-severity').addEventListener('change', applyBugFilters);
    document.getElementById('filter-bug-status').addEventListener('change', applyBugFilters);
    document.getElementById('filter-bug-owner').addEventListener('input', applyBugFilters);
    
    document.getElementById('filter-daily-date').addEventListener('change', applyDailyProgressFilters);
    document.getElementById('filter-daily-domain').addEventListener('change', applyDailyProgressFilters);
    
    document.getElementById('daily-content-input').addEventListener('keypress', function(e) {
        if (e.key === 'Enter') addDailyProgress();
    });
    
    document.getElementById('new-domain-name').addEventListener('keypress', function(e) {
        if (e.key === 'Enter') addNewDomain();
    });

    // 2026-12-04: 「添加新Bug」区只保留「从JIRA导入」，手工新增的输入行已删除 ——
    // 这里不能再绑 #new-bug-id 的 keypress，否则 getElementById 返回 null、addEventListener 抛错，整个初始化挂掉。

    var today = new Date().toISOString().split('T')[0];
    document.getElementById('daily-date-input').value = today;
    
    window.onclick = function(event) {
        var modals = [
            'edit-domain-modal', 'edit-bug-modal', 'edit-daily-progress-modal',
            'edit-bu-exit-criteria-modal', 'domain-import-modal', 'bu-import-modal'
        ];
        modals.forEach(function(id) {
            if (event.target === document.getElementById(id)) {
                var closeFn;
                if (id === 'domain-import-modal') closeFn = 'closeDomainImportModal';
                else if (id === 'bu-import-modal') closeFn = 'closeBUImportModal';
                else closeFn = 'close' + id.replace('edit-', 'Edit').replace('-modal', 'Modal');
                if (typeof window[closeFn] === 'function') window[closeFn]();
            }
        });
    };
});

// Keyboard shortcut for saving
document.addEventListener('keydown', function(e) {
    if (e.ctrlKey && e.key === 's') {
        e.preventDefault();
        saveData();
    }
});
