import { mount, unmount, tick } from "svelte";
import AddPersonDialog from "../../../src/components/people/AddPersonDialog.svelte";
import PersonEditDialog from "../../../src/components/people/PersonEditDialog.svelte";
import PersonDetail from "../../../src/components/people/PersonDetail.svelte";
import { emptyDraft } from "../../../src/domain/person";
import { FIELD_SPECS } from "../../../src/domain/fields";
import zhCNMessages from "../../../public/i18n/zh-CN.json" with { type: "json" };
import { configureVcardKernel } from "./vcard-regression.js";

const NOTE_TEXT = "2023 年峰会认识，关注数字疗法；对花生严重过敏，喜欢浅烘手冲咖啡。";
const copy = (value) => structuredClone(value);
const extractTrigger = (root) => [...root.querySelectorAll("button")].find((node) => node.textContent.includes("从备注提炼要点（可选）"));
const rows = (root) => [...root.querySelectorAll(".lvct-note-extract__row")];
const checkbox = (root, text) => rows(root).find((row) => row.textContent.includes(text))?.querySelector('input[type="checkbox"]');
const confirmButton = (root) => root.querySelector(".lvct-note-extract__confirm");
const cancelButton = (root) => root.querySelector(".lvct-note-extract__cancel");
const successStatus = (root) => root.querySelector(".lvct-note-extract__done");

async function extractOnce(root, text) {
    const trigger = extractTrigger(root);
    if (!trigger) throw new Error("缺少「从备注提炼要点（可选）」入口");
    if (trigger.disabled) throw new Error("「从备注提炼要点（可选）」按钮不可用");
    trigger.click();
    await tick();
    void text;
}

