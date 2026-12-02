// filename: js/ui.js
// ============================================================
// 表现层 · 所有 UI 渲染 + 事件绑定 + 模态框基座
// 依赖：./core.js、./storage.js、./rename-engine.js、./file-service.js、
//       ./preset-service.js、./export-service.js
// 内部 8 区块（函数分组）：
//   Section 1: 状态栏与忙状态
//   Section 2: 参数区与脏标记
//   Section 3: 映射表与列宽
//   Section 4: 模态框基座
//   Section 5: 预览弹窗
//   Section 6: 预设管理弹窗
//   Section 7: 多行编辑器
//   Section 8: 主题 + 初始化
// ============================================================

import {
    State,
    escapeHtml,
    validateFinalFilename,
    safeSaveAs,
    detectDuplicateFilenames,
    debounce,
    DEBOUNCE_DELAY,
    FILE_COUNT_WARN_THRESHOLD,
    STORE_FILES
} from './core.js';

import {
    saveFullStateToDB,
    dbClearStore,
    isDatabaseDisabled,
    resetAllData
} from './storage.js';

import {
    applyRuleToAll,
    shouldApplyBeforeAction,
    testJsScriptForFirstFile
} from './rename-engine.js';

import {
    handleFileSelection,
    importMappingFromFile,
    applyMappingFromText,
    exportFullMapping,
    clearAllFiles
} from './file-service.js';

import {
    addPreset,
    updatePreset,
    deletePreset,
    resetPresetsToDefault,
    importPresets,
    validateImportedPresets
} from './preset-service.js';

import {
    exportZip,
    exportToLocalFolder
} from './export-service.js';

// ------------------------------------------------------------
// 模块私有：防抖保存
// ------------------------------------------------------------
const debouncedSaveFullStateToDB = debounce(function () {
    saveFullStateToDB();
}, DEBOUNCE_DELAY);

// ------------------------------------------------------------
// 模块私有：DOM 引用（懒初始化）
// ------------------------------------------------------------
let domRefs = {
    globalModal: null,
    modalContainer: null,
    modalTitle: null,
    modalBody: null
};

function ensureModalRefs() {
    if (!domRefs.globalModal) {
        domRefs.globalModal = document.getElementById('globalModal');
    }
    if (!domRefs.modalContainer) {
        domRefs.modalContainer = document.getElementById('draggableModal');
    }
    if (!domRefs.modalTitle) {
        domRefs.modalTitle = document.getElementById('modalTitle');
    }
    if (!domRefs.modalBody) {
        domRefs.modalBody = document.getElementById('globalModalBody');
    }
}

let currentModalType = null;

// ============================================================
// Section 1: 状态栏与忙状态
// ============================================================

export function setStatusMessage(message, type) {
    const statusSpan = document.getElementById('renameStatus');
    if (!statusSpan) return;
    statusSpan.textContent = message;
    statusSpan.title = message;
    if (type === 'error') {
        statusSpan.style.color = '#b23b3b';
    } else if (type === 'success') {
        statusSpan.style.color = '#1e7a5a';
    } else if (type === 'warning') {
        statusSpan.style.color = '#b06030';
    } else {
        statusSpan.style.color = '';
    }
}

export function setBusyState(busy) {
    State.isBusy = busy;
    const buttonIds = [
        'selectSourceBtn', 'selectFilesBtn', 'appendFilesBtn', 'clearFilesBtn',
        'previewRenameBtn', 'startRenameBtn', 'exportFolderBtn',
        'importMappingBtn', 'pasteMappingBtn', 'exportMappingTemplateBtn'
    ];
    for (let i = 0; i < buttonIds.length; i++) {
        const btn = document.getElementById(buttonIds[i]);
        if (btn) btn.disabled = busy;
    }
    const checkboxIds = ['overwriteCheckbox', 'preserveStructureCheckbox'];
    for (let i = 0; i < checkboxIds.length; i++) {
        const checkbox = document.getElementById(checkboxIds[i]);
        if (checkbox) checkbox.disabled = busy;
    }
    const paramContainer = document.getElementById('paramArea');
    if (paramContainer) {
        const interactiveElements = paramContainer.querySelectorAll('input, textarea, button, select');
        for (let i = 0; i < interactiveElements.length; i++) {
            interactiveElements[i].disabled = busy;
        }
    }
    const radioInputs = document.querySelectorAll('input[name="renameMode"]');
    for (let i = 0; i < radioInputs.length; i++) {
        radioInputs[i].disabled = busy;
    }
    const globalResetBtn = document.getElementById('globalResetBtn');
    if (globalResetBtn) globalResetBtn.disabled = busy;
    if (!busy) {
        checkLibrariesAndDisableButtons();
    }
    updateApplyButtonState();
}

export function checkLibrariesAndDisableButtons() {
    const missingLibs = [];
    if (typeof JSZip === 'undefined') missingLibs.push('JSZip');
    if (typeof saveAs === 'undefined') missingLibs.push('FileSaver');
    if (typeof XLSX === 'undefined') missingLibs.push('SheetJS');

    if (typeof JSZip === 'undefined') {
        const btn = document.getElementById('startRenameBtn');
        if (btn) { btn.disabled = true; btn.title = 'JSZip未加载，无法导出ZIP'; }
    }
    if (typeof saveAs === 'undefined' && typeof XLSX === 'undefined') {
        const exportMappingBtn = document.getElementById('exportMappingTemplateBtn');
        if (exportMappingBtn) {
            exportMappingBtn.disabled = true;
            exportMappingBtn.title = 'FileSaver与SheetJS均未加载，无法导出映射';
        }
    }
    if (missingLibs.length > 0) {
        setStatusMessage('⚠️ 部分组件加载失败: ' + missingLibs.join(', ') + ' (请检查网络后刷新)', 'warning');
    }
    return missingLibs;
}

// ============================================================
// Section 2: 参数区与脏标记
// ============================================================

function buildPrefixHtml() {
    return '<label>➕ 前缀: <input id="prefixInput" type="text" value="' + escapeHtml(State.prefixVal, true) + '" placeholder="输入前缀文本"></label>';
}

function buildSuffixHtml() {
    return '<label>🔚 后缀: <input id="suffixInput" type="text" value="' + escapeHtml(State.suffixVal, true) + '" placeholder="输入后缀文本"></label>';
}

function buildReplaceHtml() {
    let html = '<label>🔍 查找: <input id="replaceOld" type="text" value="' + escapeHtml(State.replaceOld, true) + '" placeholder="要查找的字符串"></label>';
    html += '<label>🔄 替换: <input id="replaceNew" type="text" value="' + escapeHtml(State.replaceNew, true) + '" placeholder="替换为"></label>';
    return html;
}

function buildRegexHtml() {
    let html = '<div style="display:flex; flex-wrap:wrap; gap:10px; align-items:center;">';
    html += '<label>📐 正则表达式: <input id="regexPattern" type="text" value="' + escapeHtml(State.regexPattern, true) + '" placeholder="例如 \\d+ 或 /pattern/flags"></label>';
    html += '<label>➡️ 替换文本: <input id="regexRepl" type="text" value="' + escapeHtml(State.regexRepl, true) + '" placeholder="替换内容或函数字符串"></label>';
    html += '</div>';
    html += '<div style="font-size:0.65rem; color:#6082a0; margin-top:4px;">💡 支持函数字符串: match => ({ \'一\':\'1\' }[match]||match)</div>';
    html += '<div style="margin-top:8px;"><button id="regexPresetManagerBtn" type="button" class="btn small">📚 管理正则预设库</button></div>';
    return html;
}

