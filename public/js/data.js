// Storage keys
var PROJECTS_STORAGE_KEY = 'buTracker_projects';
var PROJECT_DATA_PREFIX = 'buTracker_data_';

// ===== Domain 删除/新增 痕迹 (2026-12-10) =====
// domains 是整包提交, 服务端只认快照 → 必须显式告诉服务端"本页删了哪些域、新建了哪些域":
//   ① domainDeletedIds/Names → 服务端记删除墓碑, 之后任何 stale 页面都写不回来 (修 SLT 反复复活);
//   ② domainAddedIds → 本页主动新建, 服务端据此清掉同名墓碑(允许重建)。
var _deletedDomainIds = {};
var _deletedDomainNames = {};
var _addedDomainIds = {};
function markDomainDeleted(id, name) {
    if (id) { _deletedDomainIds[id] = true; }
    if (name) { _deletedDomainNames[String(name)] = true; }
    if (id) { delete _addedDomainIds[id]; }
}
function markDomainAdded(id) { if (id) { _addedDomainIds[id] = true; } }
function getDeletedDomainIds() { return _deletedDomainIds; }
function getDeletedDomainNames() { return _deletedDomainNames; }
function getAddedDomainIds() { return _addedDomainIds; }
function clearDomainMarks() { _deletedDomainIds = {}; _deletedDomainNames = {}; _addedDomainIds = {}; }

// ====== Hybrid data management ======
// Strategy:
// 1. Primary: load from API
// 2. Fallback: load from project-specific localStorage
// 3. Save: write localStorage immediately + API async

function saveToLocalStorage(data, projectId) {
    var key = PROJECT_DATA_PREFIX + (projectId || App.currentProject);
    try {
        localStorage.setItem(key, JSON.stringify(data));
        console.log('Data saved to localStorage [' + key + ']');
        localStorage.setItem('buTrackerData', JSON.stringify(data));
    } catch (e) {
        console.error('Failed to save to localStorage:', e);
    }
}

function saveProjectsToLocalStorage(projects) {
    try {
        localStorage.setItem(PROJECTS_STORAGE_KEY, JSON.stringify(projects));
        console.log('Projects saved to localStorage');
    } catch (e) {
        console.error('Failed to save projects to localStorage:', e);
    }
}

function loadProjectsFromLocalStorage() {
    try {
        var saved = localStorage.getItem(PROJECTS_STORAGE_KEY);
        if (saved) return JSON.parse(saved);
    } catch (e) {
        console.error('Failed to load projects from localStorage:', e);
    }
    return null;
}

function loadFromLocalStorage(projectId) {
    var key = PROJECT_DATA_PREFIX + (projectId || App.currentProject);
    try {
        var savedData = localStorage.getItem(key);
        if (!savedData) {
            savedData = localStorage.getItem('buTrackerData');
        }
        if (savedData) {
            var data = JSON.parse(savedData);
            console.log('Data loaded from localStorage [' + key + ']');
            return data;
        }
    } catch (e) {
        console.error('Failed to load from localStorage:', e);
    }
    return null;
}

// API call with error handling (httpOnly cookie auth + 401 auto-handling)
async function apiCall(url, options) {
    options = options || {};
    var headers = { 'Content-Type': 'application/json' };
    
    if (options.headers) {
        Object.assign(headers, options.headers);
        delete options.headers;
    }
    
    var defaultOptions = Object.assign({}, options, {
        headers: headers,
        credentials: 'same-origin'
    });
    
    try {
        var response = await fetch(url, defaultOptions);
        
        if (response.status === 401) {
            handleTokenExpired();
            var result = await response.json().catch(function() { return { success: false, message: '登录已过期' }; });
            throw new Error(result.message || '登录已过期，请重新登录');
        }
        
        if (response.status === 403) {
            var result403 = await response.json().catch(function() { return { success: false, message: '无权限访问' }; });
            throw new Error(result403.message || '无权限执行此操作');
        }

        // 409 = 乐观并发冲突 (数据已在别处更新): 抛出带 stale 标记 + 服务端最新数据的错误, 供保存流程合并重试
        if (response.status === 409) {
            var result409 = await response.json().catch(function() { return { success: false, message: '数据已更新' }; });
            var err409 = new Error((result409 && result409.message) || '数据已更新，请重新提交');
            err409.stale = true;
            err409.code = (result409 && result409.code) || '';
            err409.latestData = (result409 && result409.currentData) || null;
            throw err409;
        }
        
        if (!response.ok) {
            throw new Error('HTTP ' + response.status + ': ' + response.statusText);
        }
        return await response.json();
    } catch (error) {
        console.error('API call failed:', error);
        throw error;
    }
}

