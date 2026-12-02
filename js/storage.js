// filename: js/storage.js
// ============================================================
// 基础层 · IndexedDB + 串行保存队列 + UI 状态完整持久化
// 依赖：./core.js
// ============================================================

import {
    State,
    DB_NAME,
    DB_VERSION,
    STORE_SETTINGS,
    STORE_PRESETS,
    STORE_FILES,
    DB_OPEN_TIMEOUT,
    DEFAULT_THEME,
    DEFAULT_COLUMN_WIDTHS
} from './core.js';

let db = null;
let isDbDisabled = false;

let saveStateInFlight = false;
let saveStatePending = false;

export function isDatabaseDisabled() {
    return isDbDisabled;
}

export async function openDB() {
    if (isDbDisabled) {
        return Promise.reject(new Error('数据库已被禁用，处于纯内存模式'));
    }
    if (db) {
        return db;
    }
    return new Promise((resolve, reject) => {
        let settled = false;
        const timeoutId = setTimeout(() => {
            if (!settled) {
                settled = true;
                isDbDisabled = true;
                console.warn('IndexedDB 打开超时，已切换为纯内存模式');
                reject(new Error('IndexedDB 打开超时，已切换为纯内存模式'));
            }
        }, DB_OPEN_TIMEOUT);

        try {
            const request = indexedDB.open(DB_NAME, DB_VERSION);
            request.onupgradeneeded = (event) => {
                const database = event.target.result;
                try {
                    if (!database.objectStoreNames.contains(STORE_SETTINGS)) {
                        database.createObjectStore(STORE_SETTINGS, { keyPath: 'key' });
                    }
                    if (!database.objectStoreNames.contains(STORE_PRESETS)) {
                        database.createObjectStore(STORE_PRESETS, { keyPath: 'key' });
                    }
                    if (!database.objectStoreNames.contains(STORE_FILES)) {
                        const fileStore = database.createObjectStore(STORE_FILES, { keyPath: 'id', autoIncrement: true });
                        fileStore.createIndex('relativePath', 'relativePath', { unique: false });
                    }
                } catch (err) {
                    console.warn('IndexedDB 存储区创建异常:', err);
                }
            };
            request.onsuccess = (event) => {
                if (settled) {
                    try { event.target.result.close(); } catch (e) { /* noop */ }
                    return;
                }
                settled = true;
                clearTimeout(timeoutId);
                db = event.target.result;
                db.onversionchange = () => {
                    db.close();
                    db = null;
                };
                resolve(db);
            };
            request.onerror = (event) => {
                if (settled) return;
                settled = true;
                clearTimeout(timeoutId);
                console.warn('IndexedDB 打开失败:', event.target.error);
                isDbDisabled = true;
                reject(event.target.error || new Error('IndexedDB 打开失败'));
            };
            request.onblocked = () => {
                if (settled) return;
                settled = true;
                clearTimeout(timeoutId);
                console.warn('数据库连接被阻塞，可能存在旧标签页占用。');
                isDbDisabled = true;
                reject(new Error('数据库连接被阻塞，已切换为纯内存模式'));
            };
        } catch (e) {
            if (!settled) {
                settled = true;
                clearTimeout(timeoutId);
                isDbDisabled = true;
                reject(e);
            }
        }
    });
}

export async function dbPut(storeName, data) {
    if (isDbDisabled) throw new Error('数据库已禁用');
    if (!db) await openDB();
    return new Promise((resolve, reject) => {
        try {
            const tx = db.transaction(storeName, 'readwrite');
            const store = tx.objectStore(storeName);
            const request = store.put(data);
            request.onsuccess = () => resolve();
            request.onerror = (e) => reject(e.target.error);
        } catch (e) {
            reject(e);
        }
    });
}

export async function dbGet(storeName, key) {
    if (isDbDisabled) throw new Error('数据库已禁用');
    if (!db) await openDB();
    return new Promise((resolve, reject) => {
        try {
            const tx = db.transaction(storeName, 'readonly');
            const store = tx.objectStore(storeName);
            const request = store.get(key);
            request.onsuccess = () => resolve(request.result);
            request.onerror = (e) => reject(e.target.error);
        } catch (e) {
            reject(e);
        }
    });
}

