// filename: js/export-service.js
// ============================================================
// 领域层 · ZIP 导出 + 文件夹导出（快照 + 跳过 + 忙状态注入）
// 依赖：./core.js
// ============================================================

import {
    State,
    safePathComponent,
    validateFinalFilename,
    safeSaveAs
} from './core.js';

// ------------------------------------------------------------
// 创建导出快照（含 preserveStructure / overwrite 快照）
// ------------------------------------------------------------
function createExportSnapshot() {
    return {
        preserveStructure: State.preserveStructure,
        overwrite: State.overwrite,
        items: State.renameMapping.map(function (item) {
            return {
                originalBase: item.originalBase,
                newBase: item.newBase,
                ext: item.ext,
                fullName: item.fullName,
                fileObj: item.fileObj,
                relativePath: item.relativePath,
                dirPath: item.dirPath
            };
        })
    };
}

// ------------------------------------------------------------
// 格式化跳过列表（前 15 + 计数）
// ------------------------------------------------------------
function formatSkippedFilesMessage(skippedFiles) {
    if (skippedFiles.length === 0) return '';
    const head = skippedFiles.slice(0, 15).join('\n');
    const tail = skippedFiles.length > 15 ? '\n... 另有 ' + (skippedFiles.length - 15) + ' 个文件被跳过' : '';
    return '以下文件被跳过:\n' + head + tail;
}

// ------------------------------------------------------------
// 组装单条跳过消息（统一格式：目标路径 ← 原文件名 (原因)）
// ------------------------------------------------------------
function buildSkippedEntry(targetPath, originalFullName, reason) {
    return targetPath + ' ← ' + originalFullName + ' (' + reason + ')';
}

// ------------------------------------------------------------
// ZIP 导出
// 返回 { success, successCount, skippedCount, error, aborted }
// ------------------------------------------------------------
export async function exportZip(options) {
    const setBusyState = options && options.setBusyState;
    const setStatusMessage = options && options.setStatusMessage;

    if (!State.renameMapping.length) {
        return { success: false, successCount: 0, skippedCount: 0, error: '没有文件可导出，请先选择源文件。', aborted: false };
    }
    if (typeof JSZip === 'undefined') {
        return { success: false, successCount: 0, skippedCount: 0, error: 'JSZip库加载失败，无法创建ZIP包。请检查网络连接并刷新页面。', aborted: false };
    }

    if (typeof setBusyState === 'function') setBusyState(true);

    try {
        const snapshot = createExportSnapshot();
        const zip = new JSZip();
        const skippedFiles = [];
        let successCount = 0;

        for (let i = 0; i < snapshot.items.length; i++) {
            const item = snapshot.items[i];
            const newFullName = item.newBase + item.ext;
            let zipPath = newFullName;

            if (snapshot.preserveStructure && item.dirPath) {
                const normalizedDir = item.dirPath.replace(/\\/g, '/');
                const cleanParts = normalizedDir.split('/').map(function (part) {
                    return safePathComponent(part);
                }).filter(function (part) { return part.length > 0; });
                const cleanDir = cleanParts.join('/');
                zipPath = cleanDir ? cleanDir + '/' + newFullName : newFullName;
            }

            const finalValidation = validateFinalFilename(item.newBase, item.ext);
            if (!finalValidation.valid) {
                skippedFiles.push(buildSkippedEntry(zipPath, item.fullName, '文件名不合法: ' + finalValidation.reason));
                continue;
            }

            if (zip.file(zipPath) && !snapshot.overwrite) {
                skippedFiles.push(buildSkippedEntry(zipPath, item.fullName, 'ZIP中已存在同名文件'));
                continue;
            }

            try {
                const fileData = await item.fileObj.arrayBuffer();
                zip.file(zipPath, fileData, { binary: true });
                successCount++;
            } catch (err) {
                skippedFiles.push(buildSkippedEntry(zipPath, item.fullName, '读取失败: ' + err.message));
            }

            if (typeof setStatusMessage === 'function' && (i % 10 === 0 || i === snapshot.items.length - 1)) {
                setStatusMessage('⏳ 正在打包... (' + (i + 1) + '/' + snapshot.items.length + ')', 'info');
            }
        }

        if (skippedFiles.length > 0) {
            alert(formatSkippedFilesMessage(skippedFiles));
        }

        const blob = await zip.generateAsync({ type: 'blob' });
        const ok = safeSaveAs(blob, 'renamed_files_export.zip');
        if (ok) {
            return { success: true, successCount: successCount, skippedCount: skippedFiles.length, error: '', aborted: false };
        }
        return { success: false, successCount: successCount, skippedCount: skippedFiles.length, error: '文件保存被取消', aborted: false };
    } catch (err) {
        return { success: false, successCount: 0, skippedCount: 0, error: 'ZIP生成失败: ' + err.message, aborted: false };
    } finally {
        if (typeof setBusyState === 'function') setBusyState(false);
    }
}