// Token expired handler
function handleTokenExpired() {
    // 守卫: 仅当用户当前处于登录会话(有 token)时才视为"会话失效"强制登出并弹登录;
    // 若本就未登录(无 token), 该 401 只是未登录时的普通请求(登录门已处理), 不弹登录弹窗,
    // 避免初始化阶段未登录加载数据时弹出登录窗并在登录后残留"又要登录一次"。
    if (!App || !App.authToken) { updateUIBasedOnRole(); return; }
    App.currentUser = null;
    App.userRole = null;
    App.authToken = null;
    localStorage.removeItem('currentUser');
    localStorage.removeItem('userRole');
    updateUIBasedOnRole();
    showSyncStatus('登录已过期，请重新登录', 'error');
    showLoginModal();
}

// Load data from API with localStorage fallback
async function loadDataFromAPI() {
    var projectKey = App.currentProject;
    
    try {
        showSyncStatus('正在从服务器加载最新数据...', 'info');
        var data = await apiCall('/api/data?project=' + App.currentProject);
        
        App.data.domains = data.domains || App.data.domains;
        App.data.bugs = data.bugs || App.data.bugs;
        App.data.dailyProgress = data.dailyProgress || App.data.dailyProgress;
        App.data.buExitCriteria = data.buExitCriteria || App.data.buExitCriteria;
        App.data.lastUpdated = data.lastUpdated || App.data.lastUpdated;
        // 乐观并发: 记录服务端版本, 保存时回传用于校验是否过期 (防止整包覆盖丢数据)
        App.data.version = typeof data.version === 'number' ? data.version : App.data.version;
        
        saveToLocalStorage(App.data, projectKey);
        
        if (data.lastUpdated) {
            document.getElementById('last-update').textContent = data.lastUpdated.split(' ')[0];
            document.getElementById('timestamp').textContent = data.lastUpdated;
        }
        
        renderDomains(App.data.domains);
        renderBugs(App.data.bugs);
        renderDailyProgress(App.data.dailyProgress);
        renderBUExitCriteria(App.data.buExitCriteria);
        updateUIBasedOnRole();
        if (typeof loadJiraDomainProjects === 'function') loadJiraDomainProjects();
        
        // 2026-09-30: 项目配置了 jiraProject → 每次页面加载自动从 JIRA 拉取最新 Bug 并同步进本地(主页面Bug表)
        // 2026-10-02: 不再要求 bugs 数组为空(原逻辑只要 bugs 非空就不自动拉, 导致新拉取的 bug 不出现);
        //   _autoJiraBugSync 防同一次页面加载内重复触发(flag 在页面刷新后重置, 即每次页面加载同步一次)
        // 2026-12-04: 只有已登录才自动同步（未登录时页面也能加载数据，但 JIRA 同步需要会话，
        //   否则会先报一次「未登录或登录已过期」并把 _autoJiraBugSync 置位，登录后反而不再同步）
        var _loggedInForBugSync = (typeof isLoggedIn === 'function') ? isLoggedIn() : !!App.currentUser;
        if (_loggedInForBugSync && !App._autoJiraBugSync) {
            var syncProj = (App.projectsList || []).find(function(p) { return p.id === App.currentProject; });
            if (syncProj && syncProj.jiraProject && typeof syncJiraBugsToProject === 'function') {
                App._autoJiraBugSync = true;
                syncJiraBugsToProject();
            }
        }

        // 2026-12-04: BU Bug tracking 每 30 分钟自动从 JIRA 更新一次（只同步未关闭的单），
        // 页面常开也能看到新报/新关的 bug。定时器只建一次，切项目时按 App.currentProject 现取。
        if (typeof startJiraBugAutoRefresh === 'function') startJiraBugAutoRefresh();
        
        showSyncStatus('✓ 数据已从服务器同步', 'success');
        return true;
    } catch (error) {
        console.error('Failed to load data from API:', error);
        
        var localData = loadFromLocalStorage(projectKey);
        if (localData) {
            App.data = localData;
            renderDomains(App.data.domains);
            renderBugs(App.data.bugs);
            renderDailyProgress(App.data.dailyProgress);
            renderBUExitCriteria(App.data.buExitCriteria);
            updateUIBasedOnRole();
            
            if (localData.lastUpdated) {
                document.getElementById('last-update').textContent = localData.lastUpdated.split(' ')[0];
                document.getElementById('timestamp').textContent = localData.lastUpdated;
            }
            
            showSyncStatus('⚠ 无法连接服务器，使用本地缓存数据', 'warning');
            return 'localStorage';
        }
        
        showSyncStatus('✗ 无法连接服务器，且无本地缓存', 'error');
        return false;
    }
}

