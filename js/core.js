// filename: js/core.js
// ============================================================
// 基础层 · 常量 + State 单例 + 默认预设 + 纯工具函数
// 依赖：无（仅浏览器原生 API）
// ============================================================

export const APP_VERSION = '4.5.0';

export const DB_NAME = 'FileRenameAppDB';
export const DB_VERSION = 1;
export const STORE_SETTINGS = 'settings';
export const STORE_PRESETS = 'presets';
export const STORE_FILES = 'files_cache';

export const DEBOUNCE_DELAY = 300;
export const DB_OPEN_TIMEOUT = 5000;
export const FILE_COUNT_WARN_THRESHOLD = 500;
export const MAX_FILENAME_LENGTH = 255;
export const DEFAULT_COLUMN_WIDTHS = [22, 20, 10, 26, 22];
export const DEFAULT_THEME = 'ocean';
export const WINDOWS_RESERVED_PATTERN = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\..*)?$/i;
export const INVALID_FILENAME_PATTERN = /[\\/*?:"<>|\x00-\x1f]/;

// ============================================================
// 默认 JS 预设库
// ============================================================
export const defaultJsPresets = [
    { name: "移除所有空格", description: "将文件名中的所有空格替换为空", content: "return name.replace(/\\s+/g, '');" },
    { name: "空格转下划线", description: "将所有空格替换为下划线", content: "return name.replace(/\\s+/g, '_');" },
    { name: "全部小写", description: "将文件名转换为小写", content: "return name.toLowerCase();" },
    { name: "全部大写", description: "将文件名转换为大写", content: "return name.toUpperCase();" },
    { name: "首字母大写(单词)", description: "每个单词首字母大写", content: "return name.replace(/\\b\\w/g, char => char.toUpperCase());" },
    { name: "去除首尾空格", description: "移除文件名前后的空格", content: "return name.trim();" },
    { name: "替换中文字符为拼音首字母(示例)", description: "简单示例：将常见中文字替换为拼音首字母，请按需修改", content: "const map = {'你':'ni','好':'hao','世':'shi','界':'jie'}; return name.split('').map(c => map[c] || c).join('');" },
    { name: "添加序号前缀(从1开始)", description: "使用每次应用规则时重置的计数器添加3位序号前缀", content: "counter.value++;\nconst num = String(counter.value).padStart(3, '0');\nreturn num + '_' + name;" },
    { name: "删除所有数字", description: "移除文件名中的数字字符", content: "return name.replace(/\\d+/g, '');" },
    { name: "删除所有非字母数字字符", description: "仅保留字母和数字，其他字符移除", content: "return name.replace(/[^a-zA-Z0-9]/g, '');" },
    {
        name: "括号+数字+分隔符 → 第X章 标题",
        description: "将 (数字+分隔符) 或 (中文数字+分隔符) 转换为「第N章 标题」格式。",
        content: "function chineseToNumber(chn) {\n    const numMap = {'零':0,'一':1,'二':2,'三':3,'四':4,'五':5,'六':6,'七':7,'八':8,'九':9};\n    const unitMap = {'十':10,'百':100,'千':1000};\n    if (!chn) return 0;\n    if (numMap[chn] !== undefined) return numMap[chn];\n    let result = 0, temp = 0;\n    for (let i = 0; i < chn.length; i++) {\n        const ch = chn[i];\n        const num = numMap[ch];\n        const unit = unitMap[ch];\n        if (num !== undefined) temp = num;\n        else if (unit !== undefined) {\n            if (temp === 0 && unit === 10) temp = 1;\n            result += temp * unit;\n            temp = 0;\n        }\n    }\n    result += temp;\n    return result;\n}\nfunction convertChapter(name) {\n    const match = name.match(/^(.*?)[（(](?:(\\d+)|([零一二三四五六七八九十百千]+))([ .:：,，、])(.+?)[）)]/);\n    if (!match) return name;\n    let num, title;\n    if (match[2] !== undefined) { num = parseInt(match[2], 10); title = match[5]; }\n    else { num = chineseToNumber(match[3]); title = match[5]; }\n    if (isNaN(num) || (num === 0 && match[2] !== '0' && match[3] !== '零')) return name;\n    return `第${num}章 ${title}`;\n}\nreturn convertChapter(name);"
    },
    {
        name: "括号+数字+分隔符 →001格式",
        description: "从 (数字) 或 (中文数字) 中提取数字并填充为3位序号",
        content: "function chineseToNumber(chn) {\n    const numMap = {'零':0,'一':1,'二':2,'三':3,'四':4,'五':5,'六':6,'七':7,'八':8,'九':9};\n    const unitMap = {'十':10,'百':100,'千':1000};\n    if (!chn) return 0;\n    if (numMap[chn] !== undefined) return numMap[chn];\n    let result = 0, temp = 0;\n    for (let i = 0; i < chn.length; i++) {\n        const ch = chn[i];\n        const num = numMap[ch];\n        const unit = unitMap[ch];\n        if (num !== undefined) temp = num;\n        else if (unit !== undefined) {\n            if (temp === 0 && unit === 10) temp = 1;\n            result += temp * unit;\n            temp = 0;\n        }\n    }\n    result += temp;\n    return result;\n}\nfunction extractNumber(name) {\n    const match = name.match(/^(.*?)[（(](?:(\\d+)|([零一二三四五六七八九十百千]+))([.:：,，、])(.+?)[）)]/);\n    if (!match) return name;\n    let num;\n    if (match[2] !== undefined) num = parseInt(match[2], 10);\n    else num = chineseToNumber(match[3]);\n    if (isNaN(num)) return name;\n    return num.toString().padStart(3, '0');\n}\nreturn extractNumber(name);"
    }
];

// ============================================================
// 默认 正则 预设库
// ============================================================
export const defaultRegexPresets = [
    { name: "移除所有空格", description: "匹配所有空格并移除", regex: "\\s+", replacement: "" },
    { name: "空格转下划线", description: "将空格替换为下划线", regex: "\\s+", replacement: "_" },
    { name: "删除括号及内容", description: "删除中英文括号及其内部内容", regex: "[（(].*?[）)]", replacement: "" },
    { name: "提取纯中文", description: "删除所有非中文字符，仅保留中文", regex: "[^\u4e00-\u9fa5]", replacement: "" },
    { name: "删除文件序号前缀", description: "删除开头的数字序号加分隔符（如 01_、001-）", regex: "^\\d+[._\\-]", replacement: "" },
    { name: "删除首尾空格", description: "删除文件名前后的空白字符", regex: "^\\s+|\\s+$", replacement: "" }
];

// ============================================================
// State 单例（所有模块共享引用）
// ============================================================
export const State = {
    jsPresets: [],
    regexPresets: [],
    sourceFiles: [],
    renameMapping: [],
    currentMode: 'prefix',
    prefixVal: '',
    suffixVal: '',
    replaceOld: '',
    replaceNew: '',
    regexPattern: '',
    regexRepl: '',
    jsScriptContent: "return name.replace(/\\s+/g, '_').toLowerCase();",
    overwrite: false,
    preserveStructure: false,
    columnWidths: DEFAULT_COLUMN_WIDTHS.slice(),
    theme: DEFAULT_THEME,
    parametersDirty: false,
    isBusy: false,
    deletedDefaultPresets: { js: [], regex: [] },
    // UI 滚动位置持久化
    mainContentScrollTop: 0,
    tableWrapperScrollTop: 0
};

// ============================================================
// 纯工具函数
// ============================================================
export function escapeHtml(str, forAttribute) {
    if (typeof str !== 'string') { str = String(str); }
    let result = str.replace(/[&<>]/g, function (m) {
        if (m === '&') return '&amp;';
        if (m === '<') return '&lt;';
        if (m === '>') return '&gt;';
        return m;
    });
    if (forAttribute) {
        result = result.replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }
    return result;
}

export function isValidFilename(name) {
    if (!name || typeof name !== 'string') return false;
    const trimmed = name.trim();
    if (!trimmed) return false;
    if (INVALID_FILENAME_PATTERN.test(trimmed)) return false;
    if (trimmed.endsWith('.') || trimmed.endsWith(' ')) return false;
    return true;
}

export function validateFinalFilename(baseName, extension) {
    const fullName = (baseName || '') + (extension || '');
    if (!fullName || typeof fullName !== 'string') {
        return { valid: false, reason: '文件名为空' };
    }
    if (!baseName || !String(baseName).trim()) {
        return { valid: false, reason: '文件名主体为空' };
    }
    if (INVALID_FILENAME_PATTERN.test(fullName)) {
        return { valid: false, reason: '包含非法字符' };
    }
    if (fullName.endsWith('.') || fullName.endsWith(' ')) {
        return { valid: false, reason: '文件名不能以点或空格结尾' };
    }
    if (fullName.length > MAX_FILENAME_LENGTH) {
        return { valid: false, reason: '文件名过长（超过' + MAX_FILENAME_LENGTH + '字符）' };
    }
    if (WINDOWS_RESERVED_PATTERN.test(fullName)) {
        return { valid: false, reason: 'Windows保留文件名' };
    }
    return { valid: true };
}

export function safePathComponent(comp) {
    if (!comp) return '';
    let cleaned = String(comp).replace(/\.\./g, '').replace(/[\\/]/g, '');
    cleaned = cleaned.replace(/^\/+/, '').trim();
    if (WINDOWS_RESERVED_PATTERN.test(cleaned)) {
        cleaned = '_' + cleaned;
    }
    return cleaned;
}

export function getReplaceFunctionOrString(replacementStr) {
    if (typeof replacementStr !== 'string') return replacementStr;
    const trimmed = replacementStr.trim();
    if (!trimmed) return replacementStr;
    const looksLikeFunction = /^(match\s*=>|\(\s*match\s*\)\s*=>|function\s*\(|\(\s*[a-zA-Z_$][\w$]*\s*(,\s*[a-zA-Z_$][\w$]*\s*)*\)\s*=>|[a-zA-Z_$][\w$]*\s*=>)/.test(trimmed);
    if (looksLikeFunction) {
        try {
            const compiledFunction = new Function('return (' + trimmed + ')')();
            if (typeof compiledFunction === 'function') return compiledFunction;
        } catch (e) {
            console.warn('替换函数编译失败，退化为字符串替换', e);
        }
    }
    return replacementStr;
}

export function sanitizeScriptContent(scriptContent) {
    if (typeof scriptContent !== 'string') {
        throw new Error('脚本内容必须是字符串');
    }
    const dangerousPatterns = [
        { pattern: /\bdocument\b/, name: 'document' },
        { pattern: /\bwindow\b/, name: 'window' },
        { pattern: /\blocalStorage\b/, name: 'localStorage' },
        { pattern: /\bsessionStorage\b/, name: 'sessionStorage' },
        { pattern: /\bfetch\b/, name: 'fetch' },
        { pattern: /\bXMLHttpRequest\b/, name: 'XMLHttpRequest' },
        { pattern: /\beval\b/, name: 'eval' },
        { pattern: /\bFunction\b/, name: 'Function' },
        { pattern: /\bimportScripts\b/, name: 'importScripts' },
        { pattern: /\bWebSocket\b/, name: 'WebSocket' },
        { pattern: /\blocation\b/, name: 'location' },
        { pattern: /\bcookie\b/, name: 'cookie' },
        { pattern: /\bindexedDB\b/, name: 'indexedDB' }
    ];
    for (let i = 0; i < dangerousPatterns.length; i++) {
        const item = dangerousPatterns[i];
        if (item.pattern.test(scriptContent)) {
            throw new Error('脚本包含不安全的全局访问: ' + item.name + '。请移除相关代码后重试。');
        }
    }
    return scriptContent;
}

export function safeSaveAs(blob, filename) {
    if (typeof saveAs === 'undefined') {
        alert('文件保存库(FileSaver)未加载，无法保存文件。请检查网络连接并刷新页面后重试。');
        return false;
    }
    try {
        saveAs(blob, filename);
        return true;
    } catch (e) {
        alert('保存文件失败: ' + e.message);
        return false;
    }
}

export function detectDuplicateFilenames(mapping, preserveStructure) {
    const seen = new Map();
    const duplicates = [];
    for (let i = 0; i < mapping.length; i++) {
        const item = mapping[i];
        const fullName = item.newBase + item.ext;
        let key;
        if (preserveStructure) {
            const dirParts = (item.dirPath || '').replace(/\\/g, '/').split('/').filter(function (part) { return part.length > 0; }).map(safePathComponent);
            key = dirParts.concat([fullName]).join('/');
        } else {
            key = fullName;
        }
        if (seen.has(key)) {
            duplicates.push({ fullName: fullName, path: key });
        } else {
            seen.set(key, i);
        }
    }
    return duplicates;
}

export function debounce(func, wait) {
    let timeout;
    return function executedFunction(...args) {
        const later = () => {
            clearTimeout(timeout);
            func(...args);
        };
        clearTimeout(timeout);
        timeout = setTimeout(later, wait);
    };
}