function buildJsHtml() {
    let html = '<textarea id="jsScriptArea" rows="5" style="width:100%; border-radius:1rem; font-family: monospace;">' + escapeHtml(State.jsScriptContent) + '</textarea>';
    html += '<div class="flex-row" style="margin-top:8px;">';
    html += '<button id="testJsBtn" type="button" class="btn small">🧪 测试</button>';
    html += '<button id="loadJsFileBtn" type="button" class="btn small">📂 加载.js</button>';
    html += '<button id="saveJsFileBtn" type="button" class="btn small">💾 保存脚本</button>';
    html += '<button id="jsPresetManagerBtn" type="button" class="btn primary small">📚 管理脚本预设库</button>';
    html += '<span style="font-size:0.65rem; color:#b06030;">⚠️ 仅运行可信脚本 · 脚本无超时保护，请确保无死循环</span>';
    html += '</div>';
    return html;
}

function buildManualHtml() {
    return '<div>✏️ 手动模式 · 双击表格中"新文件名主体"列直接编辑 (批量规则已禁用)</div>';
}

export function updateParamArea(markDirty) {
    const selectedRadio = document.querySelector('input[name="renameMode"]:checked');
    const mode = selectedRadio ? selectedRadio.value : 'prefix';
    State.currentMode = mode;
    let html = '';
    if (mode === 'prefix') {
        html = buildPrefixHtml();
    } else if (mode === 'suffix') {
        html = buildSuffixHtml();
    } else if (mode === 'replace') {
        html = buildReplaceHtml();
    } else if (mode === 'regex') {
        html = buildRegexHtml();
    } else if (mode === 'manual') {
        html = buildManualHtml();
    } else if (mode === 'js') {
        html = buildJsHtml();
    }
    const paramArea = document.getElementById('paramArea');
    if (paramArea) paramArea.innerHTML = html;
    bindParamInputs();
    updateApplyButtonState();
    if (markDirty) {
        State.parametersDirty = true;
    }
    updateDirtyIndicator();
    saveFullStateToDB();
}

function bindParamInputs() {
    if (State.currentMode === 'prefix') {
        const prefixInput = document.getElementById('prefixInput');
        if (prefixInput) {
            prefixInput.addEventListener('input', function (e) {
                State.prefixVal = e.target.value;
                State.parametersDirty = true;
                updateDirtyIndicator();
                debouncedSaveFullStateToDB();
            });
        }
    } else if (State.currentMode === 'suffix') {
        const suffixInput = document.getElementById('suffixInput');
        if (suffixInput) {
            suffixInput.addEventListener('input', function (e) {
                State.suffixVal = e.target.value;
                State.parametersDirty = true;
                updateDirtyIndicator();
                debouncedSaveFullStateToDB();
            });
        }
    } else if (State.currentMode === 'replace') {
        const replaceOld = document.getElementById('replaceOld');
        const replaceNew = document.getElementById('replaceNew');
        if (replaceOld) {
            replaceOld.addEventListener('input', function (e) {
                State.replaceOld = e.target.value;
                State.parametersDirty = true;
                updateDirtyIndicator();
                debouncedSaveFullStateToDB();
            });
        }
        if (replaceNew) {
            replaceNew.addEventListener('input', function (e) {
                State.replaceNew = e.target.value;
                State.parametersDirty = true;
                updateDirtyIndicator();
                debouncedSaveFullStateToDB();
            });
        }
    } else if (State.currentMode === 'regex') {
        const regexPattern = document.getElementById('regexPattern');
        const regexRepl = document.getElementById('regexRepl');
        if (regexPattern) {
            regexPattern.addEventListener('input', function (e) {
                State.regexPattern = e.target.value;
                State.parametersDirty = true;
                updateDirtyIndicator();
                debouncedSaveFullStateToDB();
            });
        }
        if (regexRepl) {
            regexRepl.addEventListener('input', function (e) {
                State.regexRepl = e.target.value;
                State.parametersDirty = true;
                updateDirtyIndicator();
                debouncedSaveFullStateToDB();
            });
        }
        const regexPresetManagerBtn = document.getElementById('regexPresetManagerBtn');
        if (regexPresetManagerBtn) {
            regexPresetManagerBtn.addEventListener('click', function () {
                openPresetManager('regex');
            });
        }
    } else if (State.currentMode === 'js') {
        const jsScriptArea = document.getElementById('jsScriptArea');
        if (jsScriptArea) {
            jsScriptArea.addEventListener('input', function (e) {
                State.jsScriptContent = e.target.value;
                State.parametersDirty = true;
                updateDirtyIndicator();
                debouncedSaveFullStateToDB();
            });
        }
        const testJsBtn = document.getElementById('testJsBtn');
        const loadJsFileBtn = document.getElementById('loadJsFileBtn');
        const saveJsFileBtn = document.getElementById('saveJsFileBtn');
        const jsPresetManagerBtn = document.getElementById('jsPresetManagerBtn');
        if (testJsBtn) testJsBtn.addEventListener('click', handleTestJsScript);
        if (loadJsFileBtn) loadJsFileBtn.addEventListener('click', handleLoadJsFile);
        if (saveJsFileBtn) saveJsFileBtn.addEventListener('click', handleSaveJsFile);
        if (jsPresetManagerBtn) {
            jsPresetManagerBtn.addEventListener('click', function () {
                openPresetManager('js');
            });
        }
    }
}

function updateApplyButtonState() {
    const applyBtn = document.getElementById('applyRuleBtn');
    if (!applyBtn) return;
    if (State.isBusy) {
        applyBtn.disabled = true;
        applyBtn.title = '操作进行中';
        return;
    }
    if (State.currentMode === 'manual') {
        applyBtn.disabled = true;
        applyBtn.title = '手动模式下不可批量应用规则';
    } else {
        applyBtn.disabled = false;
        applyBtn.title = '';
    }
}

export function updateDirtyIndicator() {
    const indicator = document.getElementById('ruleDirtyIndicator');
    if (!indicator) return;
    if (State.parametersDirty && State.currentMode !== 'manual' && State.renameMapping.length > 0) {
        indicator.classList.add('visible');
    } else {
        indicator.classList.remove('visible');
    }
}

// JS 脚本测试、加载、保存
function handleTestJsScript() {
    const result = testJsScriptForFirstFile();
    if (result.success) {
        alert('测试结果:\n原始主体: ' + result.original + '\n新主体: ' + result.result);
    } else {
        alert('脚本执行错误: ' + result.error);
    }
}

function handleLoadJsFile() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.js';
    input.onchange = async function (e) {
        const file = e.target.files[0];
        if (!file) return;
        try {
            const text = await file.text();
            State.jsScriptContent = text;
            State.parametersDirty = true;
            const jsScriptArea = document.getElementById('jsScriptArea');
            if (jsScriptArea) {
                jsScriptArea.value = text;
            }
            updateDirtyIndicator();
            saveFullStateToDB();
            setStatusMessage('📂 已加载脚本文件: ' + file.name, 'success');
        } catch (err) {
            alert('读取文件失败: ' + err.message);
        }
    };
    input.click();
}

function handleSaveJsFile() {
    const blob = new Blob([State.jsScriptContent], { type: 'text/javascript' });
    if (safeSaveAs(blob, 'rename_script.js')) {
        setStatusMessage('💾 脚本已保存为 rename_script.js', 'success');
    }
}

// ============================================================
// Section 3: 映射表与列宽
// ============================================================

