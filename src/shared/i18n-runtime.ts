/**
 * 非组件层（api / services / panels / bridge）统一的 i18n 取词入口（CT-02）。
 * - 插件入口 onload 时把宿主按当前语言加载的词典（public/i18n/*.json）注入运行时；
 * - 组件以外的模块经 t()/tError() 取词；词典缺失时回退到调用处的中文原文，保持既有行为；
 * - 错误文案约定 error-code → 词典键 `err.<code>`，英文/中文文案集中维护在两本词典中。
 */
import { translateText } from "../domain/translation";

type Messages = Readonly<Record<string, string>>;
let runtimeMessages: Messages | undefined;

export function configureContactsI18n(messages?: Messages | null): void {
    runtimeMessages = messages && typeof messages === "object" ? messages : undefined;
}

export function getContactsI18nMessages(): Messages | undefined {
    return runtimeMessages;
}

/** 取词：优先显式 messages，其次运行时词典，最后回退中文原文。 */
export function t(
    key: string,
    fallback: string,
    values: Record<string, string | number> = {},
    messages?: Messages,
): string {
    return translateText(messages ?? runtimeMessages, key, fallback, values);
}

/** error-code → 词典键映射：`err.<code>`。 */
export function errorI18nKey(code: string): string {
    return `err.${code}`;
}

/** 按稳定错误码取本地化文案；词典缺失对应键时回退中文原文。 */
export function tError(
    code: string,
    fallback: string,
    values: Record<string, string | number> = {},
    messages?: Messages,
): string {
    return t(errorI18nKey(code), fallback, values, messages);
}

export function isChineseText(value: string): boolean {
    return /[\u3400-\u9fff]/.test(value);
}
