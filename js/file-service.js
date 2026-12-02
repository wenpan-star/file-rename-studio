// filename: js/file-service.js
// ============================================================
// 领域层 · 文件选择/去重/映射构建/映射导入导出
// 依赖：./core.js
// ============================================================

import {
    State,
    validateFinalFilename,
    safeSaveAs
} from './core.js';

// ------------------------------------------------------------
// 处理文件选择（含追加去重）
// 返回 { loadedCount, duplicateCount, totalCount, append }
// ------------------------------------------------------------
export function handleFileSelection(files, append) {
    const fileItems = [];
    for (let i = 0; i < files.length; i++) {
        const file = files[i];
        fileItems.push({
            name: file.name,
            file: file,
            relativePath: file.webkitRelativePath || file.name
        });
    }

    let loadedCount = fileItems.length;
    let duplicateCount = 0;

    if (append) {
        const existingKeys = new Set();
        for (let i = 0; i < State.sourceFiles.length; i++) {
            const existing = State.sourceFiles[i];
            existingKeys.add(existing.relativePath + '|' + existing.name);
        }
        const dedupedItems = [];
        for (let i = 0; i < fileItems.length; i++) {
            const candidate = fileItems[i];
            const key = candidate.relativePath + '|' + candidate.name;
            if (existingKeys.has(key)) {
                duplicateCount++;
                continue;
            }
            existingKeys.add(key);
            dedupedItems.push(candidate);
        }
        State.sourceFiles = State.sourceFiles.concat(dedupedItems);
        loadedCount = dedupedItems.length;
    } else {
        State.sourceFiles = fileItems;
    }

    buildMappingFromFiles(append);

    return {
        loadedCount: loadedCount,
        duplicateCount: duplicateCount,
        totalCount: State.renameMapping.length,
        append: append
    };
}

// ------------------------------------------------------------
// 从 sourceFiles 构建映射
// preserveExisting=true 时保留已有 newBase
// ------------------------------------------------------------
export function buildMappingFromFiles(preserveExisting) {
    const oldMapping = preserveExisting ? State.renameMapping.slice() : [];
    const mapping = [];
    for (let s = 0; s < State.sourceFiles.length; s++) {
        const item = State.sourceFiles[s];
        const fullName = item.name;
        const dotIndex = fullName.lastIndexOf('.');
        let baseName = fullName;
        let extension = '';
        if (dotIndex > 0) {
            baseName = fullName.substring(0, dotIndex);
            extension = fullName.substring(dotIndex);
        }
        let dirPath = '';
        const normalizedPath = item.relativePath.replace(/\\/g, '/');
        const slashIndex = normalizedPath.lastIndexOf('/');
        if (slashIndex > 0) {
            dirPath = normalizedPath.substring(0, slashIndex);
        }

        let newBase = baseName;
        if (preserveExisting) {
            for (let k = 0; k < oldMapping.length; k++) {
                if (oldMapping[k].relativePath === normalizedPath) {
                    newBase = oldMapping[k].newBase;
                    break;
                }
            }
        }

        mapping.push({
            originalBase: baseName,
            newBase: newBase,
            ext: extension,
            fullName: fullName,
            fileObj: item.file,
            relativePath: normalizedPath,
            dirPath: dirPath
        });
    }
    State.renameMapping = mapping;
}

// ------------------------------------------------------------
// 清空所有文件
// ------------------------------------------------------------
export function clearAllFiles() {
    State.sourceFiles = [];
    State.renameMapping = [];
}

// ------------------------------------------------------------
// 从 XLSX/CSV/TXT 文件导入映射
// 返回 { updatedCount, error }
// ------------------------------------------------------------
export async function importMappingFromFile(file) {
    const fileName = file.name;
    const ext = fileName.split('.').pop().toLowerCase();

    if (ext === 'txt') {
        const text = await file.text();
        return applyMappingFromText(text);
    }

    if (typeof XLSX === 'undefined') {
        return { updatedCount: 0, error: 'XLSX/CSV处理库未加载，请检查网络连接并刷新页面后重试。' };
    }

    try {
        const data = await file.arrayBuffer();
        const workbook = XLSX.read(data, { type: 'array' });
        if (!workbook.SheetNames || workbook.SheetNames.length === 0) {
            return { updatedCount: 0, error: '文件中没有找到工作表' };
        }
        const firstSheetName = workbook.SheetNames[0];
        const firstSheet = workbook.Sheets[firstSheetName];
        const rows = XLSX.utils.sheet_to_json(firstSheet, { header: 1, defval: '' });
        if (!rows || rows.length < 2) {
            return { updatedCount: 0, error: '文件内容为空或只有表头' };
        }
        const headers = rows[0].map(function (cell) { return String(cell).trim(); });
        let oldColIndex = -1;
        let newColIndex = -1;
        let pathColIndex = -1;
        for (let i = 0; i < headers.length; i++) {
            const headerLower = headers[i].toLowerCase();
            if (headerLower.includes('原始主体') || headerLower.includes('原文件名主体')) {
                oldColIndex = i;
            }
            if (headerLower.includes('新文件名主体') || headerLower.includes('新主体')) {
                newColIndex = i;
            }
            if (headerLower.includes('相对路径') || headerLower.includes('路径') || headerLower.includes('relativepath') || headerLower === 'path') {
                pathColIndex = i;
            }
        }
        if (oldColIndex === -1 || newColIndex === -1) {
            return { updatedCount: 0, error: '模板必须包含【原始主体】和【新文件名主体】两列，当前表头为: ' + headers.join(', ') };
        }

        let updatedCount = 0;
        for (let i = 1; i < rows.length; i++) {
            const oldValue = String(rows[i][oldColIndex] || '').trim();
            const newValue = String(rows[i][newColIndex] || '').trim();
            const pathValue = pathColIndex >= 0 ? String(rows[i][pathColIndex] || '').trim() : '';
            if (!oldValue || !newValue) continue;

            for (let j = 0; j < State.renameMapping.length; j++) {
                const item = State.renameMapping[j];
                let matched = false;
                if (pathValue) {
                    const itemPath = item.relativePath.replace(/\\/g, '/');
                    const itemDir = item.dirPath.replace(/\\/g, '/');
                    if (itemPath === pathValue || (itemDir && (itemDir + '/' + oldValue) === pathValue) || item.fullName === pathValue) {
                        matched = true;
                    }
                } else {
                    if (item.originalBase === oldValue) {
                        matched = true;
                    }
                }
                if (matched) {
                    const validation = validateFinalFilename(newValue, item.ext);
                    if (validation.valid) {
                        item.newBase = newValue;
                        updatedCount++;
                    }
                }
            }
        }
        return { updatedCount: updatedCount, error: '' };
    } catch (error) {
        return { updatedCount: 0, error: '解析映射文件失败: ' + error.message };
    }
}