export function renderTable() {
    const wrapper = document.querySelector('.table-wrapper');
    const savedScrollTop = wrapper ? wrapper.scrollTop : 0;

    const tableBody = document.getElementById('tableBody');
    if (!tableBody) return;
    tableBody.innerHTML = '';

    if (!State.renameMapping.length) {
        const row = tableBody.insertRow();
        const cell = row.insertCell(0);
        cell.colSpan = 5;
        cell.textContent = '📭 暂无文件，请先选择源文件';
        cell.style.textAlign = 'center';
        cell.style.padding = '1.5rem';
        if (wrapper) wrapper.scrollTop = 0;
        return;
    }

    const fragment = document.createDocumentFragment();
    for (let i = 0; i < State.renameMapping.length; i++) {
        const item = State.renameMapping[i];
        const row = document.createElement('tr');

        const cell0 = document.createElement('td');
        cell0.textContent = item.fullName;
        cell0.title = item.fullName;
        row.appendChild(cell0);

        const cell1 = document.createElement('td');
        cell1.textContent = item.originalBase;
        row.appendChild(cell1);

        const cell2 = document.createElement('td');
        cell2.textContent = item.ext;
        row.appendChild(cell2);

        const cell3 = document.createElement('td');
        const editableSpan = document.createElement('span');
        editableSpan.className = 'editable-name';
        editableSpan.textContent = item.newBase;
        editableSpan.title = '双击编辑新文件名主体';
        editableSpan.addEventListener('dblclick', (function (index) {
            return function () {
                editNewBase(index);
            };
        })(i));
        cell3.appendChild(editableSpan);
        row.appendChild(cell3);

        const cell4 = document.createElement('td');
        cell4.textContent = item.relativePath || '-';
        cell4.title = item.relativePath || '';
        cell4.style.fontSize = '0.65rem';
        cell4.style.color = '#6a7f92';
        row.appendChild(cell4);

        fragment.appendChild(row);
    }
    tableBody.appendChild(fragment);

    if (wrapper) wrapper.scrollTop = savedScrollTop;
}

export function editNewBase(index) {
    if (State.isBusy) {
        alert('操作进行中，请稍候再编辑。');
        return;
    }
    const currentItem = State.renameMapping[index];
    if (!currentItem) return;
    const currentValue = currentItem.newBase;
    const newValue = prompt('编辑新文件名主体（不含扩展名）', currentValue);
    if (newValue === null) return;
    if (newValue === '') {
        alert('文件名主体不能为空');
        return;
    }
    const trimmedValue = newValue.trim();
    const validation = validateFinalFilename(trimmedValue, currentItem.ext);
    if (!validation.valid) {
        alert('输入的文件名不合法: ' + validation.reason);
        return;
    }
    State.renameMapping[index].newBase = trimmedValue;
    renderTable();
    setStatusMessage('✅ 已手动更新文件名主体', 'success');
    saveFullStateToDB();
}

export function updateSrcFileCount() {
    const srcFileCountSpan = document.getElementById('srcFileCount');
    if (!srcFileCountSpan) return;
    const count = State.renameMapping.length;
    if (count === 0) {
        srcFileCountSpan.textContent = '未选择任何文件';
    } else {
        srcFileCountSpan.textContent = count + ' 个文件';
    }
}

export function initColumnResizing() {
    const table = document.getElementById('fileTable');
    const colgroup = document.getElementById('tableColGroup');
    if (!table || !colgroup) return;

    const cols = colgroup.querySelectorAll('col');
    if (State.columnWidths && State.columnWidths.length === cols.length) {
        for (let i = 0; i < cols.length; i++) {
            cols[i].style.width = State.columnWidths[i] + '%';
        }
    }

    const headers = document.querySelectorAll('.file-table th');
    let startX = 0;
    let startWidth = 0;
    let currentCol = null;
    let isResizingColumn = false;

    function getColElement(index) {
        return colgroup.querySelectorAll('col')[index];
    }

    function onColumnResizeMove(e) {
        if (!isResizingColumn || !currentCol) return;
        const clientX = e.touches ? e.touches[0].clientX : e.clientX;
        const diffX = clientX - startX;
        const newWidthPx = Math.max(40, startWidth + diffX);
        const totalWidth = table.offsetWidth;
        const percent = (newWidthPx / totalWidth) * 100;
        currentCol.style.width = percent + '%';
        e.preventDefault();
    }

    function onColumnResizeEnd() {
        if (isResizingColumn) {
            const widths = [];
            for (let i = 0; i < cols.length; i++) {
                const col = getColElement(i);
                widths.push(col ? parseFloat(col.style.width) || (100 / cols.length) : (100 / cols.length));
            }
            State.columnWidths = widths;
            saveFullStateToDB();
            isResizingColumn = false;
            currentCol = null;
            document.removeEventListener('mousemove', onColumnResizeMove);
            document.removeEventListener('mouseup', onColumnResizeEnd);
            document.removeEventListener('touchmove', onColumnResizeMove);
            document.removeEventListener('touchend', onColumnResizeEnd);
        }
    }

    for (let idx = 0; idx < headers.length; idx++) {
        const th = headers[idx];
        const handle = th.querySelector('.resize-handle');
        if (!handle) continue;

        const startResize = function (e) {
            e.preventDefault();
            e.stopPropagation();
            isResizingColumn = true;
            const clientX = e.touches ? e.touches[0].clientX : e.clientX;
            startX = clientX;
            const col = getColElement(idx);
            if (col) {
                startWidth = (parseFloat(col.style.width) / 100) * table.offsetWidth;
                currentCol = col;
            } else {
                startWidth = th.offsetWidth;
                currentCol = null;
            }
            document.addEventListener('mousemove', onColumnResizeMove);
            document.addEventListener('mouseup', onColumnResizeEnd);
            document.addEventListener('touchmove', onColumnResizeMove, { passive: false });
            document.addEventListener('touchend', onColumnResizeEnd);
        };

        handle.addEventListener('mousedown', startResize);
        handle.addEventListener('touchstart', startResize, { passive: false });
    }
}

// ============================================================
// Section 4: 模态框基座
// ============================================================

export function loadModalPosition(type) {
    ensureModalRefs();
    if (!domRefs.modalContainer) return;
    const storageKey = type === 'preview' ? 'modal_preview_pos' : 'modal_preset_pos';
    const saved = localStorage.getItem(storageKey);
    if (saved) {
        try {
            const pos = JSON.parse(saved);
            const width = Math.max(340, Math.min(window.innerWidth - 20, pos.width || 800));
            const height = Math.max(320, Math.min(window.innerHeight - 20, pos.height || 500));
            const left = Math.max(0, Math.min(window.innerWidth - width, pos.left || 0));
            const top = Math.max(0, Math.min(window.innerHeight - height, pos.top || 0));
            domRefs.modalContainer.style.left = left + 'px';
            domRefs.modalContainer.style.top = top + 'px';
            domRefs.modalContainer.style.width = width + 'px';
            domRefs.modalContainer.style.height = height + 'px';
            return;
        } catch (e) {
            // 忽略解析失败
        }
    }
    const defaultWidth = Math.min(900, Math.max(340, window.innerWidth * 0.85));
    const defaultHeight = Math.min(600, Math.max(320, window.innerHeight * 0.7));
    domRefs.modalContainer.style.left = Math.max(0, (window.innerWidth - defaultWidth) / 2) + 'px';
    domRefs.modalContainer.style.top = Math.max(0, (window.innerHeight - defaultHeight) / 2) + 'px';
    domRefs.modalContainer.style.width = defaultWidth + 'px';
    domRefs.modalContainer.style.height = defaultHeight + 'px';
}

export function saveModalPosition(type) {
    ensureModalRefs();
    if (!domRefs.modalContainer) return;
    const storageKey = type === 'preview' ? 'modal_preview_pos' : 'modal_preset_pos';
    const position = {
        left: parseInt(domRefs.modalContainer.style.left, 10) || 0,
        top: parseInt(domRefs.modalContainer.style.top, 10) || 0,
        width: parseInt(domRefs.modalContainer.style.width, 10) || 800,
        height: parseInt(domRefs.modalContainer.style.height, 10) || 500
    };
    try {
        localStorage.setItem(storageKey, JSON.stringify(position));
    } catch (e) {
        // 忽略存储失败
    }
}