// ===== 保存载荷 (2026-12-07) =====
// ① appBuild: 页面构建号, 服务端用来识别"部署前打开、还跑着旧 JS"的标签页 → 409 BUILD_STALE, 前端自动刷新;
// ② criteriaEpoch='v2': 准出标准改成"只提交本页真正改过/删过的行", 服务端按行合并 ——
//    任何 stale 页面都不可能再把别人刚打的 pass 顶回 not-ready (12-07 两次丢 pass 的根因)。
function buildSavePayload() {
    var payload = Object.assign({}, App.data, { projectId: App.currentProject });
    payload.appBuild = (App && App.appBuild) || '';
    payload.criteriaEpoch = 'v2';
    payload.criteriaDirtyIds = (typeof getDirtyCriteriaIds === 'function') ? Object.keys(getDirtyCriteriaIds()) : [];
    payload.criteriaDeletedIds = (typeof getDeletedCriteriaIds === 'function') ? Object.keys(getDeletedCriteriaIds()) : [];
    // domain 删除/新增痕迹 (2026-12-10): 服务端据此记墓碑 / 清墓碑
    payload.domainDeletedIds = Object.keys(getDeletedDomainIds());
    payload.domainDeletedNames = Object.keys(getDeletedDomainNames());
    payload.domainAddedIds = Object.keys(getAddedDomainIds());
    return payload;
}

function clearAllDirtyMarks() {
    if (typeof clearDirtyDomainIds === 'function') clearDirtyDomainIds();
    if (typeof clearCriteriaDirty === 'function') clearCriteriaDirty();
    if (typeof clearDomainMarks === 'function') clearDomainMarks();
}

// 应用服务端返回的准出标准 (服务端已按行合并, 是权威版本)
function applyServerCriteria(list) {
    if (!Array.isArray(list)) return;
    App.data.buExitCriteria = list;
    saveToLocalStorage(App.data);
    if (typeof renderBUExitCriteria === 'function') renderBUExitCriteria(App.data.buExitCriteria);
}

