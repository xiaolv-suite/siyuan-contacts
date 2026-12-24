<script lang="ts">
    /**
     * 回归 harness 专用宿主：生产 OrgsView 从 CONTACTS_CONTEXT_KEY 读取
     * IOrgContext（含 openDoc/openDocMenu）。旧用例把 facade 写在 props 里，
     * 这里把它注入 context，其余 props 原样透传，产品组件不做测试分支。
     */
    import { setContext } from "svelte";
    import OrgsView from "../../../../src/components/org/OrgsView.svelte";
    import { CONTACTS_CONTEXT_KEY, type IOrgContext } from "../../../../src/core/context";
    import zhCNMessages from "../../../../public/i18n/zh-CN.json";

    let {
        facade,
        revision = 0,
        i18n = zhCNMessages,
        onOpenOrgManager,
        onCreateOrganization,
        onEditOrganization,
        onOpenPeople,
        onOpenGraphOrg,
        onOpenPerson,
    }: {
        facade: IOrgContext & { openDoc?: (docId: string) => void; openDocMenu?: (docId: string, event: MouseEvent) => void };
        revision?: number;
        i18n?: Readonly<Record<string, string>>;
        onOpenOrgManager: (docId?: string) => void;
        onCreateOrganization?: () => void;
        onEditOrganization?: (docId: string) => void;
        onOpenPeople?: (focus?: { itemIds?: readonly string[]; label?: string; workQuery?: string; memberDocIds?: readonly string[] }) => void;
        onOpenGraphOrg?: (orgDocId: string) => void;
        onOpenPerson?: (docId: string) => void;
    } = $props();

    setContext(CONTACTS_CONTEXT_KEY, facade);
</script>

<OrgsView {revision} {i18n} {onOpenOrgManager} {onCreateOrganization} {onEditOrganization} {onOpenPeople} {onOpenGraphOrg} {onOpenPerson} />
