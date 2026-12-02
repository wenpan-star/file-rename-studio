// ============================================================
// 入口层 · initApp + 生命周期（薄入口）
// 依赖：./core.js、./storage.js、./preset-service.js、./ui.js
// ============================================================

import { State, STORE_FILES } from './core.js';

import {
    openDB,
    loadStateFromDB,
    saveFullStateToDB,
    requestPersistentStorage,
    restoreScrollPositions,
    isDatabaseDisabled,
    dbClearStore
} from './storage.js';

import { mergePresets } from './preset-service.js';

import {
    initUI,
    setStatusMessage,
    checkLibrariesAndDisableButtons
} from './ui.js';

// ------------------------------------------------------------
// 初始化流程
// ------------------------------------------------------------
async function initApp() {
    // 1. 打开数据库
    try {
        await openDB();
    } catch (dbError) {
        console.warn('数据库打开失败，应用将以纯内存模式运行', dbError);
    }

    // 2. 清理旧文件缓存
    if (!isDatabaseDisabled()) {
        try {
            await Promise.race([
                dbClearStore(STORE_FILES),
                new Promise(function (resolve) { setTimeout(resolve, 2000); })
            ]);
        } catch (e) {
            console.warn('清理旧文件缓存失败或超时，已忽略', e);
        }
    }

    // 3. 加载持久化状态（mergePresets 注入，避免 storage 依赖 preset-service）
    try {
        await loadStateFromDB(mergePresets);
    } catch (loadError) {
        console.warn('加载持久化状态失败，使用默认设置', loadError);
    }

    // 4. 请求持久存储
    requestPersistentStorage().catch(function (e) {
        console.warn('请求持久存储失败', e);
    });

    // 5. 初始化 UI（内部会应用主题、渲染表格、绑定所有 DOM 事件、检测库）
    initUI();

    // 6. 恢复滚动位置（DOM 渲染完成后）
    restoreScrollPositions(State);
}

// ------------------------------------------------------------
// 启动
// ------------------------------------------------------------
window.addEventListener('load', function () {
    initApp().catch(function (error) {
        console.error('应用初始化失败:', error);
        alert('应用初始化失败: ' + error.message + '\n请尝试刷新页面或清除浏览器数据。');
    });
});

// ------------------------------------------------------------
// 生命周期：页面即将关闭时同步触发保存
// ------------------------------------------------------------
window.addEventListener('beforeunload', function () {
    if (!isDatabaseDisabled()) {
        try {
            saveFullStateToDB().catch(function () { /* noop */ });
        } catch (e) {
            // 忽略
        }
    }
});

// ------------------------------------------------------------
// 生命周期：页面隐藏时立即保存（弥补 beforeunload 不可靠）
// ------------------------------------------------------------
document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') {
        if (!isDatabaseDisabled()) {
            saveFullStateToDB().catch(function () { /* noop */ });
        }
    }
});