export function clampModalPosition() {
    ensureModalRefs();
    if (!domRefs.modalContainer || !domRefs.globalModal) return;
    if (!domRefs.globalModal.classList.contains('active')) return;
    const width = domRefs.modalContainer.offsetWidth;
    const height = domRefs.modalContainer.offsetHeight;
    let left = parseInt(domRefs.modalContainer.style.left, 10) || 0;
    let top = parseInt(domRefs.modalContainer.style.top, 10) || 0;
    left = Math.max(0, Math.min(window.innerWidth - width, left));
    top = Math.max(0, Math.min(window.innerHeight - height, top));
    domRefs.modalContainer.style.left = left + 'px';
    domRefs.modalContainer.style.top = top + 'px';
}

export function initModalDragResize() {
    ensureModalRefs();
    const header = document.querySelector('.modal-header');
    const resizeHandle = document.getElementById('resizeHandle');
    if (!header || !resizeHandle || !domRefs.modalContainer) return;

    let isDragging = false;
    let isResizing = false;
    let startMouseX, startMouseY, startLeft, startTop, startWidth, startHeight;

    function onPointerMove(e) {
        const clientX = e.touches ? e.touches[0].clientX : e.clientX;
        const clientY = e.touches ? e.touches[0].clientY : e.clientY;

        if (isDragging) {
            const newLeft = Math.max(0, Math.min(window.innerWidth - 100, startLeft + clientX - startMouseX));
            const newTop = Math.max(0, Math.min(window.innerHeight - 80, startTop + clientY - startMouseY));
            domRefs.modalContainer.style.left = newLeft + 'px';
            domRefs.modalContainer.style.top = newTop + 'px';
        } else if (isResizing) {
            const newWidth = Math.max(340, Math.min(window.innerWidth - 40, startWidth + clientX - startMouseX));
            const newHeight = Math.max(320, Math.min(window.innerHeight - 60, startHeight + clientY - startMouseY));
            domRefs.modalContainer.style.width = newWidth + 'px';
            domRefs.modalContainer.style.height = newHeight + 'px';
        }
    }

    function onPointerUp() {
        if (isDragging || isResizing) {
            if (currentModalType) {
                saveModalPosition(currentModalType);
            }
            isDragging = false;
            isResizing = false;
            document.removeEventListener('mousemove', onPointerMove);
            document.removeEventListener('mouseup', onPointerUp);
            document.removeEventListener('touchmove', onPointerMove);
            document.removeEventListener('touchend', onPointerUp);
        }
    }

    header.addEventListener('mousedown', function (e) {
        if (e.target.tagName === 'BUTTON') return;
        isDragging = true;
        startMouseX = e.clientX;
        startMouseY = e.clientY;
        startLeft = parseInt(domRefs.modalContainer.style.left, 10) || 0;
        startTop = parseInt(domRefs.modalContainer.style.top, 10) || 0;
        document.addEventListener('mousemove', onPointerMove);
        document.addEventListener('mouseup', onPointerUp);
        e.preventDefault();
    });

    header.addEventListener('touchstart', function (e) {
        if (e.target.tagName === 'BUTTON') return;
        isDragging = true;
        startMouseX = e.touches[0].clientX;
        startMouseY = e.touches[0].clientY;
        startLeft = parseInt(domRefs.modalContainer.style.left, 10) || 0;
        startTop = parseInt(domRefs.modalContainer.style.top, 10) || 0;
        document.addEventListener('touchmove', onPointerMove, { passive: false });
        document.addEventListener('touchend', onPointerUp);
        e.preventDefault();
    });

    resizeHandle.addEventListener('mousedown', function (e) {
        isResizing = true;
        startMouseX = e.clientX;
        startMouseY = e.clientY;
        startWidth = domRefs.modalContainer.offsetWidth;
        startHeight = domRefs.modalContainer.offsetHeight;
        document.addEventListener('mousemove', onPointerMove);
        document.addEventListener('mouseup', onPointerUp);
        e.stopPropagation();
        e.preventDefault();
    });

    resizeHandle.addEventListener('touchstart', function (e) {
        isResizing = true;
        startMouseX = e.touches[0].clientX;
        startMouseY = e.touches[0].clientY;
        startWidth = domRefs.modalContainer.offsetWidth;
        startHeight = domRefs.modalContainer.offsetHeight;
        document.addEventListener('touchmove', onPointerMove, { passive: false });
        document.addEventListener('touchend', onPointerUp);
        e.stopPropagation();
        e.preventDefault();
    });

    window.addEventListener('resize', clampModalPosition);
}

export function closeModal() {
    ensureModalRefs();
    if (domRefs.globalModal) domRefs.globalModal.classList.remove('active');
    document.body.style.overflow = '';
    if (currentModalType) {
        saveModalPosition(currentModalType);
        currentModalType = null;
    }
}

// ============================================================
// Section 5: 预览弹窗
// ============================================================

function ensureRulesAppliedBeforeAction() {
    const check = shouldApplyBeforeAction();
    if (!check.needsApply) return true;
    const confirmed = confirm(check.message);
    if (confirmed) {
        const result = applyRuleToAll({ silent: true });
        if (result.success) {
            State.renameMapping = result.newMapping;
            State.parametersDirty = false;
            renderTable();
            updateDirtyIndicator();
            saveFullStateToDB();
            return true;
        }
        alert('应用规则失败: ' + result.message);
        return false;
    }
    return true;
}

export function showPreviewModal() {
    if (!State.renameMapping.length) {
        alert('没有可预览的文件，请先选择源文件。');
        return;
    }
    if (State.isBusy) {
        alert('操作进行中，请稍候。');
        return;
    }
    if (!ensureRulesAppliedBeforeAction()) return;

    ensureModalRefs();
    if (domRefs.modalTitle) domRefs.modalTitle.textContent = '🔍 重命名对照预览';

    let originalListHTML = '';
    let newListHTML = '';
    for (let i = 0; i < State.renameMapping.length; i++) {
        const item = State.renameMapping[i];
        const displayOriginal = item.relativePath && item.relativePath !== item.fullName ? item.relativePath : item.fullName;
        originalListHTML += '<li>📄 ' + escapeHtml(displayOriginal) + '</li>';
        const newPath = item.dirPath ? item.dirPath + '/' + item.newBase + item.ext : item.newBase + item.ext;
        newListHTML += '<li>✏️ ' + escapeHtml(newPath) + '</li>';
    }
    if (domRefs.modalBody) {
        domRefs.modalBody.innerHTML = '<div class="preview-split">' +
            '<div class="preview-col"><h4>📄 源文件名 (' + State.renameMapping.length + ')</h4><ul class="preview-list" id="originalPreviewList">' + originalListHTML + '</ul></div>' +
            '<div class="preview-col"><h4>✨ 重命名后</h4><ul class="preview-list" id="newPreviewList">' + newListHTML + '</ul></div>' +
            '</div>';
    }
    currentModalType = 'preview';
    loadModalPosition('preview');
    if (domRefs.globalModal) domRefs.globalModal.classList.add('active');
    document.body.style.overflow = 'hidden';

    setTimeout(function () {
        const origList = document.getElementById('originalPreviewList');
        const newList = document.getElementById('newPreviewList');
        if (origList && newList) {
            origList.addEventListener('scroll', function () {
                newList.scrollTop = origList.scrollTop;
            });
            newList.addEventListener('scroll', function () {
                origList.scrollTop = newList.scrollTop;
            });
        }
    }, 100);
}

// ============================================================
// Section 6: 预设管理弹窗
// ============================================================