// 页面构建号: 加载时取一次; 服务端部署了新前端 → 下次保存被 409 BUILD_STALE 拦下并自动刷新
App.appBuild = '';
(function loadAppBuild() {
    try {
        fetch('/api/data/app-build', { credentials: 'same-origin' })
            .then(function (r) { return r.ok ? r.json() : null; })
            .then(function (j) { if (j && j.build) App.appBuild = j.build; })
            .catch(function () {});
    } catch (e) { console.error('load app build failed:', e); }
})();

function handleBuildStale() {
    showSyncStatus('页面版本已更新，正在自动刷新…', 'warning');
    setTimeout(function () { location.reload(); }, 1000);
}

// Save data to API (同一时间只跑一笔, 期间的新保存合并成一次补存, 避免自我抢版本号)
async function saveDataToAPI() {
    if (App._saveRunning) { App._saveQueued = true; return true; }
    App._saveRunning = true;
    try {
        var ok = await doSaveDataToAPI();
        var guard = 0;
        while (App._saveQueued && ok && guard++ < 5) {
            App._saveQueued = false;
            ok = await doSaveDataToAPI();
        }
        return ok;
    } finally {
        App._saveRunning = false;
        App._saveQueued = false;
    }
}

async function doSaveDataToAPI() {
    try {
        showSyncStatus('正在保存数据到服务器...', 'info');
        var response = await apiCall('/api/data?project=' + App.currentProject, {
            method: 'POST',
            body: JSON.stringify(buildSavePayload())
        });

        if (response.success) {
            if (typeof response.version === 'number') App.data.version = response.version;
            // 服务端按行合并后的权威准出标准 → 覆盖本地并重渲染(页面收敛到服务端口径)
            if (response.buExitCriteria) applyServerCriteria(response.buExitCriteria);
            // 服务端权威 domains (已剔除墓碑) → 页面收敛; 被拒绝回灌的域给出提示
            if (Array.isArray(response.domains)) applyServerDomains(response.domains);
            if (response.droppedDomains && response.droppedDomains.length) {
                showSyncStatus('已删除的 Domain 无法回灌，已忽略: ' + response.droppedDomains.join(', '), 'warning');
            }
            // 只有真正写入成功才清脏标记 —— 失败/冲突时保留, 下次保存仍能保住本页编辑
            clearAllDirtyMarks();
            showSyncStatus('数据已成功保存到服务器！', 'success');
            return true;
        } else {
            throw new Error(response.message || 'Save failed');
        }
    } catch (error) {
        // 409 乐观并发: 数据已在别处更新 → 合并重试, 防止整包覆盖丢数据 (lost update)
        if (error && error.stale) {
            if (error.code === 'BUILD_STALE' || error.code === 'CRITERIA_CLIENT_STALE') {
                handleBuildStale();
                return false;
            }
            return await retrySaveWithMerge(error.latestData);
        }
        console.error('Failed to save data to API:', error);
        showSyncStatus('⚠ 保存失败：记录尚未写入服务器(可能被限流/网络)，已暂留本页；请保存重试，刷新前先核对，避免丢记录', 'error');
        return false;
    }
}

// 乐观并发冲突恢复: 以服务端最新数据为基准, 合并本地"刚新增/已修改"的记录(按 id), 再重存
// 目的: 杜绝"整包覆盖丢数据" — 客户端旧页面保存时不再静默丢掉服务端已有的记录
// preferServer=true(仅 domains): 服务端(最新)为准 —— 域是集中维护的实体(owner/status 等);
//   409 合并(说明客户端是 stale 快照)时不让 stale 客户端覆盖服务端同 id 域, 否则一个旧页面的
//   整包保存会把刚设置的域 owner/状态顶回旧值(lost update)。stale 客户端新加的域仍保留(push)。
function mergeDataById(latest, local, preferServer) {
    var latestIds = (latest || []).map(function(x) { return x && x.id; });
    var out = (latest || []).slice();    // 以服务端为基准 (恢复被旧保存丢弃的记录)
    (local || []).forEach(function(l) {
        var idx = latestIds.indexOf(l && l.id);
        if (idx >= 0) {
            if (!preferServer) out[idx] = l;   // bugs/dailyProgress/criteria: 客户端同 id 覆盖(客户端新造/编辑)
            // preferServer(domains): 保留服务端版本, 不让 stale 客户端覆盖同 id 域
        } else {
            out.push(l);                 // 客户端新增的记录 → 保留
        }
    });
    return out;
}

