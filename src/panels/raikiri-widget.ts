import { registerRaikiriModuleSafely } from "../libs/ecosystem-bridge-kit";
import { translateText } from "../domain/translation";
import { getContactsI18nMessages } from "../shared/i18n-runtime";
import type { ContactsPluginFacade } from "../types";

type Messages = Readonly<Record<string, string>> | undefined;

export function resolveRaikiriI18n(facade: unknown, override?: Messages): Messages {
    const fromFacade = facade && typeof facade === "object" ? (facade as { i18n?: Messages }).i18n : undefined;
    return override ?? fromFacade ?? getContactsI18nMessages();
}

/** 雷切首页模块静态文案（全部接受 i18n 参数，缺词典时回退中文原文）。 */
export function raikiriHomeModuleInfo(i18n?: Messages) {
    const tr = (key: string, fallback: string, values?: Record<string, string | number>) =>
        translateText(i18n, key, fallback, values);
    return {
        title: tr("raikiriTitle", "人脉动态"),
        category: tr("raikiriCategory", "人脉"),
        description: tr("raikiriDescription", "近期生日与待跟进人脉"),
        sourceName: tr("raikiriSourceName", "小驴人脉"),
        notInitializedLabel: tr("raikiriNotInitialized", "工作空间未初始化"),
        todayBirthdayLabel: (count: number) => tr("raikiriTodayBirthday", "🎂 今日生日 ({count})", { count }),
        weekBirthdayLabel: (count: number) => tr("raikiriWeekBirthday", "🎉 本周生日 ({count})", { count }),
        followUpLabel: (count: number) => tr("raikiriFollowUps", "📌 待跟进事项 ({count})", { count }),
        overdueLabel: (count: number) => tr("raikiriOverdue", "⌛ 待问候/逾期 ({count})", { count }),
        allReadyLabel: tr("raikiriAllReady", "人脉交往一切就绪"),
        allReadyValue: tr("raikiriAllReadyValue", "近期无待办与生日"),
        noDataLabel: tr("raikiriNoData", "暂无数据"),
    };
}

export interface RaikiriDashboardLike {
    birthdays?: Array<{ bucket?: string; person?: { name?: string } }>;
    followUps?: Array<{ item?: { status?: string; title?: string }; person?: { name?: string } }>;
    actions?: Array<{ bucket?: string; person?: { name?: string } }>;
}

export interface RaikiriReadResult {
    title: string;
    items: Array<{ label: string; value?: string; command?: string }>;
}

/** 将仪表盘结果投影为雷切首页条目（纯函数，接受 i18n 参数便于中英文断言）。 */
export function buildRaikiriReadResult(i18n: Messages, data: RaikiriDashboardLike | null | undefined): RaikiriReadResult {
    const info = raikiriHomeModuleInfo(i18n);
    const items: RaikiriReadResult["items"] = [];
    const todayBdays = (data?.birthdays ?? []).filter((b) => b.bucket === "today");
    if (todayBdays.length > 0) {
        items.push({
            label: info.todayBirthdayLabel(todayBdays.length),
            value: todayBdays.map((b) => b.person?.name ?? "").filter(Boolean).join("、"),
            command: "contacts:open-people?sort=birthday",
        });
    }
    const weekBdays = (data?.birthdays ?? []).filter((b) => b.bucket === "week");
    if (weekBdays.length > 0) {
        items.push({
            label: info.weekBirthdayLabel(weekBdays.length),
            value: weekBdays.map((b) => b.person?.name ?? "").filter(Boolean).join("、"),
            command: "contacts:open-people?sort=birthday",
        });
    }
    const openFus = (data?.followUps ?? []).filter((f) => f.item?.status === "open");
    if (openFus.length > 0) {
        items.push({
            label: info.followUpLabel(openFus.length),
            value: openFus.slice(0, 3).map((f) => f.person?.name || f.item?.title || "").filter(Boolean).join("、"),
            command: "contacts:open-people?view=followups",
        });
    }
    const overdueItems = (data?.actions ?? []).filter((a) => a.bucket === "overdue");
    if (overdueItems.length > 0) {
        items.push({
            label: info.overdueLabel(overdueItems.length),
            value: overdueItems.slice(0, 3).map((a) => a.person?.name ?? "").filter(Boolean).join("、"),
            command: "contacts:open-people?filter=overdue",
        });
    }
    if (items.length === 0) {
        items.push({ label: info.allReadyLabel, value: info.allReadyValue });
    }
    return { title: info.title, items };
}

export function registerRaikiriWidget(facade: ContactsPluginFacade): () => void {
    // GH3：registerRaikiriModuleSafely 内部先协商雷切能力（homeModule.retired 不注册、
    // 同一 moduleId 只注册一次），因此新雷切退役后不再靠 catch 吞 HOME_SURFACE_RETIRED。
    const i18n = resolveRaikiriI18n(facade);
    const info = raikiriHomeModuleInfo(i18n);
    return registerRaikiriModuleSafely({
        moduleId: "contacts-upcoming",
        title: info.title,
        icon: "iconLvContacts",
        category: info.category,
        description: info.description,
        source: { pluginId: "siyuan-contacts", name: info.sourceName },
        read: async () => {
            if (!facade.settings) return { title: info.title, items: [{ label: info.notInitializedLabel }] };
            try {
                const data = await facade.loadDashboard({ birthdayWindowDays: 7 });
                return buildRaikiriReadResult(i18n, data as RaikiriDashboardLike);
            } catch {
                return { title: info.title, items: [{ label: info.noDataLabel }] };
            }
        },
        open: () => {
            facade.openWorkbench?.();
        },
    });
}