export function openPresetManager(type) {
    if (State.isBusy) {
        alert('操作进行中，请稍候。');
        return;
    }
    if (type === 'js') {
        currentModalType = 'jsManager';
    } else {
        currentModalType = 'regexManager';
    }
    loadModalPosition(currentModalType);
    renderPresetManager(type);
    ensureModalRefs();
    if (domRefs.globalModal) domRefs.globalModal.classList.add('active');
    document.body.style.overflow = 'hidden';
}

export function renderPresetManager(type) {
    ensureModalRefs();
    if (!domRefs.modalTitle || !domRefs.modalBody) return;
    domRefs.modalTitle.textContent = type === 'js' ? '📚 JS脚本预设库管理' : '📚 正则预设库管理';
    domRefs.modalBody.innerHTML = '';

    const wrapper = document.createElement('div');
    wrapper.style.display = 'flex';
    wrapper.style.flexDirection = 'column';
    wrapper.style.height = '100%';

    const scrollContainer = document.createElement('div');
    scrollContainer.style.flex = '1';
    scrollContainer.style.overflowY = 'auto';
    scrollContainer.style.paddingRight = '6px';

    const footerContainer = document.createElement('div');
    footerContainer.style.paddingTop = '12px';
    footerContainer.style.borderTop = '1px solid #eef2f8';
    footerContainer.style.flexShrink = '0';

    const presets = type === 'js' ? State.jsPresets : State.regexPresets;

    if (presets.length === 0) {
        scrollContainer.innerHTML = '<div style="padding:2rem; text-align:center; color:#6b7d8e;">📭 暂无预设，点击下方按钮添加</div>';
    } else {
        let presetItemsHTML = '';
        for (let idx = 0; idx < presets.length; idx++) {
            const preset = presets[idx];
            let extraHTML = '';
            if (type === 'regex') {
                extraHTML = '<div style="font-size:0.65rem; margin-top:6px; color:#4a6a82;"><code>/' + escapeHtml(preset.regex || '') + '/g → ' + escapeHtml(preset.replacement || '') + '</code></div>';
            } else if (type === 'js') {
                const contentValue = preset.content || '';
                const previewContent = contentValue.length > 80 ? contentValue.substring(0, 80) + '...' : contentValue;
                extraHTML = '<div style="font-size:0.65rem; margin-top:4px; color:#4a6a82; font-family:monospace;">' + escapeHtml(previewContent) + '</div>';
            }
            presetItemsHTML += '<div class="preset-item">' +
                '<div class="preset-item-title">' +
                '<span style="font-weight:600; font-size:0.8rem;">' + escapeHtml(preset.name || '未命名') + '</span>' +
                '<div style="display:flex; gap:6px;">' +
                '<button type="button" class="btn small edit-preset" data-type="' + type + '" data-index="' + idx + '" title="编辑">✏️</button>' +
                '<button type="button" class="btn small primary apply-preset" data-type="' + type + '" data-index="' + idx + '" title="应用到当前模式">✅</button>' +
                '<button type="button" class="btn small danger delete-preset" data-type="' + type + '" data-index="' + idx + '" title="删除">🗑️</button>' +
                '</div>' +
                '</div>' +
                '<div style="font-size:0.7rem; color:#4a5c6e; margin-top:4px;">' + escapeHtml(preset.description || '') + '</div>' +
                extraHTML +
                '</div>';
        }
        scrollContainer.innerHTML = presetItemsHTML;
    }

    if (type === 'js') {
        footerContainer.innerHTML = '<div class="flex-row" style="justify-content:flex-start; gap:8px;">' +
            '<button id="addJsPresetBtn" type="button" class="btn small primary">➕ 新增预设</button>' +
            '<button id="exportJsPresetsBtn" type="button" class="btn small">📤 导出全部</button>' +
            '<button id="importJsPresetsBtn" type="button" class="btn small">📂 导入</button>' +
            '<button id="resetJsDefaultBtn" type="button" class="btn small" style="background:#fff1e0; color:#a35d2c; border-color:#f0cfaa;">🔄 重置为默认</button>' +
            '</div>';
    } else {
        footerContainer.innerHTML = '<div class="flex-row" style="justify-content:flex-start; gap:8px;">' +
            '<button id="addRegexPresetBtn" type="button" class="btn small primary">➕ 新增预设</button>' +
            '<button id="exportRegexPresetsBtn" type="button" class="btn small">📤 导出全部</button>' +
            '<button id="importRegexPresetsBtn" type="button" class="btn small">📂 导入</button>' +
            '<button id="resetRegexDefaultBtn" type="button" class="btn small" style="background:#fff1e0; color:#a35d2c; border-color:#f0cfaa;">🔄 重置为默认</button>' +
            '</div>';
    }

    wrapper.appendChild(scrollContainer);
    wrapper.appendChild(footerContainer);
    domRefs.modalBody.appendChild(wrapper);
    bindPresetEvents(type);
}

function handlePresetApply(type, index) {
    if (type === 'js') {
        const preset = State.jsPresets[index];
        if (!preset) return;
        State.jsScriptContent = preset.content;
        State.parametersDirty = true;
        const jsScriptArea = document.getElementById('jsScriptArea');
        if (jsScriptArea) {
            jsScriptArea.value = preset.content;
        }
        const jsRadio = document.querySelector('input[name="renameMode"][value="js"]');
        if (jsRadio && !jsRadio.checked) {
            jsRadio.checked = true;
            updateParamArea(false);
        }
    } else {
        const preset = State.regexPresets[index];
        if (!preset) return;
        State.regexPattern = preset.regex;
        State.regexRepl = preset.replacement;
        State.parametersDirty = true;
        const regexPatternInput = document.getElementById('regexPattern');
        const regexReplInput = document.getElementById('regexRepl');
        if (regexPatternInput) regexPatternInput.value = preset.regex;
        if (regexReplInput) regexReplInput.value = preset.replacement;
        const regexRadio = document.querySelector('input[name="renameMode"][value="regex"]');
        if (regexRadio && !regexRadio.checked) {
            regexRadio.checked = true;
            updateParamArea(false);
        }
    }
    updateDirtyIndicator();
    saveFullStateToDB();
    const presetName = type === 'js' ? State.jsPresets[index].name : State.regexPresets[index].name;
    setStatusMessage('✅ 已应用预设: ' + presetName + '（请点击"应用当前规则到全部"生效）', 'success');
    closeModal();
}

function handlePresetDelete(type, index) {
    const preset = type === 'js' ? State.jsPresets[index] : State.regexPresets[index];
    if (!preset) return;
    const presetName = preset.name;
    if (!confirm('确定要永久删除预设 "' + presetName + '" 吗？')) return;
    deletePreset(type, index);
    saveFullStateToDB();
    renderPresetManager(type);
    setStatusMessage('🗑️ 已删除预设: ' + presetName, 'success');
}

function handlePresetEdit(type, index) {
    const presets = type === 'js' ? State.jsPresets : State.regexPresets;
    const preset = presets[index];
    if (!preset) return;
    const newName = prompt('预设名称', preset.name);
    if (newName === null) return;
    const newDesc = prompt('描述', preset.description);
    if (newDesc === null) return;

    if (type === 'js') {
        showTextEditorModal('编辑脚本内容', preset.content, '输入脚本内容', function (newContent) {
            const updated = {
                name: newName || '未命名',
                description: newDesc || '',
                content: newContent
            };
            updatePreset(type, index, updated);
            saveFullStateToDB();
            openPresetManager('js');
            setStatusMessage('✅ 预设已更新', 'success');
        });
    } else {
        const newRegex = prompt('正则表达式', preset.regex);
        if (newRegex === null) return;
        const newReplacement = prompt('替换文本', preset.replacement);
        if (newReplacement === null) return;
        const updated = {
            name: newName || '未命名',
            description: newDesc || '',
            regex: newRegex,
            replacement: newReplacement
        };
        updatePreset(type, index, updated);
        saveFullStateToDB();
        renderPresetManager('regex');
        setStatusMessage('✅ 预设已更新', 'success');
    }
}

