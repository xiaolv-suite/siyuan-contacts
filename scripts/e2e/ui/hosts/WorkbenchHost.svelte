<script lang="ts">
    /**
     * 回归 harness 专用宿主：生产 Workbench 从 CONTACTS_CONTEXT_KEY 读取
     * ContactsPluginContext（753317d 起不再接受 facade prop）。旧用例仍把
     * facade 写在 props 里，这里只负责把它注入 context，其余 props 原样透传，
     * 产品组件本身不做任何测试分支。
     */
    import { setContext } from "svelte";
    import Workbench from "../../../../src/components/Workbench.svelte";
    import { CONTACTS_CONTEXT_KEY } from "../../../../src/core/context";
    import zhCNMessages from "../../../../public/i18n/zh-CN.json";
    import type { ContactsSettings } from "../../../../src/domain/model";
    import type { ViewPreferences } from "../../../../src/domain/preferences";
    import type { WorkbenchView } from "../../../../src/types";

    let {
        facade,
        settings,
        preferences,
        initialView,
        isMobile,
        onPreferencesUpdated,
        onOpenPersonDoc,
        hostCloseChannel,
    }: {
        /** 夹具按用例需要实现契约的一个子集，类型由各回归用例自身约束。 */
        facade: Record<string, any>;
        settings: ContactsSettings;
        preferences: ViewPreferences;
        initialView?: WorkbenchView;
        isMobile: boolean;
        onPreferencesUpdated: (preferences: ViewPreferences) => void;
        onOpenPersonDoc: (docId: string) => void;
        hostCloseChannel?: { request?: (close: () => void) => void };
    } = $props();

    if (!facade.i18n || Object.keys(facade.i18n).length === 0) {
        facade.i18n = zhCNMessages;
    }
    setContext(CONTACTS_CONTEXT_KEY, facade);
</script>

<Workbench {settings} {preferences} {initialView} {isMobile} {onPreferencesUpdated} {onOpenPersonDoc} {hostCloseChannel} />
