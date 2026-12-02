// filename: js/rename-engine.js
// ============================================================
// 领域层 · 六种模式规则引擎（纯逻辑，返回结果对象，无 DOM 依赖）
// 依赖：./core.js
// ============================================================

import {
    State,
    sanitizeScriptContent,
    getReplaceFunctionOrString,
    validateFinalFilename
} from './core.js';

// ------------------------------------------------------------
// 编译当前模式的规则（一次性编译，循环外）
// ------------------------------------------------------------
function compileCurrentRule() {
    const context = {
        mode: State.currentMode,
        compiledRegex: null,
        regexReplacer: null,
        compiledJsFunction: null,
        jsCounter: null
    };

    if (context.mode === 'regex') {
        const pattern = State.regexPattern;
        if (!pattern) {
            throw new Error('正则表达式不能为空');
        }
        if (pattern.startsWith('/')) {
            const lastSlash = pattern.lastIndexOf('/');
            if (lastSlash > 0) {
                const flags = pattern.substring(lastSlash + 1);
                const body = pattern.substring(1, lastSlash);
                try {
                    context.compiledRegex = new RegExp(body, flags.includes('g') ? flags : flags + 'g');
                } catch (e) {
                    throw new Error('正则表达式错误: ' + e.message);
                }
            } else {
                throw new Error('正则表达式格式不正确，缺少结束 /');
            }
        } else {
            try {
                context.compiledRegex = new RegExp(pattern, 'g');
            } catch (e) {
                throw new Error('正则表达式错误: ' + e.message);
            }
        }
        context.regexReplacer = getReplaceFunctionOrString(State.regexRepl);
    } else if (context.mode === 'js') {
        sanitizeScriptContent(State.jsScriptContent);
        context.compiledJsFunction = new Function('name', 'index', 'counter', State.jsScriptContent);
        context.jsCounter = { value: 0 };
    }
    return context;
}

// ------------------------------------------------------------
// 对单个文件应用规则
// ------------------------------------------------------------
function applyRuleToSingleItem(item, context, index) {
    const originalName = item.originalBase;
    let result = originalName;
    switch (context.mode) {
        case 'prefix':
            result = State.prefixVal + originalName;
            break;
        case 'suffix':
            result = originalName + State.suffixVal;
            break;
        case 'replace':
            if (State.replaceOld === '') {
                result = originalName;
            } else {
                result = originalName.split(State.replaceOld).join(State.replaceNew);
            }
            break;
        case 'regex':
            result = originalName.replace(context.compiledRegex, context.regexReplacer);
            break;
        case 'js':
            result = context.compiledJsFunction(originalName, index, context.jsCounter);
            break;
        default:
            break;
    }
    return result;
}

// ------------------------------------------------------------
// 应用当前规则到全部（原子化：先全量计算 + 统一校验，通过后返回新映射）
// 返回 { success, newMapping, errors, message, type }
// 不修改 State，由调用方决定是否提交
// ------------------------------------------------------------
export function applyRuleToAll(options) {
    const silent = options && options.silent;

    if (!State.renameMapping.length) {
        return { success: false, newMapping: [], errors: ['请先选择源文件，才能应用重命名规则。'], message: '请先选择源文件', type: 'error', silent: silent };
    }
    if (State.currentMode === 'manual') {
        return { success: false, newMapping: [], errors: ['当前为手动映射模式，请直接双击表格单元格编辑文件名。'], message: '手动模式不可批量应用', type: 'error', silent: silent };
    }
    if (State.isBusy) {
        return { success: false, newMapping: [], errors: ['操作进行中，请稍候。'], message: '操作进行中', type: 'error', silent: silent };
    }

    try {
        const context = compileCurrentRule();
        const newMapping = [];
        const errors = [];

        for (let i = 0; i < State.renameMapping.length; i++) {
            const item = State.renameMapping[i];
            let result;
            try {
                result = applyRuleToSingleItem(item, context, i);
            } catch (e) {
                errors.push('文件 "' + item.fullName + '" 处理失败: ' + e.message);
                continue;
            }
            if (typeof result !== 'string') {
                errors.push('文件 "' + item.fullName + '" 生成结果不是字符串');
                continue;
            }
            const validation = validateFinalFilename(result, item.ext);
            if (!validation.valid) {
                errors.push('文件 "' + item.fullName + '" 生成的新文件名不合法: ' + validation.reason);
                continue;
            }
            newMapping.push({
                originalBase: item.originalBase,
                newBase: result,
                ext: item.ext,
                fullName: item.fullName,
                fileObj: item.fileObj,
                relativePath: item.relativePath,
                dirPath: item.dirPath
            });
        }

        if (errors.length > 0) {
            return { success: false, newMapping: [], errors: errors, message: '共 ' + errors.length + ' 个文件处理失败', type: 'error', silent: silent };
        }

        return {
            success: true,
            newMapping: newMapping,
            errors: [],
            message: '规则应用成功，已更新 ' + newMapping.length + ' 个文件名 (' + State.currentMode + '模式)',
            type: 'success',
            silent: silent
        };
    } catch (err) {
        return { success: false, newMapping: [], errors: [err.message], message: err.message, type: 'error', silent: silent };
    }
}

// ------------------------------------------------------------
// 脏标记判断（供 UI 在预览/导出前询问）
// ------------------------------------------------------------
export function shouldApplyBeforeAction() {
    if (State.parametersDirty && State.currentMode !== 'manual' && State.renameMapping.length > 0) {
        return { needsApply: true, message: '当前重命名参数尚未应用到映射表。\n\n点击"确定"：先应用当前规则再继续。\n点击"取消"：使用现有映射表继续。' };
    }
    return { needsApply: false, message: '' };
}

export function markParametersDirty() {
    State.parametersDirty = true;
}

// ------------------------------------------------------------
// 测试第一个文件的 JS 脚本（纯计算，返回结果）
// 返回 { success, original, result, error }
// ------------------------------------------------------------
export function testJsScriptForFirstFile() {
    if (!State.renameMapping.length) {
        return { success: false, original: '', result: '', error: '请先选择至少一个文件，以便用第一个文件名进行测试。' };
    }
    try {
        sanitizeScriptContent(State.jsScriptContent);
        const fn = new Function('name', 'index', 'counter', State.jsScriptContent);
        const testName = State.renameMapping[0].originalBase;
        const counter = { value: 0 };
        const result = fn(testName, 0, counter);
        return { success: true, original: testName, result: result, error: '' };
    } catch (e) {
        return { success: false, original: '', result: '', error: e.message };
    }
}