function handlePresetAdd(type) {
    if (type === 'js') {
        const name = prompt('输入预设名称');
        if (!name) return;
        const desc = prompt('输入描述（可选）') || '';
        showTextEditorModal('输入脚本内容', 'return name;', '输入脚本内容', function (content) {
            addPreset(type, { name: name, description: desc, content: content });
            saveFullStateToDB();
            openPresetManager('js');
            setStatusMessage('➕ 已添加新预设: ' + name, 'success');
        });
    } else {
        const name = prompt('输入预设名称');
        if (!name) return;
        const desc = prompt('输入描述（可选）') || '';
        const regex = prompt('输入正则表达式');
        if (regex === null) return;
        const replacement = prompt('输入替换文本', '');
        if (replacement !== null) {
            addPreset(type, { name: name, description: desc, regex: regex, replacement: replacement });
            saveFullStateToDB();
            renderPresetManager('regex');
            setStatusMessage('➕ 已添加新正则预设: ' + name, 'success');
        }
    }
}

function handlePresetExport(type) {
    const presets = type === 'js' ? State.jsPresets : State.regexPresets;
    const filename = type === 'js' ? 'js_presets_backup.json' : 'regex_presets_backup.json';
    const blob = new Blob([JSON.stringify(presets, null, 2)], { type: 'application/json' });
    if (safeSaveAs(blob, filename)) {
        setStatusMessage(type === 'js' ? '📤 JS预设已导出' : '📤 正则预设已导出', 'success');
    }
}

function handlePresetImport(type) {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json';
    input.onchange = async function (e) {
        const file = e.target.files[0];
        if (!file) return;
        try {
            const text = await file.text();
            const imported = JSON.parse(text);
            const valid = type === 'js' ? validateImportedPresets(imported, 'js') : validateImportedPresets(imported, 'regex');
            if (!valid) {
                alert(type === 'js'
                    ? 'JSON格式不正确或预设结构不完整，应为一个包含 name/content 的对象数组'
                    : 'JSON格式不正确或预设结构不完整，应为一个包含 name/regex/replacement 的对象数组');
                return;
            }
            importPresets(type, imported);
            saveFullStateToDB();
            renderPresetManager(type);
            setStatusMessage(type === 'js' ? '📂 已导入 ' + imported.length + ' 个JS预设' : '📂 已导入 ' + imported.length + ' 个正则预设', 'success');
            alert('已导入 ' + imported.length + ' 个预设。\n\n提示：如果导入的预设不包含默认预设，刷新页面后默认预设会自动补回。如需完全替换，请先删除对应默认预设或使用"重置为默认"后再调整。');
        } catch (err) {
            alert('解析JSON失败: ' + err.message);
        }
    };
    input.click();
}

function handlePresetReset(type) {
    const confirmMessage = type === 'js'
        ? '确定要重置所有JS预设为默认吗？您自定义的预设将丢失。'
        : '确定要重置所有正则预设为默认吗？您自定义的预设将丢失。';
    if (!confirm(confirmMessage)) return;
    resetPresetsToDefault(type);
    saveFullStateToDB();
    renderPresetManager(type);
    setStatusMessage(type === 'js' ? '🔄 JS预设已重置为默认' : '🔄 正则预设已重置为默认', 'success');
}

function bindPresetEvents(type) {
    ensureModalRefs();
    if (!domRefs.modalBody) return;

    const applyButtons = domRefs.modalBody.querySelectorAll('.apply-preset');
    for (let i = 0; i < applyButtons.length; i++) {
        applyButtons[i].addEventListener('click', function () {
            const index = parseInt(this.dataset.index, 10);
            handlePresetApply(type, index);
        });
    }

    const deleteButtons = domRefs.modalBody.querySelectorAll('.delete-preset');
    for (let i = 0; i < deleteButtons.length; i++) {
        deleteButtons[i].addEventListener('click', function () {
            const index = parseInt(this.dataset.index, 10);
            handlePresetDelete(type, index);
        });
    }

    const editButtons = domRefs.modalBody.querySelectorAll('.edit-preset');
    for (let i = 0; i < editButtons.length; i++) {
        editButtons[i].addEventListener('click', function () {
            const index = parseInt(this.dataset.index, 10);
            handlePresetEdit(type, index);
        });
    }

    if (type === 'js') {
        const addBtn = document.getElementById('addJsPresetBtn');
        const exportBtn = document.getElementById('exportJsPresetsBtn');
        const importBtn = document.getElementById('importJsPresetsBtn');
        const resetBtn = document.getElementById('resetJsDefaultBtn');
        if (addBtn) addBtn.addEventListener('click', function () { handlePresetAdd('js'); });
        if (exportBtn) exportBtn.addEventListener('click', function () { handlePresetExport('js'); });
        if (importBtn) importBtn.addEventListener('click', function () { handlePresetImport('js'); });
        if (resetBtn) resetBtn.addEventListener('click', function () { handlePresetReset('js'); });
    } else {
        const addBtn = document.getElementById('addRegexPresetBtn');
        const exportBtn = document.getElementById('exportRegexPresetsBtn');
        const importBtn = document.getElementById('importRegexPresetsBtn');
        const resetBtn = document.getElementById('resetRegexDefaultBtn');
        if (addBtn) addBtn.addEventListener('click', function () { handlePresetAdd('regex'); });
        if (exportBtn) exportBtn.addEventListener('click', function () { handlePresetExport('regex'); });
        if (importBtn) importBtn.addEventListener('click', function () { handlePresetImport('regex'); });
        if (resetBtn) resetBtn.addEventListener('click', function () { handlePresetReset('regex'); });
    }
}

// ============================================================
// Section 7: 多行编辑器
// ============================================================

export function showTextEditorModal(title, initialValue, placeholder, onSave) {
    ensureModalRefs();
    if (domRefs.modalTitle) domRefs.modalTitle.textContent = title;
    if (domRefs.modalBody) {
        domRefs.modalBody.innerHTML = '<div style="display:flex; flex-direction:column; gap:10px; height:100%;">' +
            '<textarea id="textEditorArea" style="flex:1; width:100%; min-height:280px; font-family:monospace; font-size:14px; border-radius:8px; padding:10px;" placeholder="' + escapeHtml(placeholder || '', true) + '"></textarea>' +
            '<div style="display:flex; gap:10px; justify-content:flex-end; flex-shrink:0;">' +
            '<button id="textEditorCancelBtn" type="button" class="btn small">取消</button>' +
            '<button id="textEditorSaveBtn" type="button" class="btn primary small">保存</button>' +
            '</div>' +
            '</div>';
        const area = document.getElementById('textEditorArea');
        if (area) area.value = initialValue || '';
        const cancelBtn = document.getElementById('textEditorCancelBtn');
        const saveBtn = document.getElementById('textEditorSaveBtn');
        if (cancelBtn) cancelBtn.addEventListener('click', closeModal);
        if (saveBtn) {
            saveBtn.addEventListener('click', function () {
                const areaEl = document.getElementById('textEditorArea');
                const value = areaEl ? areaEl.value : '';
                closeModal();
                if (typeof onSave === 'function') onSave(value);
            });
        }
    }
    currentModalType = 'textEditor';
    loadModalPosition('textEditor');
    if (domRefs.globalModal) domRefs.globalModal.classList.add('active');
    document.body.style.overflow = 'hidden';
}

// ============================================================
// Section 8: 主题 + 初始化
// ============================================================

