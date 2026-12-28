import { mount, unmount, tick } from "svelte";
import PersonDetail from "../../../src/components/people/PersonDetail.svelte";
import { FIELD_SPECS } from "../../../src/domain/fields";
import zhCNMessages from "../../../public/i18n/zh-CN.json" with { type: "json" };

export async function runProfileCoreRegression({ test, assert, kernel, settings, person, fixture, until }) {
    await test("topic#195 ③ 完整档案核心化：默认只展示个人备注/联系方式/单位与职业/重要日期与最近交互，低频模块统一折叠进更多资料", async () => {
        const org = { docId: "20261017000000-core001", name: "核心测试单位" };
        const memberships = [{ id: "20261017000000-cmem01", orgDocId: org.docId, orgName: org.name, department: "合作部", title: "总监", status: "active", affiliationKind: "work", joinedOn: "2024-01-01", leftOn: "", archived: false, reachable: true, removed: false }];
        const personWithData = {
            ...person,
            birthday: "1990-05-18",
            isLunar: false,
            occupations: [{ kind: "job", name: "核心职业", level: "main", note: "" }],
        };
        const previousHandler = kernel.handler;
        kernel.handler = async (route) => {
            if (route === "/api/av/renderAttributeView") {
                return { view: {
                    columns: FIELD_SPECS.map((field) => ({ id: field.key, name: field.nameZh, type: field.type })),
                    rows: [{ id: personWithData.itemId, cells: [
                        { valueType: "block", value: { type: "block", keyID: "name", block: { id: personWithData.docId, content: personWithData.name } } },
                        { valueType: "date", value: { type: "date", keyID: "birthday", date: { content: new Date(1990, 4, 18).getTime(), isNotEmpty: true } } },
                        { valueType: "mSelect", value: { type: "mSelect", keyID: "group", mSelect: personWithData.group ? [{ content: personWithData.group }] : [] } },
                        { valueType: "mSelect", value: { type: "mSelect", keyID: "tags", mSelect: [] } },
                        { valueType: "relation", value: { type: "relation", keyID: "related", relation: { blockIDs: [] } } },
                    ] }] } };
            }
            if (route === "/api/query/sql") return [];
            return null;
        };
        const instance = mount(PersonDetail, { target: fixture, props: {
            i18n: zhCNMessages,
            initialTab: "records",
            settings,
            person: personWithData,
            onRecord: async () => {},
            onLoadInsights: async () => ({
                timeline: [
                    { eventId: "core-ev-1", localDate: "2026-12-20", type: "meeting", direction: "inbound", source: "manual", note: "核心最近互动一", groupSize: 1 },
                    { eventId: "core-ev-2", localDate: "2026-12-10", type: "call", direction: "outbound", source: "manual", note: "核心最近互动二", groupSize: 1 },
                ],
                coAttendance: [],
                totalEvents: 2,
            }),
            onLoadPersonNote: async () => "核心备注内容",
            onSavePersonNote: async (_docId, value) => value,
            onLoadOrgMemberships: async () => structuredClone(memberships),
            onLoadOrgCandidates: async () => [structuredClone(org)],
            onAddOrgMembership: async () => ({ fact: "verified", membership: null, projections: [] }),
            onLoadLightweightOrgs: async () => [],
            onSaveOccupations: async (_docId, items) => items,
            onLoadOrigin: async () => ({ personDocId: person.docId, metAt: "2023 行业峰会", introducedByDocId: "", preferences: "" }),
            onSaveOrigin: async (_docId, origin) => origin,
            onOpenPersonDoc() {}, onNavigate() {}, onChanged() {}, onDeleted() {}, onClose() {},
        } });
        try {
            await until(() => fixture.querySelector("#lvct-rec-more"), "完整档案核心区未渲染");
            await until(() => fixture.querySelector("#lvct-rec-career")?.textContent.includes("核心测试单位"), "核心单位与职业未渲染");
            await until(() => fixture.querySelector("#lvct-rec-note")?.textContent.includes("核心备注内容"), "核心个人备注未渲染");
            const more = fixture.querySelector("#lvct-rec-more");
            assert(more && !more.open, "更多资料必须默认折叠");
            assert(more.querySelector(":scope > summary")?.textContent.includes("更多资料"), "更多资料缺少统一折叠入口");
            const career = fixture.querySelector("#lvct-rec-career");
            const dates = fixture.querySelector("#lvct-rec-dates");
            assert(career?.textContent.includes("单位与职业") && career.querySelector("button") && career.textContent.includes("1 个单位"), "核心单位与职业模块缺失");
            assert(career.textContent.includes("核心职业"), "核心职业/技能专长未在核心区展示");
            assert(dates?.textContent.includes("重要日期与最近交互") && dates.textContent.includes("1990") && dates.textContent.includes("2023 行业峰会"), "核心重要日期（生日/初识）未展示");
            assert(dates.textContent.includes("核心最近互动一") && dates.textContent.includes("核心最近互动二"), "核心最近交互未展示");
            assert(dates.querySelector(".lvct-origin-section"), "初识溯源应位于核心重要日期模块内");
            assert(!fixture.querySelector("#lvct-rec-assets .lvct-origin-section"), "文档资产分组不应重复包含初识溯源");
            assert(!fixture.querySelector("#lvct-rec-identity .lvct-org-add-details") && !fixture.querySelector("#lvct-rec-identity")?.textContent.includes("核心测试单位"), "单位与组织不应重复留在低频身份分组");
            for (const key of ["identity", "memory", "social", "assets"]) {
                assert(more.querySelector(`#lvct-rec-${key}`), `低频分组 ${key} 应保留在更多资料内`);
            }
            // 点击核心锚点外的「偏好要点」应自动展开更多资料并定位对应分组
            const memoryAnchor = [...fixture.querySelectorAll(".lvct-detail__anchor-pill")].find((node) => node.textContent.includes("偏好要点"));
            assert(memoryAnchor, "偏好要点锚点未保留");
            memoryAnchor.click();
            await until(() => more.open && more.querySelector("#lvct-rec-memory")?.open, "锚点未展开更多资料与偏好要点分组");
            const moreSummary = more.querySelector(":scope > summary");
            moreSummary.click();
            await until(() => !more.open, "更多资料无法收起");
            moreSummary.click();
            await until(() => more.open, "更多资料无法再次展开");
            const recentAll = [...dates.querySelectorAll("button")].find((node) => node.textContent.includes("查看全部互动"));
            assert(recentAll, "缺少查看全部互动入口");
            recentAll.click();
            await until(() => fixture.querySelector("#lvct-detail-tab-activity")?.getAttribute("aria-selected") === "true", "查看全部互动未切到活动页");
        } finally { kernel.handler = previousHandler; await unmount(instance); }
    });
}