export async function runNoteExtractRegression({ test, assert, settings, person, fixture, until, input, button, kernel }) {
    await test("topic#195 ④ 新建备注提炼：默认不勾选、取消零写入、只写入勾选项，创建失败重试不重复建档", async () => {
        const data = configureVcardKernel(kernel, settings);
        const state = { saveCalls: [], created: [], closed: 0, failOnce: false };
        const props = {
            settings,
            i18n: zhCNMessages,
            initial: { ...emptyDraft(), name: "提炼新建人物" },
            onLoadOrgCandidates: async () => [],
            onSaveExtended: async (created, details) => {
                state.saveCalls.push({ person: copy(created), details: copy(details) });
                if (state.failOnce) { state.failOnce = false; throw new Error("补充资料首次拒绝"); }
            },
            onCreated: (created) => { state.created.push(copy(created)); },
            onClose: () => { state.closed += 1; },
        };
        const instance = mount(AddPersonDialog, { target: fixture, props });
        try {
            await tick();
            const noteWrap = fixture.querySelector(".lvct-add-person__note");
            const noteInput = fixture.querySelector('textarea[maxlength="5000"]');
            assert(noteWrap && noteInput, "新建备注区未渲染");
            assert(extractTrigger(fixture)?.disabled, "备注为空时应禁用提炼入口");
            input(noteInput, "今天天气不错，吃了午饭");
            await tick();
            extractTrigger(fixture).click();
            await tick();
            assert(fixture.querySelector(".lvct-note-extract__empty"), "无候选时应给出未识别到要点的提示");
            assert(!fixture.querySelector(".lvct-note-extract__preview"), "无候选时不应显示预览区");
            assert(state.saveCalls.length === 0, "未创建前不应发生任何写入");

            input(noteInput, NOTE_TEXT);
            await tick();
            await extractOnce(fixture, NOTE_TEXT);
            const preview = fixture.querySelector(".lvct-note-extract__preview");
            assert(preview && rows(fixture).length === 2, "提炼未生成 2 条候选预览");
            assert(rows(fixture).every((row) => !row.querySelector('input[type="checkbox"]').checked), "候选不应默认勾选");
            assert(confirmButton(fixture).disabled, "未勾选时确认写入应禁用");
            cancelButton(fixture).click();
            await tick();
            assert(!fixture.querySelector(".lvct-note-extract__preview"), "取消提炼后预览未关闭");
            assert(state.saveCalls.length === 0 && state.created.length === 0, "取消提炼应零写入");

            await extractOnce(fixture, NOTE_TEXT);
            const taboo = checkbox(fixture, "花生严重过敏");
            const pref = checkbox(fixture, "浅烘手冲咖啡");
            assert(taboo && pref, "候选缺少忌口或偏好要点");
            taboo.click();
            await tick();
            assert(taboo.checked && !pref.checked, "仅应勾选选中的候选项");
            assert(confirmButton(fixture).textContent.includes("确认写入所选（1）") && !confirmButton(fixture).disabled, "确认按钮未反映勾选数量");
            confirmButton(fixture).click();
            await until(() => successStatus(fixture)?.textContent.includes("已选择 1 条要点"), "新建暂存要点未提示成功");
            assert(state.saveCalls.length === 0, "新建确认暂存阶段不应提前写入");
            state.failOnce = true;
            button("创建联系人").click();
            await until(() => fixture.querySelector(".lvct-form__error")?.textContent.includes("补充资料保存失败"), "新建补充资料首次失败未提示");
            assert(data.creates.length === 1 && state.saveCalls.length === 1, "首次新建应仅创建一次并尝试保存补充资料");
            assert(state.saveCalls[0].details.note === NOTE_TEXT, "备注原文不应被提炼改动");
            assert(state.saveCalls[0].details.noteFacts?.length === 1, "首次保存应仅携带勾选的 1 条要点");
            const savedFact = state.saveCalls[0].details.noteFacts[0];
            assert(savedFact.text.includes("花生严重过敏") && savedFact.category === "preference" && savedFact.isTaboo === true, "勾选要点内容或忌口标注错误");
            assert(state.saveCalls[0].details.orgMemberships.length === 0 && !state.saveCalls[0].details.phoneValues, "提炼不应自动写入其他字段");
            button("继续保存补充资料").click();
            await until(() => state.closed === 1 && state.created.length === 1, "重试继续保存补充资料未完成");
            assert(state.saveCalls.length === 2, "重试应补写补充资料");
            assert(state.saveCalls[1].details.noteFacts?.length === 1 && state.saveCalls[1].details.noteFacts[0].text === savedFact.text, "失败重试应携带同一份确认要点");
            assert(data.creates.length === 1 && state.created.length === 1, "补充资料失败重试不应重复创建人物");
        } finally {
            await unmount(instance);
        }

        // 修改备注后已暂存的要点作废，避免旧备注要点被写入新备注。
        const second = { saveCalls: [], created: [], closed: 0 };
        const secondProps = {
            ...props,
            initial: { ...emptyDraft(), name: "改备注清空暂存人物" },
            onSaveExtended: async (created, details) => { second.saveCalls.push({ person: copy(created), details: copy(details) }); },
            onCreated: (created) => { second.created.push(copy(created)); },
            onClose: () => { second.closed += 1; },
        };
        const secondInstance = mount(AddPersonDialog, { target: fixture, props: secondProps });
        try {
            await tick();
            const noteInput = fixture.querySelector('textarea[maxlength="5000"]');
            input(noteInput, NOTE_TEXT);
            await tick();
            await extractOnce(fixture, NOTE_TEXT);
            checkbox(fixture, "花生严重过敏").click();
            await tick();
            confirmButton(fixture).click();
            await until(() => successStatus(fixture)?.textContent.includes("已选择 1 条要点"), "改备注前暂存失败");
            input(noteInput, "改后的备注：喜欢浅烘手冲咖啡");
            await tick();
            assert(!successStatus(fixture), "修改备注后旧暂存要点未清空");
            button("创建联系人").click();
            await until(() => second.closed === 1 && second.saveCalls.length === 1, "改备注后新建未完成");
            assert(!second.saveCalls[0].details.noteFacts, "修改备注后不应继续携带旧备注的提炼要点");
            assert(second.saveCalls[0].details.note === "改后的备注：喜欢浅烘手冲咖啡", "备注新文本未正确保存");
        } finally {
            await unmount(secondInstance);
        }
    });

    await test("topic#195 ④ 编辑备注提炼：取消零写入、勾选后原子合并既有事实、保留并发写入且不覆盖其他事实", async () => {
        let storedNote = NOTE_TEXT;
        const storedFacts = [{ id: "fact-old-1", text: "毕业于清华大学", category: "background", date: "2026-01-01" }];
        const state = { updateCalls: [], saveNoteCalls: [], saved: 0, closed: 0 };
        const props = {
            settings,
            i18n: zhCNMessages,
            person,
            onLoadPersonNote: async () => storedNote,
            onSavePersonNote: async (_docId, note, expected) => { state.saveNoteCalls.push({ note, expected }); storedNote = note; return note; },
            onLoadPersonFacts: async () => copy(storedFacts),
            onUpdatePersonFacts: async (docId, mutator) => {
                assert(docId === person.docId, "提炼要点写到了其他人");
                state.updateCalls.push(docId);
                const next = await mutator(copy(storedFacts));
                storedFacts.splice(0, storedFacts.length, ...copy(next));
                return copy(next);
            },
            onLoadOrgMemberships: async () => [],
            onLoadOrgCandidates: async () => [],
            onAddOrgMembership: async () => ({ fact: "verified", membership: null, projections: [] }),
            onSaved: () => { state.saved += 1; },
            onClose: () => { state.closed += 1; },
        };
        const instance = mount(PersonEditDialog, { target: fixture, props });
        try {
            await until(() => fixture.querySelector(".lvct-person-edit__note textarea")?.value === NOTE_TEXT, "编辑资料未加载备注");
            const wrapper = fixture.querySelector(".lvct-person-edit__note-extract");
            assert(wrapper && wrapper.querySelector(".lvct-note-extract__trigger"), "编辑备注下方缺少从备注提炼入口");
            await extractOnce(fixture, NOTE_TEXT);
            assert(rows(fixture).length === 2 && rows(fixture).every((row) => !row.querySelector('input[type="checkbox"]').checked), "编辑备注候选默认状态错误");
            cancelButton(fixture).click();
            await tick();
            assert(!fixture.querySelector(".lvct-note-extract__preview"), "取消提炼未关闭预览");
            assert(state.updateCalls.length === 0 && state.saved === 0 && state.saveNoteCalls.length === 0, "取消提炼应零写入");
            assert(storedFacts.length === 1, "取消提炼改动了既有事实");

            await extractOnce(fixture, NOTE_TEXT);
            checkbox(fixture, "花生严重过敏").click();
            await tick();
            // 并发基线：用户确认前，另一处写入已追加了一条事实；原子更新必须保留它。
            storedFacts.push({ id: "fact-concurrent", text: "下个月计划去新加坡出差", category: "fact", date: "2026-12-29" });
            confirmButton(fixture).click();
            await until(() => successStatus(fixture)?.textContent.includes("已写入 1 条要点"), "编辑备注确认写入未成功");
            assert(state.updateCalls.length === 1, "确认后应调用一次原子更新");
            assert(storedFacts.length === 3, "合并后应保留既有与并发事实并仅新增 1 条");
            assert(storedFacts.some((fact) => fact.id === "fact-old-1" && fact.text === "毕业于清华大学"), "既有事实被覆盖");
            assert(storedFacts.some((fact) => fact.id === "fact-concurrent"), "并发写入的事实被覆盖");
            assert(storedFacts[0].text.includes("花生严重过敏") && storedFacts[0].isTaboo === true, "新要点未按确认内容写入");
            assert(!storedFacts.some((fact) => fact.text.includes("浅烘手冲咖啡")), "未勾选的候选项不应被写入");
            assert(state.saved >= 1, "写入要点后未通知刷新");
            assert(state.saveNoteCalls.length === 0, "提炼要点不应自动保存备注或其他字段");
        } finally {
            await unmount(instance);
        }
    });

    await test("topic#195 ④ 编辑备注提炼：写入失败保留勾选并可重试，丢失回执后重试不重复写入；写入中关闭守卫拦截", async () => {
        let storedNote = NOTE_TEXT;
        const storedFacts = [{ id: "fact-old-1", text: "毕业于清华大学", category: "background", date: "2026-01-01" }];
        let failMode = "write-then-throw";
        let gate = null;
        const state = { updateCalls: 0, saved: 0, closed: 0 };
        const hostCloseChannel = {};
        const props = {
            settings,
            i18n: zhCNMessages,
            person,
            hostCloseChannel,
            onLoadPersonNote: async () => storedNote,
            onSavePersonNote: async (_docId, note) => { storedNote = note; return note; },
            onLoadPersonFacts: async () => copy(storedFacts),
            onUpdatePersonFacts: async (_docId, mutator) => {
                state.updateCalls += 1;
                if (gate) {
                    await gate.promise;
                }
                const next = await mutator(copy(storedFacts));
                storedFacts.splice(0, storedFacts.length, ...copy(next));
                if (failMode === "write-then-throw") {
                    failMode = "ok";
                    throw new Error("写入回执丢失模拟");
                }
                return copy(next);
            },
            onLoadOrgMemberships: async () => [],
            onLoadOrgCandidates: async () => [],
            onAddOrgMembership: async () => ({ fact: "verified", membership: null, projections: [] }),
            onSaved: () => { state.saved += 1; },
            onClose: () => { state.closed += 1; },
        };
        const instance = mount(PersonEditDialog, { target: fixture, props });
        try {
            await until(() => fixture.querySelector(".lvct-person-edit__note textarea")?.value === NOTE_TEXT, "失败重试用例未加载备注");
            await extractOnce(fixture, NOTE_TEXT);
            checkbox(fixture, "花生严重过敏").click();
            await tick();
            confirmButton(fixture).click();
            await until(() => fixture.querySelector(".lvct-note-extract__error")?.textContent.includes("写入要点失败"), "写入失败未显示错误");
            assert(rows(fixture).length === 2 && checkbox(fixture, "花生严重过敏").checked, "失败后应保留候选与已勾选状态");
            assert(confirmButton(fixture).textContent.includes("重试写入"), "失败后确认按钮应提供重试");
            assert(storedFacts.some((fact) => fact.text.includes("花生严重过敏")), "模拟丢失回执时应已实际写入一条");
            const countAfterLost = storedFacts.length;
            fixture.querySelector(".lvct-note-extract__retry").click();
            await until(() => successStatus(fixture)?.textContent.includes("已写入 1 条要点"), "失败后重试未成功");
            assert(state.updateCalls === 2, "重试应再次调用原子更新");
            assert(storedFacts.length === countAfterLost, "回执丢失后重试不应重复写入同一条要点");
            assert(storedFacts.filter((fact) => fact.text.includes("花生严重过敏")).length === 1, "重复写入产生重复要点");
            assert(state.saved >= 1, "重试成功后未通知刷新");

            // 写入中关闭守卫拦截 + 保存按钮并发基线。
            let releaseGate;
            gate = { promise: new Promise((resolve) => { releaseGate = resolve; }) };
            failMode = "ok";
            await extractOnce(fixture, NOTE_TEXT);
            checkbox(fixture, "浅烘手冲咖啡").click();
            await tick();
            confirmButton(fixture).click();
            await tick();
            assert(fixture.querySelector(".lvct-note-extract__saving"), "写入中未显示保存状态");
            assert(checkbox(fixture, "浅烘手冲咖啡").disabled && cancelButton(fixture).disabled, "写入中候选与取消应禁用");
            assert(fixture.querySelector(".lvct-person-edit__note textarea").disabled, "写入中备注输入应禁用");
            const cancelBtn = [...fixture.querySelectorAll(".lvct-form__actions button")].find((node) => node.textContent.trim() === "取消");
            assert(cancelBtn && cancelBtn.disabled, "写入中底部取消按钮应禁用");
            let requestClosed = 0;
            hostCloseChannel.request(() => { requestClosed += 1; });
            await tick();
            assert(requestClosed === 0 && state.closed === 0, "写入中关闭请求应被关闭守卫拦截");
            releaseGate();
            await until(() => successStatus(fixture)?.textContent.includes("已写入 1 条要点"), "并发基线写入未成功");
            assert(storedFacts.some((fact) => fact.text.includes("浅烘手冲咖啡")) && storedFacts.some((fact) => fact.id === "fact-old-1"), "并发写入后既有事实未被保留");
            hostCloseChannel.request(() => { requestClosed += 1; });
            await until(() => requestClosed === 1, "写入完成后关闭守卫应放行未修改的弹窗");
        } finally {
            await unmount(instance);
            document.body.querySelector(".lvct-closeguard")?.remove();
        }
    });

    await test("topic#195 ④ 完整档案个人备注编辑态：同一提炼入口，确认仅原子写入要点，不自动保存备注", async () => {
        const storedNote = NOTE_TEXT;
        const storedFacts = [{ id: "fact-old-1", text: "毕业于清华大学", category: "background", date: "2026-01-01" }];
        const calls = { update: 0, saveNote: 0, saveExtended: 0 };
        const previousHandler = kernel.handler;
        kernel.handler = async (route) => {
            if (route === "/api/av/renderAttributeView") {
                return { view: {
                    columns: FIELD_SPECS.map((field) => ({ id: field.key, name: field.nameZh, type: field.type })),
                    rows: [{ id: person.itemId, cells: [
                        { valueType: "block", value: { type: "block", keyID: "name", block: { id: person.docId, content: person.name } } },
                        { valueType: "mSelect", value: { type: "mSelect", keyID: "group", mSelect: person.group ? [{ content: person.group }] : [] } },
                        { valueType: "mSelect", value: { type: "mSelect", keyID: "tags", mSelect: [] } },
                        { valueType: "relation", value: { type: "relation", keyID: "related", relation: { blockIDs: [] } } },
                    ] }] } };
            }
            if (route === "/api/query/sql") return [];
            return null;
        };
        const instance = mount(PersonDetail, { target: fixture, props: {
            i18n: zhCNMessages,
            settings,
            initialTab: "records",
            person: { ...person, birthday: "", occupations: [], lightweightOrgs: [] },
            onRecord: async () => {},
            onLoadInsights: async () => ({ timeline: [], coAttendance: [], totalEvents: 0 }),
            onLoadPersonNote: async () => storedNote,
            onSavePersonNote: async (_docId, note) => { calls.saveNote += 1; return note; },
            onLoadPersonFacts: async () => copy(storedFacts),
            onUpdatePersonFacts: async (docId, mutator) => {
                assert(docId === person.docId, "详情提炼写错人物");
                calls.update += 1;
                const next = await mutator(copy(storedFacts));
                storedFacts.splice(0, storedFacts.length, ...copy(next));
                return copy(next);
            },
            onLoadOrgMemberships: async () => [], onLoadOrgCandidates: async () => [],
            onAddOrgMembership: async () => ({ fact: "verified", membership: null, projections: [] }),
            onLoadLightweightOrgs: async () => [], onLoadOccupations: async () => [],
            onSaveOccupations: async (_docId, items) => { calls.saveExtended += 1; return items; },
            onLoadOrigin: async () => null, onSaveOrigin: async (_docId, origin) => origin,
            onOpenPersonDoc() {}, onNavigate() {}, onChanged() {}, onDeleted() {}, onClose() {},
        } });
        try {
            await until(() => fixture.querySelector("#lvct-rec-note .lvct-person-note-card__edit-btn"), "详情个人备注编辑入口未渲染");
            await until(() => fixture.querySelector("#lvct-rec-note")?.textContent.includes("2023 年峰会认识"), "详情个人备注未加载");
            fixture.querySelector("#lvct-rec-note .lvct-person-note-card__edit-btn").click();
            await until(() => fixture.querySelector('#lvct-rec-note textarea[aria-label="个人备注"]'), "详情个人备注未进入编辑态");
            const below = fixture.querySelector("#lvct-rec-note .lvct-person-note-card__editor-below");
            assert(below && below.querySelector(".lvct-note-extract__trigger"), "完整档案备注编辑态下方缺少提炼入口");
            await extractOnce(fixture, NOTE_TEXT);
            assert(rows(fixture).length === 2 && rows(fixture).every((row) => !row.querySelector('input[type="checkbox"]').checked), "详情备注候选默认状态错误");
            checkbox(fixture, "花生严重过敏").click();
            await tick();
            confirmButton(fixture).click();
            await until(() => successStatus(fixture)?.textContent.includes("已写入 1 条要点"), "详情备注提炼未成功");
            assert(calls.update === 1, "详情备注确认后应调用一次原子更新");
            assert(storedFacts.length === 2 && storedFacts[0].text.includes("花生严重过敏") && storedFacts.some((fact) => fact.id === "fact-old-1"), "详情备注提炼写入内容或既有事实保留错误");
            assert(calls.saveNote === 0 && calls.saveExtended === 0, "提炼要点不应自动保存备注或其他资料");
            assert(fixture.querySelector('#lvct-rec-note textarea[aria-label="个人备注"]'), "提炼完成后不应擅自退出备注编辑态");
        } finally {
            kernel.handler = previousHandler;
            await unmount(instance);
        }
    });
}