export async function dbClearStore(storeName) {
    if (isDbDisabled) throw new Error('数据库已禁用');
    if (!db) await openDB();
    return new Promise((resolve, reject) => {
        try {
            const tx = db.transaction(storeName, 'readwrite');
            const store = tx.objectStore(storeName);
            const request = store.clear();
            request.onsuccess = () => resolve();
            request.onerror = (e) => reject(e.target.error);
        } catch (e) {
            reject(e);
        }
    });
}

// ------------------------------------------------------------
// 从当前 DOM 抓取滚动位置（供保存使用）
// ------------------------------------------------------------
export function captureScrollPositions() {
    const mainContent = document.querySelector('.main-content');
    const tableWrapper = document.querySelector('.table-wrapper');
    return {
        mainContentScrollTop: mainContent ? (mainContent.scrollTop || 0) : 0,
        tableWrapperScrollTop: tableWrapper ? (tableWrapper.scrollTop || 0) : 0
    };
}

// ------------------------------------------------------------
// 将保存的滚动位置恢复到 DOM（供 app.js 初始化后调用）
// ------------------------------------------------------------
export function restoreScrollPositions(uiState) {
    if (!uiState) return;
    const apply = () => {
        const mainContent = document.querySelector('.main-content');
        const tableWrapper = document.querySelector('.table-wrapper');
        if (mainContent && typeof uiState.mainContentScrollTop === 'number') {
            mainContent.scrollTop = uiState.mainContentScrollTop;
        }
        if (tableWrapper && typeof uiState.tableWrapperScrollTop === 'number') {
            tableWrapper.scrollTop = uiState.tableWrapperScrollTop;
        }
    };
    if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => requestAnimationFrame(apply));
    } else {
        setTimeout(apply, 50);
    }
}

// ------------------------------------------------------------
// 串行保存队列（单飞 + pending，防并发交错覆盖）
// ------------------------------------------------------------
async function performSaveState() {
    const scrollState = captureScrollPositions();
    State.mainContentScrollTop = scrollState.mainContentScrollTop;
    State.tableWrapperScrollTop = scrollState.tableWrapperScrollTop;

    try {
        await dbPut(STORE_SETTINGS, {
            key: 'ui_state',
            mode: State.currentMode,
            prefixVal: State.prefixVal,
            suffixVal: State.suffixVal,
            replaceOld: State.replaceOld,
            replaceNew: State.replaceNew,
            regexPattern: State.regexPattern,
            regexRepl: State.regexRepl,
            jsScriptContent: State.jsScriptContent,
            overwrite: State.overwrite,
            preserveStructure: State.preserveStructure,
            columnWidths: State.columnWidths,
            theme: State.theme,
            mainContentScrollTop: State.mainContentScrollTop,
            tableWrapperScrollTop: State.tableWrapperScrollTop
        });
    } catch (e) {
        console.warn('UI状态保存失败（不影响运行）', e);
    }

    try {
        await dbPut(STORE_PRESETS, { key: 'js', value: State.jsPresets });
    } catch (e) {
        console.warn('JS预设保存失败（不影响运行）', e);
    }

    try {
        await dbPut(STORE_PRESETS, { key: 'regex', value: State.regexPresets });
    } catch (e) {
        console.warn('正则预设保存失败（不影响运行）', e);
    }

    try {
        await dbPut(STORE_PRESETS, { key: 'deleted_defaults', value: State.deletedDefaultPresets });
    } catch (e) {
        console.warn('已删除默认预设记录保存失败（不影响运行）', e);
    }
}

export async function saveFullStateToDB() {
    if (isDbDisabled) return;
    if (saveStateInFlight) {
        saveStatePending = true;
        return;
    }
    saveStateInFlight = true;
    try {
        await performSaveState();
    } catch (e) {
        console.warn('保存状态失败', e);
    } finally {
        saveStateInFlight = false;
        if (saveStatePending) {
            saveStatePending = false;
            saveFullStateToDB();
        }
    }
}