export function applyTheme(theme) {
    document.body.className = '';
    document.body.classList.add('theme-' + theme);
    State.theme = theme;
    saveFullStateToDB();
    const dots = document.querySelectorAll('.theme-dot');
    for (let i = 0; i < dots.length; i++) {
        if (dots[i].dataset.theme === theme) {
            dots[i].classList.add('active');
        } else {
            dots[i].classList.remove('active');
        }
    }
}

// ------------------------------------------------------------
// 私有：文件选择处理（含追加去重 + 清理旧缓存 + 状态消息 + 追加置脏）
// ------------------------------------------------------------
async function handleFileSelectionInternal(files, append) {
    const result = handleFileSelection(files, append);

    // 追加文件后：新增文件进入映射时使用原始文件名（未套用规则），
    // 必须置脏，确保导出/预览前会提示"是否先应用当前规则"。
    if (append && result.loadedCount > 0 && State.currentMode !== 'manual') {
        State.parametersDirty = true;
    }

    if (!isDatabaseDisabled()) {
        try {
            await dbClearStore(STORE_FILES);
        } catch (e) {
            console.warn('旧文件缓存清理失败（忽略，继续运行）', e);
        }
    }

    renderTable();
    updateSrcFileCount();
    updateDirtyIndicator();

    const baseMessage = append
        ? '📂 已追加 ' + result.loadedCount + ' 个文件' + (result.duplicateCount > 0 ? '，跳过 ' + result.duplicateCount + ' 个重复文件' : '')
        : '📂 已加载 ' + result.loadedCount + ' 个文件';
    let finalMessage = baseMessage + ' (仅限当前会话)';

    if (append && result.loadedCount > 0 && State.currentMode !== 'manual') {
        finalMessage += ' · 请点击"应用当前规则到全部"以对新增文件生效';
    }

    if (result.totalCount > FILE_COUNT_WARN_THRESHOLD) {
        setStatusMessage(finalMessage + ' · ⚠️ 共 ' + result.totalCount + ' 个文件，操作可能较慢，建议分批处理', 'warning');
    } else {
        setStatusMessage(finalMessage, result.duplicateCount > 0 ? 'warning' : 'success');
    }
    saveFullStateToDB();
}

// ------------------------------------------------------------
// 私有：应用规则
// ------------------------------------------------------------
function handleApplyRule() {
    const result = applyRuleToAll({ silent: false });
    if (!result.success) {
        if (result.message) alert('应用规则失败: ' + result.message);
        setStatusMessage('❌ 应用失败: ' + result.message, 'error');
        return;
    }
    State.renameMapping = result.newMapping;
    State.parametersDirty = false;
    renderTable();
    updateApplyButtonState();
    updateDirtyIndicator();

    const duplicates = detectDuplicateFilenames(State.renameMapping, State.preserveStructure);
    if (duplicates.length > 0) {
        setStatusMessage('⚠️ 规则已应用，但检测到 ' + duplicates.length + ' 个重复文件名，导出时请启用"覆盖同名"或调整规则', 'warning');
    } else {
        setStatusMessage('✅ 规则应用成功，已更新 ' + result.newMapping.length + ' 个文件名 (' + State.currentMode + '模式)', 'success');
    }
    saveFullStateToDB();
}

// ------------------------------------------------------------
// 私有：ZIP 导出
// ------------------------------------------------------------
async function handleExportZipClick() {
    if (!State.renameMapping.length) {
        alert('没有文件可导出，请先选择源文件。');
        return;
    }
    if (State.isBusy) {
        alert('操作进行中，请稍候。');
        return;
    }
    if (typeof JSZip === 'undefined') {
        alert('JSZip库加载失败，无法创建ZIP包。请检查网络连接并刷新页面。');
        return;
    }
    if (!ensureRulesAppliedBeforeAction()) return;

    const result = await exportZip({ setBusyState: setBusyState, setStatusMessage: setStatusMessage });
    if (result.success) {
        setStatusMessage('🎉 ZIP导出成功！成功 ' + result.successCount + ' 个，跳过 ' + result.skippedCount + ' 个', 'success');
    } else if (!result.aborted) {
        alert(result.error);
        setStatusMessage('❌ ' + result.error, 'error');
    }
}

// ------------------------------------------------------------
// 私有：文件夹导出
// ------------------------------------------------------------
async function handleExportFolderClick() {
    if (!State.renameMapping.length) {
        alert('没有文件可导出，请先选择源文件。');
        return;
    }
    if (State.isBusy) {
        alert('操作进行中，请稍候。');
        return;
    }
    if (!window.showDirectoryPicker) {
        alert('当前浏览器不支持直接导出到本地文件夹。请使用最新版 Chrome/Edge，或使用 ZIP 导出功能。');
        return;
    }
    if (!ensureRulesAppliedBeforeAction()) return;

    const result = await exportToLocalFolder({ setBusyState: setBusyState, setStatusMessage: setStatusMessage });
    if (result.success) {
        setStatusMessage('🎉 导出完成！成功写入 ' + result.successCount + ' 个文件，跳过 ' + result.skippedCount + ' 个。', 'success');
    } else if (result.aborted) {
        setStatusMessage('⏹️ 已取消导出。', 'info');
    } else {
        alert(result.error);
        setStatusMessage('❌ ' + result.error, 'error');
    }
}

// ------------------------------------------------------------
// 私有：导入映射
// ------------------------------------------------------------
async function handleImportMappingClick() {
    if (State.isBusy) return;
    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = '.txt,.csv,.xlsx,.xls';
    fileInput.onchange = async function (e) {
        const file = e.target.files[0];
        if (!file) return;
        const result = await importMappingFromFile(file);
        if (result.error) {
            alert(result.error);
            return;
        }
        renderTable();
        const suffix = result.updatedCount === 0 ? ' (未匹配到任何文件，请检查映射表中的原始主体/路径)' : '';
        setStatusMessage('📥 映射更新了 ' + result.updatedCount + ' 条记录' + suffix, result.updatedCount > 0 ? 'success' : 'warning');
        saveFullStateToDB();
    };
    fileInput.click();
}

// ------------------------------------------------------------
// 私有：粘贴映射文本
// ------------------------------------------------------------
function handlePasteMappingClick() {
    if (State.isBusy) return;
    showTextEditorModal('粘贴映射文本', '', '每行格式：原始主体=新主体 或 相对路径|原始主体=新主体', function (text) {
        if (text && text.trim() !== '') {
            const result = applyMappingFromText(text);
            renderTable();
            const suffix = result.updatedCount === 0 ? ' (未匹配任何文件，请检查格式：原始主体=新主体 或 路径|原始主体=新主体)' : '';
            setStatusMessage('📥 文本映射更新了 ' + result.updatedCount + ' 条记录' + suffix, result.updatedCount > 0 ? 'success' : 'warning');
            saveFullStateToDB();
        }
    });
}

// ------------------------------------------------------------
// 私有：导出映射
// ------------------------------------------------------------
function handleExportMappingClick() {
    if (State.isBusy) return;
    if (!State.renameMapping.length) {
        alert('没有映射数据可导出，请先选择源文件。');
        return;
    }
    const format = prompt('请选择导出格式，输入数字：\n1. XLSX (Excel)\n2. CSV (逗号分隔)\n3. TXT (纯文本)', '1');
    if (format === null) return;
    let result;
    if (format === '1') {
        result = exportFullMapping('xlsx');
    } else if (format === '2') {
        result = exportFullMapping('csv');
    } else if (format === '3') {
        result = exportFullMapping('txt');
    } else {
        alert('无效的选择，请输入 1、2 或 3');
        return;
    }
    if (!result.success) {
        alert(result.error);
        return;
    }
    setStatusMessage('📤 已导出全部映射 (共 ' + result.count + ' 条)', 'success');
}

