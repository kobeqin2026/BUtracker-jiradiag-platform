/**
 * @module backup
 * @description Backup utilities for creating versioned backups of data files and cleaning up old backups.
 */
const fs = require('fs');
const fsp = require('fs').promises;
const path = require('path');

// 2026-12-07: 备份目录失控修复。
// 原实现每次写盘都把上一个 .bak 改名成带时间戳的新文件, 而 cleanupOldBackups() 定义了却从没被调用,
// 结果 data/ 里堆到 257,485 个 sessions.json.*.bak (1.07 GB), 整个 data/ 目录 1.9 GB。
// 目录条目过多还会拖慢每一次 readdir/写盘。
// 现在: ①会话文件这类"可重建的高频文件"只保留单个 .bak, 不做版本快照;
//       ②其余文件每写 25 次在后台异步清一次, 只留最近 KEEP 个版本 + 不超过 MAX_AGE 天。
var KEEP = 300;
var MAX_AGE_MS = 30 * 24 * 3600 * 1000;
var PRUNE_EVERY = 25;

// 每次登录/过期清理都会重写 sessions.json, 内容可重建 → 不保留历史版本
var SINGLE_BACKUP_ONLY = /(^|\/)sessions\.json$/;

var pruneState = {};

/**
 * Creates a timestamped backup of the specified file.
 * If an existing .bak file is found, it is renamed to a versioned backup before creating a new one.
 *
 * @param {string} filePath - The path to the file to back up.
 * @returns {void}
 */
function backupFile(filePath) {
    if (!fs.existsSync(filePath)) return;

    const backupPath = filePath + '.bak';
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const versionedBackup = filePath + '.' + timestamp + '.bak';

    try {
        if (fs.existsSync(backupPath)) {
            if (SINGLE_BACKUP_ONLY.test(filePath)) {
                fs.unlinkSync(backupPath);          // 高频可重建文件: 直接覆盖, 不产生历史版本
            } else {
                fs.renameSync(backupPath, versionedBackup);
            }
        }
        fs.copyFileSync(filePath, backupPath);
        if (!SINGLE_BACKUP_ONLY.test(filePath)) schedulePrune(filePath);
    } catch (error) {
        console.error('备份失败：' + filePath, error);
    }
}

/**
 * Counts writes per file and, every PRUNE_EVERY writes, prunes in the background
 * (setImmediate + async fs) so a big directory never blocks the save path.
 *
 * @param {string} filePath - The original file path whose versioned backups get pruned.
 * @returns {void}
 */
function schedulePrune(filePath) {
    var st = pruneState[filePath] || (pruneState[filePath] = { n: 0, running: false });
    st.n++;
    if (st.running || st.n < PRUNE_EVERY) return;
    st.running = true;
    st.n = 0;
    setImmediate(function () {
        pruneVersions(filePath).catch(function (e) {
            console.error('[Backup] 清理失败 ' + filePath + ': ' + e.message);
        }).then(function () { st.running = false; });
    });
}

/**
 * Deletes versioned backups beyond KEEP newest and older than MAX_AGE_MS.
 * Timestamped names are ISO-based, so lexicographic order == time order.
 *
 * @param {string} filePath - The original file path.
 * @returns {Promise<void>}
 */
async function pruneVersions(filePath) {
    var dir = path.dirname(filePath);
    var base = path.basename(filePath);
    var pref = base + '.';
    var files;
    try { files = await fsp.readdir(dir); } catch (e) { return; }

    var mine = files.filter(function (f) {
        return f !== base + '.bak' && f.indexOf(pref) === 0 && f.slice(-4) === '.bak';
    });
    if (!mine.length) return;

    mine.sort();                                              // 旧 → 新
    // 数量超水位 → 先按数量裁到 KEEP; 数量没超也要检查超期(30 天前的照样删)
    var drop = mine.length > KEEP ? mine.slice(0, mine.length - KEEP) : [];
    var tail = mine.length > KEEP ? mine.slice(mine.length - KEEP) : mine;
    var cutoff = new Date(Date.now() - MAX_AGE_MS).toISOString().replace(/[:.]/g, '-');
    tail.forEach(function (f) {
        if (f.slice(pref.length, pref.length + 24) < cutoff) drop.push(f);
    });
    if (!drop.length) return;

    var removed = 0;
    for (var i = 0; i < drop.length; i++) {
        try { await fsp.unlink(path.join(dir, drop[i])); removed++; } catch (e) { /* 并发删掉就算了 */ }
    }
    if (removed) console.log('[Backup] 清理 ' + base + ' 旧备份 ' + removed + ' 个, 保留 ' + KEEP + ' 个');
}

/**
 * Removes old versioned backup files, keeping only the most recent ones.
 *
 * @param {string} filePath - The path to the original file (used to locate its backups).
 * @param {number} [keep=5] - The number of most recent backups to retain.
 * @returns {void}
 */
function cleanupOldBackups(filePath, keep) {
    keep = keep || 5;
    try {
        const dir = path.dirname(filePath);
        const base = path.basename(filePath);
        const files = fs.readdirSync(dir)
            .filter(f => f.startsWith(base + '.') && f.endsWith('.bak'))
            .sort()
            .reverse();
        files.slice(keep).forEach(function(f) {
            fs.unlinkSync(path.join(dir, f));
            console.log('清理旧备份：' + f);
        });
    } catch (e) {
        console.error('清理备份失败:', e);
    }
}

module.exports = { backupFile, cleanupOldBackups, pruneVersions };
