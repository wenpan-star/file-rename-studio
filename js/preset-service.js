// filename: js/preset-service.js
// ============================================================
// 领域层 · 预设合并/迁移/删除标记/CRUD/导入校验
// 依赖：./core.js
// ============================================================

import {
    State,
    defaultJsPresets,
    defaultRegexPresets
} from './core.js';

// ------------------------------------------------------------
// 旧版内置预设迁移（window.__renameCounter → counter.value）
// ------------------------------------------------------------
export function migrateDefaultJsPresets(presets) {
    if (!Array.isArray(presets)) return presets;
    for (let i = 0; i < presets.length; i++) {
        const p = presets[i];
        if (p && p.name === '添加序号前缀(从1开始)' && typeof p.content === 'string' && p.content.indexOf('window.__renameCounter') !== -1) {
            p.content = "counter.value++;\nconst num = String(counter.value).padStart(3, '0');\nreturn num + '_' + name;";
        }
    }
    return presets;
}

// ------------------------------------------------------------
// 合并预设（供 storage.loadStateFromDB 注入）
// ------------------------------------------------------------
export function mergePresets(storeData, type) {
    const defaults = type === 'js' ? defaultJsPresets : defaultRegexPresets;
    const deletedList = type === 'js' ? State.deletedDefaultPresets.js : State.deletedDefaultPresets.regex;
    const deletedNames = new Set(deletedList);

    if (!Array.isArray(storeData)) {
        const defaultsCopy = JSON.parse(JSON.stringify(defaults));
        const filteredDefaults = [];
        for (let i = 0; i < defaultsCopy.length; i++) {
            if (!deletedNames.has(defaultsCopy[i].name)) {
                filteredDefaults.push(defaultsCopy[i]);
            }
        }
        return filteredDefaults;
    }

    let userPresets;
    if (type === 'js') {
        userPresets = migrateDefaultJsPresets(storeData.slice());
    } else {
        userPresets = storeData.slice();
    }

    const defaultsCopy = JSON.parse(JSON.stringify(defaults));
    const userNames = new Set(userPresets.map(function (p) { return p.name; }));

    for (let i = 0; i < defaultsCopy.length; i++) {
        if (!userNames.has(defaultsCopy[i].name) && !deletedNames.has(defaultsCopy[i].name)) {
            userPresets.push(defaultsCopy[i]);
        }
    }
    return userPresets;
}

// ------------------------------------------------------------
// 默认预设是否属于内置
// ------------------------------------------------------------
function isDefaultPreset(type, name) {
    if (type === 'js') {
        return defaultJsPresets.some(function (p) { return p.name === name; });
    }
    return defaultRegexPresets.some(function (p) { return p.name === name; });
}

function markDeleted(type, name) {
    if (type === 'js') {
        if (State.deletedDefaultPresets.js.indexOf(name) === -1) {
            State.deletedDefaultPresets.js.push(name);
        }
    } else {
        if (State.deletedDefaultPresets.regex.indexOf(name) === -1) {
            State.deletedDefaultPresets.regex.push(name);
        }
    }
}

function unmarkDeleted(type, name) {
    if (type === 'js') {
        const idx = State.deletedDefaultPresets.js.indexOf(name);
        if (idx !== -1) State.deletedDefaultPresets.js.splice(idx, 1);
    } else {
        const idx = State.deletedDefaultPresets.regex.indexOf(name);
        if (idx !== -1) State.deletedDefaultPresets.regex.splice(idx, 1);
    }
}

// ------------------------------------------------------------
// 默认预设改名跟踪
// ------------------------------------------------------------
export function markDefaultPresetRenamed(type, originalName, newName) {
    if (!originalName || originalName === newName) return;
    if (isDefaultPreset(type, originalName)) {
        markDeleted(type, originalName);
    }
    if (newName && isDefaultPreset(type, newName)) {
        unmarkDeleted(type, newName);
    }
}

// ------------------------------------------------------------
// 导入预设结构校验
// ------------------------------------------------------------
export function validateImportedPresets(imported, type) {
    if (!Array.isArray(imported)) return false;
    for (let i = 0; i < imported.length; i++) {
        const item = imported[i];
        if (!item || typeof item !== 'object') return false;
        if (typeof item.name !== 'string') return false;
        if (type === 'js') {
            if (typeof item.content !== 'string') return false;
        } else {
            if (typeof item.regex !== 'string' || typeof item.replacement !== 'string') return false;
        }
    }
    return true;
}

// ------------------------------------------------------------
// CRUD
// ------------------------------------------------------------
export function addPreset(type, preset) {
    if (type === 'js') {
        State.jsPresets.push(preset);
        if (isDefaultPreset(type, preset.name)) {
            unmarkDeleted(type, preset.name);
        }
    } else {
        State.regexPresets.push(preset);
        if (isDefaultPreset(type, preset.name)) {
            unmarkDeleted(type, preset.name);
        }
    }
}

export function updatePreset(type, index, preset) {
    const list = type === 'js' ? State.jsPresets : State.regexPresets;
    const originalName = list[index] ? list[index].name : '';
    if (type === 'js') {
        State.jsPresets[index] = preset;
    } else {
        State.regexPresets[index] = preset;
    }
    markDefaultPresetRenamed(type, originalName, preset.name);
}

export function deletePreset(type, index) {
    const list = type === 'js' ? State.jsPresets : State.regexPresets;
    const preset = list[index];
    if (!preset) return;
    if (isDefaultPreset(type, preset.name)) {
        markDeleted(type, preset.name);
    }
    list.splice(index, 1);
}

export function resetPresetsToDefault(type) {
    if (type === 'js') {
        State.jsPresets = JSON.parse(JSON.stringify(defaultJsPresets));
        State.deletedDefaultPresets.js = [];
    } else {
        State.regexPresets = JSON.parse(JSON.stringify(defaultRegexPresets));
        State.deletedDefaultPresets.regex = [];
    }
}

export function importPresets(type, imported) {
    if (type === 'js') {
        State.jsPresets = imported;
    } else {
        State.regexPresets = imported;
    }
}