// 域合并: 服务端集中维护的实体. 旧快照不推翻服务端 owner/状态, 但"本次会话刚编辑过的域"(脏标记)客户端优先,
// 避免合并重试把用户刚填写/修改的备注/负责人/状态顶回服务端旧值 (2026-10-04 修复"第一次保存不上")
function mergeDomainsPreservingEdits(latest, local) {
    var dirty = (typeof getDirtyDomainIds === 'function') ? getDirtyDomainIds() : null;
    var delIds = (typeof getDeletedDomainIds === 'function') ? getDeletedDomainIds() : {};
    var delNames = (typeof getDeletedDomainNames === 'function') ? getDeletedDomainNames() : {};
    var latestIds = (latest || []).map(function(x) { return x && x.id; });
    var out = (latest || []).filter(function(x) {
        // 服务端还有、但本页刚删掉的域 → 不要(否则合并重试把删除撤销)
        if (x && x.id && delIds[x.id]) return false;
        if (x && x.name && delNames[String(x.name)]) return false;
        return true;
    });
    (local || []).forEach(function(l) {
        if (!l || !l.id) return;
        if (delIds[l.id]) return;                                          // 本页删掉的 → 不回推
        if (l.name && delNames[String(l.name)]) return;                     // 同名已删 → 不回推
        var idx = latestIds.indexOf(l.id);
        if (idx >= 0) {
            if (dirty && dirty[l.id]) out[idx] = l;  // 本会话刚编辑过 → 客户端优先
        } else {
            out.push(l);  // 客户端新增的域 → 保留
        }
    });
    return out;
}

// 服务端回传的权威 domains (已剔除墓碑) → 页面收敛, 避免"删了又出现"要刷新才看到
function applyServerDomains(list) {
    if (!Array.isArray(list)) return;
    App.data.domains = list;
    saveToLocalStorage(App.data);
    if (typeof renderDomains === 'function') renderDomains(list);
}

// 准出标准合并: 按行脏标记 (2026-12-06 修 "打了 pass 一刷新就没了")
// 旧实现 buExitCriteria 走 mergeDataById(preferServer=false): 同 id 一律客户端优先, 于是任何旧页面
// 保存(哪怕只改了自己 domain 的一行)都会把别人后打的 pass 全部顶回该页面的旧状态。项目 A 16:59~17:17
// 的 7 条 pass 就是这样被 17:17 的一次 stale 保存抹掉的(服务端 v1098 全 pass → v1101 只剩旧 11 条)。
// 正确口径: 只有"本页真的编辑/删除过的行"用客户端版本, 未编辑行一律保留服务端最新值(别人的 pass 不丢),
// 服务端没有的行(本页新增)追加, 本页删除过的行从结果里剔除。
function mergeCriteriaPreservingEdits(latest, local) {
    var dirty = (typeof getDirtyCriteriaIds === 'function') ? getDirtyCriteriaIds() : null;
    var deleted = (typeof getDeletedCriteriaIds === 'function') ? getDeletedCriteriaIds() : null;
    var localById = {};
    (local || []).forEach(function(l) { if (l && l.id) localById[l.id] = l; });
    var out = [];
    (latest || []).forEach(function(s) {
        if (!s) return;
        if (s.id && deleted && deleted[s.id]) return;      // 本页删除过 → 不要回灌
        if (s.id && dirty && dirty[s.id] && localById[s.id]) {
            out.push(localById[s.id]);                     // 本页编辑过 → 客户端版本
        } else {
            out.push(s);                                   // 未编辑 → 服务端最新值
        }
        if (s.id) delete localById[s.id];
    });
    // 服务端没有的行(本页新增) → 保留
    (local || []).forEach(function(l) {
        if (!l || !l.id) return;
        if (localById[l.id] && !(deleted && deleted[l.id])) out.push(l);
    });
    return out;
}