// ------------------------------------------------------------
// 私有：清空所有文件
// ------------------------------------------------------------
function handleClearFilesClick() {
    if (State.isBusy) {
        alert('操作进行中，请稍候。');
        return;
    }
    if (State.renameMapping.length === 0) return;
    if (!confirm('确定清空所有已选文件吗？此操作不可恢复。')) return;
    clearAllFiles();
    renderTable();
    updateSrcFileCount();
    updateDirtyIndicator();
    if (!isDatabaseDisabled()) {
        dbClearStore(STORE_FILES).catch(function () { /* noop */ });
    }
    setStatusMessage('🗑️ 已清空所有文件', 'success');
    saveFullStateToDB();
}

// ------------------------------------------------------------
// 私有：重置所有设置
// ------------------------------------------------------------
async function handleGlobalResetClick() {
    if (State.isBusy) {
        alert('操作进行中，请稍候。');
        return;
    }
    if (!confirm('⚠️ 重置将清除所有本地数据和缓存，包括设置、预设和文件缓存。确定继续吗？')) return;
    const ok = await resetAllData();
    if (ok) {
        location.reload();
    }
}

// ------------------------------------------------------------
// 私有：文件选择入口
// ------------------------------------------------------------
function handleSelectSourceFolderClick() {
    if (State.isBusy) return;
    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.webkitdirectory = true;
    fileInput.multiple = true;
    fileInput.onchange = function (e) {
        if (e.target.files.length > 0) {
            handleFileSelectionInternal(Array.from(e.target.files), false);
        }
    };
    fileInput.click();
}

function handleSelectFilesClick() {
    if (State.isBusy) return;
    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.multiple = true;
    fileInput.onchange = function (e) {
        if (e.target.files.length > 0) {
            handleFileSelectionInternal(Array.from(e.target.files), false);
        }
    };
    fileInput.click();
}

function handleAppendFilesClick() {
    if (State.isBusy) return;
    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.multiple = true;
    fileInput.onchange = function (e) {
        if (e.target.files.length > 0) {
            handleFileSelectionInternal(Array.from(e.target.files), true);
        }
    };
    fileInput.click();
}

// ------------------------------------------------------------
// 公共：initUI
// ------------------------------------------------------------
export function initUI() {
    ensureModalRefs();

    // 1. 同步 checkbox 与 radio 初值
    const overwriteCheckbox = document.getElementById('overwriteCheckbox');
    const preserveStructureCheckbox = document.getElementById('preserveStructureCheckbox');
    if (overwriteCheckbox) overwriteCheckbox.checked = State.overwrite;
    if (preserveStructureCheckbox) preserveStructureCheckbox.checked = State.preserveStructure;

    const modeRadio = document.querySelector('input[name="renameMode"][value="' + State.currentMode + '"]');
    if (modeRadio) {
        modeRadio.checked = true;
    } else {
        const defaultRadio = document.querySelector('input[name="renameMode"][value="prefix"]');
        if (defaultRadio) defaultRadio.checked = true;
        State.currentMode = 'prefix';
    }

    // 2. 应用主题（不触发保存，通过 applyTheme 会调用 save，但首次是恢复不是修改，行为与原代码一致）
    applyTheme(State.theme);

    // 3. 初始渲染
    renderTable();
    updateSrcFileCount();
    updateParamArea(false);
    updateDirtyIndicator();

    // 4. 文件夹导出按钮显示
    if (window.showDirectoryPicker) {
        const exportFolderBtn = document.getElementById('exportFolderBtn');
        if (exportFolderBtn) exportFolderBtn.style.display = 'inline-flex';
    }

    // 5. 绑定顶层按钮
    const selectSourceBtn = document.getElementById('selectSourceBtn');
    const selectFilesBtn = document.getElementById('selectFilesBtn');
    const appendFilesBtn = document.getElementById('appendFilesBtn');
    const clearFilesBtn = document.getElementById('clearFilesBtn');
    const applyRuleBtn = document.getElementById('applyRuleBtn');
    const previewRenameBtn = document.getElementById('previewRenameBtn');
    const startRenameBtn = document.getElementById('startRenameBtn');
    const exportFolderBtn = document.getElementById('exportFolderBtn');
    const importMappingBtn = document.getElementById('importMappingBtn');
    const pasteMappingBtn = document.getElementById('pasteMappingBtn');
    const exportMappingTemplateBtn = document.getElementById('exportMappingTemplateBtn');
    const globalResetBtn = document.getElementById('globalResetBtn');
    const closeGlobalModalBtn = document.getElementById('closeGlobalModalBtn');

    if (selectSourceBtn) selectSourceBtn.addEventListener('click', handleSelectSourceFolderClick);
    if (selectFilesBtn) selectFilesBtn.addEventListener('click', handleSelectFilesClick);
    if (appendFilesBtn) appendFilesBtn.addEventListener('click', handleAppendFilesClick);
    if (clearFilesBtn) clearFilesBtn.addEventListener('click', handleClearFilesClick);
    if (applyRuleBtn) applyRuleBtn.addEventListener('click', handleApplyRule);
    if (previewRenameBtn) previewRenameBtn.addEventListener('click', showPreviewModal);
    if (startRenameBtn) startRenameBtn.addEventListener('click', handleExportZipClick);
    if (exportFolderBtn) exportFolderBtn.addEventListener('click', handleExportFolderClick);
    if (importMappingBtn) importMappingBtn.addEventListener('click', handleImportMappingClick);
    if (pasteMappingBtn) pasteMappingBtn.addEventListener('click', handlePasteMappingClick);
    if (exportMappingTemplateBtn) exportMappingTemplateBtn.addEventListener('click', handleExportMappingClick);
    if (globalResetBtn) globalResetBtn.addEventListener('click', handleGlobalResetClick);
    if (closeGlobalModalBtn) closeGlobalModalBtn.addEventListener('click', closeModal);

    if (domRefs.globalModal) {
        domRefs.globalModal.addEventListener('click', function (e) {
            if (e.target === domRefs.globalModal) {
                closeModal();
            }
        });
    }

    // 6. 重命名模式 radio
    const renameModeRadios = document.querySelectorAll('input[name="renameMode"]');
    for (let i = 0; i < renameModeRadios.length; i++) {
        renameModeRadios[i].addEventListener('change', function () {
            if (State.isBusy) return;
            State.parametersDirty = true;
            updateParamArea(false);
            updateDirtyIndicator();
        });
    }

    // 7. 复选框
    if (overwriteCheckbox) {
        overwriteCheckbox.addEventListener('change', function (e) {
            State.overwrite = e.target.checked;
            saveFullStateToDB();
        });
    }
    if (preserveStructureCheckbox) {
        preserveStructureCheckbox.addEventListener('change', function (e) {
            State.preserveStructure = e.target.checked;
            saveFullStateToDB();
        });
    }

    // 8. 主题切换
    const themeDots = document.querySelectorAll('.theme-dot');
    for (let i = 0; i < themeDots.length; i++) {
        themeDots[i].addEventListener('click', function (e) {
            const theme = e.currentTarget.dataset.theme;
            if (theme) {
                applyTheme(theme);
            }
        });
    }

    // 9. 键盘快捷键
    document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape' && domRefs.globalModal && domRefs.globalModal.classList.contains('active')) {
            closeModal();
        }
    });

    // 10. 列宽与模态框拖拽
    initColumnResizing();
    initModalDragResize();

    // 11. 库检测
    const missingLibs = checkLibrariesAndDisableButtons();
    if (missingLibs.length === 0) {
        setStatusMessage('✅ 就绪 · 设置已持久化 | 支持直接保存到本地文件夹 | 表头可拖拽调节列宽', 'success');
    }
}