// ------------------------------------------------------------
// 从文本应用映射（支持 path|主体=新主体 格式）
// 返回 { updatedCount }
// ------------------------------------------------------------
export function applyMappingFromText(text) {
    const lines = text.split(/\r?\n/);
    let updatedCount = 0;
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i].trim();
        if (line === '' || line.startsWith('#')) continue;
        let pathPart = '';
        let mappingPart = line;
        const pipeIndex = line.indexOf('|');
        if (pipeIndex > 0) {
            pathPart = line.substring(0, pipeIndex).trim();
            mappingPart = line.substring(pipeIndex + 1).trim();
        }
        const equalIndex = mappingPart.indexOf('=');
        if (equalIndex === -1) continue;
        const oldKey = mappingPart.substring(0, equalIndex).trim();
        const newValue = mappingPart.substring(equalIndex + 1).trim();
        if (!oldKey || !newValue) continue;

        for (let j = 0; j < State.renameMapping.length; j++) {
            const item = State.renameMapping[j];
            let matched = false;
            if (pathPart) {
                const itemPath = item.relativePath.replace(/\\/g, '/');
                const itemDir = item.dirPath.replace(/\\/g, '/');
                if (itemPath === pathPart || (itemDir && (itemDir + '/' + oldKey) === pathPart) || item.fullName === pathPart) {
                    matched = true;
                }
            } else {
                if (item.originalBase === oldKey) {
                    matched = true;
                }
            }
            if (matched) {
                const validation = validateFinalFilename(newValue, item.ext);
                if (validation.valid) {
                    item.newBase = newValue;
                    updatedCount++;
                }
            }
        }
    }
    return { updatedCount: updatedCount };
}

// ------------------------------------------------------------
// 导出映射（xlsx / csv / txt）
// 返回 { success, count, error }
// ------------------------------------------------------------
export function exportFullMapping(format) {
    if (!State.renameMapping.length) {
        return { success: false, count: 0, error: '没有映射数据可导出，请先选择源文件。' };
    }

    const dataRows = [];
    for (let i = 0; i < State.renameMapping.length; i++) {
        dataRows.push([
            State.renameMapping[i].originalBase,
            State.renameMapping[i].newBase,
            State.renameMapping[i].relativePath || ''
        ]);
    }

    if (format === 'txt') {
        let content = '# 文件重命名映射模板\n# 格式：无路径：原始主体=新主体；有路径：相对路径|原始主体=新主体\n';
        for (let i = 0; i < dataRows.length; i++) {
            const relativePath = dataRows[i][2];
            const originalBase = dataRows[i][0];
            const newBase = dataRows[i][1];
            const hasPath = relativePath && relativePath !== originalBase && relativePath.indexOf('/') !== -1;
            if (hasPath) {
                content += relativePath + '|' + originalBase + ' = ' + newBase + '\n';
            } else {
                content += originalBase + ' = ' + newBase + '\n';
            }
        }
        const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
        const ok = safeSaveAs(blob, 'rename_mapping_all.txt');
        return { success: ok, count: dataRows.length, error: ok ? '' : '保存失败' };
    }

    if (format === 'csv') {
        let csvContent = '\uFEFF原始主体,新文件名主体,相对路径\n';
        for (let i = 0; i < dataRows.length; i++) {
            csvContent += '"' + dataRows[i][0].replace(/"/g, '""') + '","' + dataRows[i][1].replace(/"/g, '""') + '","' + (dataRows[i][2] || '').replace(/"/g, '""') + '"\n';
        }
        const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8' });
        const ok = safeSaveAs(blob, 'rename_mapping_all.csv');
        return { success: ok, count: dataRows.length, error: ok ? '' : '保存失败' };
    }

    if (format === 'xlsx') {
        if (typeof XLSX === 'undefined') {
            return { success: false, count: 0, error: 'XLSX 处理库未加载，请刷新页面后重试。' };
        }
        try {
            const headerRow = ['原始主体', '新文件名主体', '相对路径'];
            const allRows = [headerRow].concat(dataRows);
            const worksheet = XLSX.utils.aoa_to_sheet(allRows);
            const workbook = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(workbook, worksheet, '映射表');
            XLSX.writeFile(workbook, 'rename_mapping_all.xlsx');
            return { success: true, count: dataRows.length, error: '' };
        } catch (error) {
            return { success: false, count: 0, error: '导出 XLSX 失败: ' + error.message };
        }
    }

    return { success: false, count: 0, error: '不支持的导出格式: ' + format };
}