async function retrySaveWithMerge(latestData) {
    try {
        var merged = latestData || {};
        // domains: 服务端为准, 但"本次会话刚编辑过的域"(脏标记)客户端优先 —— 防止合并重试丢弃刚编辑的备注/负责人/状态 (2026-10-04)
        merged.domains = mergeDomainsPreservingEdits((merged.domains || []), (App.data.domains || []));
        // buExitCriteria: 同上, 按行脏标记合并 —— 旧页面保存不再把别人刚打的 pass 顶回 not-ready (2026-12-06)
        merged.buExitCriteria = mergeCriteriaPreservingEdits((merged.buExitCriteria || []), (App.data.buExitCriteria || []));
        ['bugs', 'dailyProgress'].forEach(function(key) {
            // 其余记录: 客户端同 id 覆盖(客户端新造/编辑的记录以客户端为准)
            merged[key] = mergeDataById((merged[key] || []), (App.data[key] || []), false);
        });
        App.data = merged;
        // 重存 (携带合并后的最新 version); 服务端仍会按行合并准出标准, 并回传权威版本
        var response = await apiCall('/api/data?project=' + App.currentProject, {
            method: 'POST',
            body: JSON.stringify(buildSavePayload())
        });
        if (response.success) {
            if (typeof response.version === 'number') App.data.version = response.version;
            // 同步渲染 (合并可能恢复了一些被旧保存丢弃的记录)
            if (typeof renderDailyProgress === 'function') renderDailyProgress(App.data.dailyProgress);
            if (Array.isArray(response.domains)) applyServerDomains(response.domains);
            else if (typeof renderDomains === 'function') renderDomains(App.data.domains);
            if (typeof renderBugs === 'function') renderBugs(App.data.bugs);
            if (response.buExitCriteria) applyServerCriteria(response.buExitCriteria);
            else if (typeof renderBUExitCriteria === 'function') renderBUExitCriteria(App.data.buExitCriteria);
            if (response.droppedDomains && response.droppedDomains.length) {
                showSyncStatus('已删除的 Domain 无法回灌，已忽略: ' + response.droppedDomains.join(', '), 'warning');
            }
            clearAllDirtyMarks();
            showSyncStatus('✓ 检测到数据已在别处更新，已自动合并并重新保存', 'success');
            return true;
        }
        throw new Error('Save failed after merge');
    } catch (e) {
        if (e && e.stale && (e.code === 'BUILD_STALE' || e.code === 'CRITERIA_CLIENT_STALE')) {
            handleBuildStale();
            return false;
        }
        console.error('Merge-save failed:', e);
        showSyncStatus('⚠ 保存冲突：记录尚未写入服务器，已暂留本页；请刷新后核对并重试，避免丢记录', 'error');
        return false;
    }
}

// Load projects list from API with localStorage fallback
async function loadProjects() {
    try {
        var projects = await apiCall('/api/projects');
        App.projectsList = projects;
        saveProjectsToLocalStorage(projects);
        renderProjectSelect();
        return projects;
    } catch (error) {
        console.error('Failed to load projects from API:', error);
        
        var localProjects = loadProjectsFromLocalStorage();
        if (localProjects) {
            App.projectsList = localProjects;
            showSyncStatus('⚠ 服务器不可用，使用本地项目列表', 'warning');
        } else {
            App.projectsList = [
                { id: 'demo-daily', name: 'Demo Daily', description: 'daily demo project', createdAt: new Date().toISOString() }
            ];
        }
        renderProjectSelect();
        return App.projectsList;
    }
}
