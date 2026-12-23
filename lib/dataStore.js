/**
 * @module dataStore
 * @description Data file I/O with locking and backup support. Provides safe JSON read/write operations
 * with file locking to prevent concurrent write corruption and automatic backup before writes.
 */

var fs = require('fs');
var fsp = require('fs').promises;
var path = require('path');
var acquireLock = require('./fileLock').acquireLock;
var releaseLock = require('./fileLock').releaseLock;
var backupFile = require('./backup').backupFile;

var DATA_DIR = path.join(__dirname, '..', 'data');

/**
 * Ensures the data directory exists, creating it recursively if necessary.
 *
 * @returns {string} The path to the data directory.
 */
function ensureDataDir() {
    if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    return DATA_DIR;
}

/**
 * Safely writes JSON data to a file with file locking and backup.
 * Acquires a lock, optionally validates data, backs up the existing file, then writes.
 *
 * @param {string} filePath - The path to the file to write.
 * @param {*} data - The data to serialize and write as JSON.
 * @param {function|null} [validateFn] - An optional validation function to run against the data before writing.
 * @returns {Promise<boolean>} Resolves to true if the write succeeds.
 * @throws {Error} If validation fails or the write operation fails.
 */
async function safeWriteJSON(filePath, data, validateFn) {
    await acquireLock(filePath);
    try {
        if (validateFn) validateFn(data);
        backupFile(filePath);
        await fsp.writeFile(filePath, JSON.stringify(data, null, 2), 'utf8');
        console.log('写入成功：' + filePath);
        return true;
    } catch (error) {
        console.error('写入失败：' + filePath, error);
        throw error;
    } finally {
        releaseLock(filePath);
    }
}

/**
 * Runs `fn` while holding the write lock for `filePath`.
 * Use for read-modify-write sequences that must not interleave with another save:
 * 两个保存并发时, 后写者若基于"自己读盘那一刻"的旧快照写回, 会把前一次刚提交的行抹掉
 * (2026-12-07 准出标准串行化修复, 与 saveProjectData 的锁是同一把, 但本函数内不要再调 safeWriteJSON — 锁不可重入).
 *
 * @param {string} filePath - The file path to lock.
 * @param {function():Promise<*>} fn - Async callback executed under the lock.
 * @returns {Promise<*>} Whatever `fn` resolves to.
 */
async function withFileLock(filePath, fn) {
    await acquireLock(filePath);
    try {
        return await fn();
    } finally {
        releaseLock(filePath);
    }
}

/**
 * Writes JSON **assuming the caller already holds the lock** (no lock acquisition → no deadlock).
 *
 * @param {string} filePath - The path to the file to write.
 * @param {*} data - The data to serialize and write.
 * @param {function|null} [validateFn] - Optional validation run before writing.
 * @returns {Promise<boolean>} Resolves to true on success.
 */
async function writeJSONLocked(filePath, data, validateFn) {
    if (validateFn) validateFn(data);
    backupFile(filePath);
    await fsp.writeFile(filePath, JSON.stringify(data, null, 2), 'utf8');
    console.log('写入成功：' + filePath);
    return true;
}

/**
 * Synchronously reads and parses a JSON file.
 *
 * @param {string} filePath - The path to the JSON file to read.
 * @returns {object|null} The parsed JSON object, or null if the file does not exist.
 */
function readJSONSync(filePath) {
    if (fs.existsSync(filePath)) {
        return JSON.parse(fs.readFileSync(filePath, 'utf8'));
    }
    return null;
}

/**
 * Generates a safe file path for a project's data file within the data directory.
 * Sanitizes the project ID to prevent path traversal attacks.
 *
 * @param {string} projectId - The project identifier.
 * @returns {string|null} The resolved file path, or null if the project ID is unsafe.
 */
function getProjectDataFile(projectId) {
    var sanitizedId = projectId.replace(/[^a-zA-Z0-9\-_]/g, '');
    if (sanitizedId !== projectId) {
        console.warn('Potential path traversal attempt detected: ' + projectId);
        return null;
    }
    var filePath = path.join(DATA_DIR, sanitizedId + '.json');
    if (!filePath.startsWith(DATA_DIR)) {
        return null;
    }
    return filePath;
}

module.exports = { safeWriteJSON, writeJSONLocked, withFileLock, readJSONSync, getProjectDataFile, DATA_DIR, ensureDataDir };