// ------------------------------------------------------------
// 加载状态（mergePresets 由调用方注入，避免依赖 preset-service）
// ------------------------------------------------------------
export async function loadStateFromDB(mergePresets) {
    if (isDbDisabled) return;
    try {
        const ui = await dbGet(STORE_SETTINGS, 'ui_state');
        if (ui) {
            State.currentMode = ui.mode || 'prefix';
            State.prefixVal = ui.prefixVal || '';
            State.suffixVal = ui.suffixVal || '';
            State.replaceOld = ui.replaceOld || '';
            State.replaceNew = ui.replaceNew || '';
            State.regexPattern = ui.regexPattern || '';
            State.regexRepl = ui.regexRepl || '';
            State.jsScriptContent = ui.jsScriptContent || State.jsScriptContent;
            State.overwrite = !!ui.overwrite;
            State.preserveStructure = !!ui.preserveStructure;
            State.columnWidths = (Array.isArray(ui.columnWidths) && ui.columnWidths.length === 5) ? ui.columnWidths : DEFAULT_COLUMN_WIDTHS.slice();
            State.theme = ui.theme || DEFAULT_THEME;
            State.mainContentScrollTop = typeof ui.mainContentScrollTop === 'number' ? ui.mainContentScrollTop : 0;
            State.tableWrapperScrollTop = typeof ui.tableWrapperScrollTop === 'number' ? ui.tableWrapperScrollTop : 0;
        }

        const deletedData = await dbGet(STORE_PRESETS, 'deleted_defaults');
        if (deletedData && deletedData.value && typeof deletedData.value === 'object') {
            State.deletedDefaultPresets = {
                js: Array.isArray(deletedData.value.js) ? deletedData.value.js : [],
                regex: Array.isArray(deletedData.value.regex) ? deletedData.value.regex : []
            };
        }

        const jsData = await dbGet(STORE_PRESETS, 'js');
        const regexData = await dbGet(STORE_PRESETS, 'regex');

        if (typeof mergePresets === 'function') {
            State.jsPresets = mergePresets(jsData ? jsData.value : null, 'js');
            State.regexPresets = mergePresets(regexData ? regexData.value : null, 'regex');
        }
    } catch (e) {
        console.warn('状态加载失败，使用默认值', e);
    }
}

// ------------------------------------------------------------
// 持久存储
// ------------------------------------------------------------
export async function requestPersistentStorage() {
    if (navigator.storage && navigator.storage.persist) {
        const isPersisted = await navigator.storage.persisted();
        if (!isPersisted) {
            const granted = await navigator.storage.persist();
            updateStorageStatus(granted);
        } else {
            updateStorageStatus(true);
        }
    } else {
        const el = document.getElementById('storageStatus');
        if (el) el.textContent = '⚠️ 浏览器不支持持久存储';
    }
}

export function updateStorageStatus(isPersisted) {
    const el = document.getElementById('storageStatus');
    if (!el) return;
    if (isPersisted) {
        el.textContent = '💾 持久存储已激活';
        el.style.color = '#1e7a5a';
    } else {
        el.textContent = '⚠️ 持久存储未授权 (数据可能被清理)';
        el.style.color = '#b23b3b';
    }
}

// ------------------------------------------------------------
// 重置所有数据
// ------------------------------------------------------------
export async function resetAllData() {
    if (db) {
        try { db.close(); } catch (e) { /* noop */ }
        db = null;
    }
    return new Promise((resolve) => {
        try {
            const deleteRequest = indexedDB.deleteDatabase(DB_NAME);
            deleteRequest.onsuccess = () => {
                try { localStorage.clear(); } catch (e) { /* noop */ }
                resolve(true);
            };
            deleteRequest.onerror = () => {
                try { localStorage.clear(); } catch (e) { /* noop */ }
                resolve(false);
            };
            deleteRequest.onblocked = () => {
                alert('数据库被其他标签页占用，请关闭其他标签页后重试。');
                resolve(false);
            };
        } catch (e) {
            try { localStorage.clear(); } catch (e2) { /* noop */ }
            resolve(false);
        }
    });
}