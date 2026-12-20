/**
 * 编辑器右键菜单文案（CT-02）：label 统一接受 i18n 参数，不在菜单回调里硬编码中文。
 */
import { translateText } from "../domain/translation";

type Messages = Readonly<Record<string, string>> | undefined;

export interface ContactMenuLabels {
    captureFromNote: string;
    recordInteraction: string;
    recognizeSelection: (charCount: number) => string;
    recognizeDocument: string;
}

export function contactMenuLabels(i18n?: Messages): ContactMenuLabels {
    return {
        captureFromNote: translateText(i18n, "captureFromNote", "小驴人脉：捕获本文人员"),
        recordInteraction: translateText(i18n, "menu.recordInteraction", "👥 小驴人脉：记一笔互动"),
        recognizeSelection: (charCount: number) => translateText(
            i18n,
            "menu.recognizeSelection",
            "小驴人脉：识别资料（选中文本，{count} 字）",
            { count: charCount },
        ),
        recognizeDocument: translateText(i18n, "menu.recognizeDocument", "小驴人脉：识别资料（整篇文档）"),
    };
}