// ------------------------------------------------------------
// 文件夹导出
// 返回 { success, successCount, skippedCount, error, aborted }
// ------------------------------------------------------------
export async function exportToLocalFolder(options) {
    const setBusyState = options && options.setBusyState;
    const setStatusMessage = options && options.setStatusMessage;

    if (!State.renameMapping.length) {
        return { success: false, successCount: 0, skippedCount: 0, error: '没有文件可导出，请先选择源文件。', aborted: false };
    }
    if (!window.showDirectoryPicker) {
        return { success: false, successCount: 0, skippedCount: 0, error: '当前浏览器不支持直接导出到本地文件夹。请使用最新版 Chrome/Edge，或使用 ZIP 导出功能。', aborted: false };
    }

    if (typeof setBusyState === 'function') setBusyState(true);

    try {
        const dirHandle = await window.showDirectoryPicker({ mode: 'readwrite' });
        const snapshot = createExportSnapshot();
        let successCount = 0;
        const skippedFiles = [];
        const pathCache = new Map();

        if (typeof setStatusMessage === 'function') {
            setStatusMessage('⏳ 正在导出文件到文件夹，请稍候...', 'info');
        }

        for (let i = 0; i < snapshot.items.length; i++) {
            const item = snapshot.items[i];
            const newFullName = item.newBase + item.ext;
            const finalValidation = validateFinalFilename(item.newBase, item.ext);

            // 验证失败：此时尚未处理目录，用 dirPath 前缀拼接目标显示路径
            if (!finalValidation.valid) {
                const preValidationPath = item.dirPath
                    ? item.dirPath.replace(/\\/g, '/') + '/' + newFullName
                    : newFullName;
                skippedFiles.push(buildSkippedEntry(preValidationPath, item.fullName, '文件名不合法: ' + finalValidation.reason));
                continue;
            }

            let targetDirHandle = dirHandle;
            let targetDirPath = '';

            if (snapshot.preserveStructure && item.dirPath) {
                const normalizedDir = item.dirPath.replace(/\\/g, '/');
                const cleanParts = normalizedDir.split('/').map(function (part) {
                    return safePathComponent(part);
                }).filter(function (part) { return part.length > 0; });

                let currentPath = '';
                let dirCreationFailed = false;
                for (let p = 0; p < cleanParts.length; p++) {
                    const part = cleanParts[p];
                    const nextPath = currentPath ? currentPath + '/' + part : part;
                    try {
                        if (!pathCache.has(nextPath)) {
                            targetDirHandle = await targetDirHandle.getDirectoryHandle(part, { create: true });
                            pathCache.set(nextPath, targetDirHandle);
                        } else {
                            targetDirHandle = pathCache.get(nextPath);
                        }
                        currentPath = nextPath;
                    } catch (dirError) {
                        const failedTargetPath = nextPath + '/' + newFullName;
                        skippedFiles.push(buildSkippedEntry(failedTargetPath, item.fullName, '目录创建失败: ' + dirError.message));
                        dirCreationFailed = true;
                        break;
                    }
                }
                targetDirPath = currentPath;
                if (dirCreationFailed) continue;
            }

            const targetDisplayPath = targetDirPath ? targetDirPath + '/' + newFullName : newFullName;

            try {
                await targetDirHandle.getFileHandle(newFullName);
                if (!snapshot.overwrite) {
                    skippedFiles.push(buildSkippedEntry(targetDisplayPath, item.fullName, '目标文件夹中已存在同名文件'));
                    continue;
                }
            } catch (e) {
                // 文件不存在，正常进入下一步
            }

            try {
                const fileHandle = await targetDirHandle.getFileHandle(newFullName, { create: true });
                const writable = await fileHandle.createWritable();
                await writable.write(item.fileObj);
                await writable.close();
                successCount++;
            } catch (writeError) {
                skippedFiles.push(buildSkippedEntry(targetDisplayPath, item.fullName, '写入失败: ' + writeError.message));
            }

            if (typeof setStatusMessage === 'function' && (i % 10 === 0 || i === snapshot.items.length - 1)) {
                setStatusMessage('⏳ 正在导出... (' + (i + 1) + '/' + snapshot.items.length + ')', 'info');
            }
        }

        if (skippedFiles.length > 0) {
            alert(formatSkippedFilesMessage(skippedFiles));
        }

        return { success: true, successCount: successCount, skippedCount: skippedFiles.length, error: '', aborted: false };
    } catch (err) {
        if (err.name === 'AbortError') {
            return { success: false, successCount: 0, skippedCount: 0, error: '', aborted: true };
        }
        return { success: false, successCount: 0, skippedCount: 0, error: '导出到文件夹失败: ' + err.message, aborted: false };
    } finally {
        if (typeof setBusyState === 'function') setBusyState(false);
    }
}