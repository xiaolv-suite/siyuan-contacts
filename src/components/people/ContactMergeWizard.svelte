<script lang="ts">
    /** E-31 重复人物字段级安全合并向导：并排比对+逐字段主次选择+确认预览+回滚。 */
    import {
        buildDefaultMergePlan,
        resolveMergePlan,
        swapMergePlanPrimarySecondary,
        validateMergePlan,
        type ContactMergePlan,
        type FieldMergeSelection,
        type MergeAuditSnapshot,
    } from "../../domain/duplicate-merge";
    import { translateText } from "../../domain/translation";
    import { confirmDialog } from "../../libs/confirm-dialog";
    import { requestErrorMessage } from "../../shared/error-presenter";
    import { checkCloseGuardItem, useCloseGuard } from "../close-guard";
    import { ContactMergeIncompleteError, type MergeStepFailure } from "../../services/duplicate-merge";
    import { tick } from "svelte";
    import type { ContactSummary } from "../../domain/person";
    import { BirthDateCodec } from "../../domain/birth-date-codec.ts";
    import { ChevronLeft, ChevronRight, ShieldAlert } from "@lucide/svelte";

    let {
        i18n,
        primary,
        secondary,
        onConfirm,
        onClose,
    }: {
        i18n?: Readonly<Record<string, string>>;
        primary: ContactSummary;
        secondary: ContactSummary;
        /** 二次确认真正合并。返回修正后的 primary 资料与合并计划，外部负责写回数据库与数据迁移。 */
        onConfirm: (params: { primaryDocId: string; draft: ReturnType<typeof resolveMergePlan>["draft"]; auditSnapshot: MergeAuditSnapshot; removedSecondaryDocId: string; plan: ContactMergePlan; priorMigrated?: Record<string, number> }) => Promise<void> | void;
        onClose: () => void;
    } = $props();

    const text = $derived.by(() => (key: string, fallback: string, values?: Record<string, string | number>) =>
        translateText(i18n, key, fallback, values));

    // svelte-ignore state_referenced_locally
    let plan = $state<ContactMergePlan>(buildDefaultMergePlan(primary, secondary));
    let activePairKey = $state(
        // svelte-ignore state_referenced_locally
        `${primary.docId}::${primary.itemId}::${secondary.docId}::${secondary.itemId}`,
    );
    const propPairKey = $derived(`${primary.docId}::${primary.itemId}::${secondary.docId}::${secondary.itemId}`);
    // svelte-ignore state_referenced_locally
    let tagsInput = $state(plan.additionalTags?.join("、") ?? "");
    let submitting = $state(false);
    let errorText = $state("");
    let liveAnnounce = $state("");
    let incomplete = $state<{ failures: MergeStepFailure[]; migrated: Record<string, number> } | null>(null);

    const MIGRATED_LABEL_KEYS: Record<string, string> = {
        interactions: "wb2_migrated_interactions", followUps: "wb2_migrated_followUps", topics: "wb2_migrated_topics", giftIdeas: "wb2_migrated_giftIdeas",
        exchanges: "wb2_migrated_exchanges", memberships: "wb2_migrated_memberships", anniversaries: "wb2_migrated_anniversaries", promises: "wb2_migrated_promises",
        kinships: "wb2_migrated_kinships", preferences: "wb2_migrated_preferences", scratchpads: "wb2_migrated_scratchpads", itineraries: "wb2_migrated_itineraries",
        projects: "wb2_migrated_projects", cadences: "wb2_migrated_cadences", lifecycle: "wb2_migrated_lifecycle", aliases: "wb2_migrated_aliases",
        origins: "wb2_migrated_origins", relationshipLabels: "wb2_migrated_relationshipLabels", occasions: "wb2_migrated_occasions", channels: "wb2_migrated_channels",
        locations: "wb2_migrated_locations", facts: "wb2_migrated_facts", personFields: "wb2_migrated_personFields", occupations: "wb2_migrated_occupations",
        avatar: "wb2_migrated_avatar", businessCard: "wb2_migrated_businessCard", lightweightOrgs: "wb2_migrated_lightweightOrgs", personNote: "wb2_migrated_personNote",
        relationMeta: "wb2_migrated_relationMeta", reminderDismissals: "wb2_migrated_reminderDismissals", registry: "wb2_migrated_registry",
    };
    function migratedLabel(key: string): string {
        const labelKey = MIGRATED_LABEL_KEYS[key];
        return labelKey ? text(labelKey, key) : key;
    }

    /** 重试合并时累加前次失败已完成的迁移计数，避免成功回执丢失前次已迁移条目。 */
    function sumMigratedCounts(base: Record<string, number> | null | undefined, next: Record<string, number> | null | undefined): Record<string, number> {
        const total: Record<string, number> = { ...(base ?? {}) };
        for (const [key, value] of Object.entries(next ?? {})) {
            if (typeof value === "number" && Number.isFinite(value) && value !== 0) {
                total[key] = (total[key] ?? 0) + value;
            }
        }
        return total;
    }

    function isDirty(): boolean {
        const base = buildDefaultMergePlan(primary, secondary);
        return JSON.stringify({ fields: plan.fields, tagsMode: plan.tagsMode, additionalTags: plan.additionalTags ?? [] })
            !== JSON.stringify({ fields: base.fields, tagsMode: base.tagsMode, additionalTags: [] })
            || tagsInput.trim().length > 0;
    }
    const guardItem = {
        busy: () => submitting,
        dirty: () => !incomplete && isDirty(),
        changes: () => [text("wb2_mergeUnsaved", "合并选择尚未执行")],
    };
    const guardedClose = useCloseGuard(guardItem);
    export function requestClose(): Promise<boolean> {
        return checkCloseGuardItem(guardItem);
    }

    function resetDefault(): void {
        plan = buildDefaultMergePlan(primary, secondary);
        tagsInput = plan.additionalTags?.join("、") ?? "";
        errorText = "";
        incomplete = null;
        liveAnnounce = text("wb2_mergeResetDone", "已重置为默认合并方案");
    }

    $effect(() => {
        if (propPairKey !== activePairKey) {
            activePairKey = propPairKey;
            plan = buildDefaultMergePlan(primary, secondary);
            tagsInput = plan.additionalTags?.join("、") ?? "";
            errorText = "";
            incomplete = null;
            liveAnnounce = "";
        }
    });

    const effectivePrimary = $derived(plan.primary);
    const effectiveSecondary = $derived(plan.secondary);
    const validationErrors = $derived(validateMergePlan(plan));
    const resolved = $derived(validationErrors.length === 0 ? resolveMergePlan(plan) : null);

    const fieldLabels: Record<keyof ContactMergePlan["fields"], string> = {
        name: "姓名",
        phone: "电话",
        email: "邮箱",
        wechat: "微信",
        website: "网站",
        birthday: "生日",
        group: "分组",
    };
    const primaryValue = (key: keyof ContactMergePlan["fields"]): string => (effectivePrimary as never)[key] ?? "";
    const secondaryValue = (key: keyof ContactMergePlan["fields"]): string => (effectiveSecondary as never)[key] ?? "";

    function updateFieldChoice(key: keyof ContactMergePlan["fields"], choice: FieldMergeSelection["choice"], customValue?: string): void {
        if (key === "birthday" && choice === "custom") {
            const prev = plan.fields.birthday;
            const base = prev.choice === "custom" && prev.customValue !== undefined
                ? prev.customValue
                : (primaryValue("birthday") || secondaryValue("birthday"));
            plan = {
                ...plan,
                fields: {
                    ...plan.fields,
                    birthday: {
                        choice: "custom",
                        customValue: customValue ?? base,
                        customIsLunar: prev.choice === "custom" ? prev.customIsLunar === true : Boolean(effectivePrimary.isLunar),
                        customLunarLeap: prev.choice === "custom" ? prev.customLunarLeap === true : Boolean(effectivePrimary.lunarLeap),
                    },
                },
            };
            return;
        }
        plan = { ...plan, fields: { ...plan.fields, [key]: { choice, customValue: choice === "custom" ? (customValue ?? "") : undefined } } };
    }

    function updateBirthdayCustom(patch: Partial<FieldMergeSelection>): void {
        const prev = plan.fields.birthday;
        plan = {
            ...plan,
            fields: {
                ...plan.fields,
                birthday: {
                    choice: "custom",
                    customValue: prev.customValue ?? "",
                    customIsLunar: prev.customIsLunar === true,
                    customLunarLeap: prev.customLunarLeap === true,
                    ...patch,
                },
            },
        };
    }

    function mergeBothValues(key: keyof ContactMergePlan["fields"]): void {
        const valA = primaryValue(key).trim();
        const valB = secondaryValue(key).trim();
        const merged = [valA, valB].filter(Boolean).join("、");
        updateFieldChoice(key, "custom", merged);
    }

    function switchPrimarySecondary(): void {
        // 切换主次人物（同步交换界面展示的主次引用与默认字段选择）
        plan = swapMergePlanPrimarySecondary(plan);
        liveAnnounce = `已切换主次：将保留「${plan.primary.name}」，合并后解绑「${plan.secondary.name}」。`;
    }

    function setTagsMode(mode: ContactMergePlan["tagsMode"]): void {
        plan = { ...plan, tagsMode: mode };
    }

    function parseTagsInput(): string[] {
        return tagsInput
            .split(/[、,，\s]+/)
            .map((tag) => tag.trim())
            .filter(Boolean);
    }

    async function handleConfirm(): Promise<void> {
        if (submitting) return;
        if (validationErrors.length > 0) {
            errorText = validationErrors.join("；");
            return;
        }
        const targetPrimary = plan.primary;
        const targetSecondary = plan.secondary;
        const result = resolveMergePlan(plan);
        const confirm = await confirmDialog({
            title: text("mergeConfirmTitle", "确认合并"),
            message: text(
                "mergeConfirmMsg",
                `将「${targetSecondary.name}」的资料合并到「${targetPrimary.name}」并从名册解绑次人物。人物文档与互动/关系历史保留。`,
                { primary: targetPrimary.name, secondary: targetSecondary.name },
            ),
            confirmLabel: text("mergeConfirmBtn", "执行合并"),
            cancelLabel: text("mergeCancelBtn", "取消"),
            danger: true,
        });
        if (!confirm) return;
        const priorMigrated = incomplete?.migrated;
        submitting = true;
        errorText = "";
        incomplete = null;
        try {
            await onConfirm({
                primaryDocId: targetPrimary.docId,
                draft: result.draft,
                auditSnapshot: result.auditSnapshot,
                removedSecondaryDocId: targetSecondary.docId,
                plan,
                ...(priorMigrated && Object.keys(priorMigrated).length > 0 ? { priorMigrated } : {}),
            });
            onClose();
        } catch (error) {
            if (error instanceof ContactMergeIncompleteError) {
                incomplete = { failures: error.failures, migrated: sumMigratedCounts(priorMigrated, error.migrated as Record<string, number>) };
            } else if (error && typeof error === "object" && Array.isArray((error as any).failures) && (error as any).migrated) {
                incomplete = { failures: (error as any).failures, migrated: sumMigratedCounts(priorMigrated, (error as any).migrated) };
            } else {
                errorText = requestErrorMessage(error);
            }
        } finally {
            submitting = false;
        }
    }

    let wizardEl: HTMLElement | undefined = $state();

    $effect(() => {
        // 焦点管理：进入弹窗时自动聚焦可见头部标题或切换按钮，避免聚焦 display:none 元素
        void primary.docId;
        void secondary.docId;
        tick().then(() => {
            const heading = wizardEl?.querySelector<HTMLElement>(".lvct-merge__title");
            if (heading && heading.offsetParent !== null) {
                heading.setAttribute("tabindex", "-1");
                heading.focus();
            } else {
                const switchBtn = wizardEl?.querySelector<HTMLElement>(".lvct-merge__switch button");
                switchBtn?.focus();
            }
        });
    });
</script>

<div class="lvct-merge" bind:this={wizardEl}>
    <header class="lvct-merge__head">
        <h3 id="lvct-merge-title" class="lvct-merge__title">{translateText(i18n, "mergeTitle", "合并重复联系人")}</h3>
        <p class="ft__smaller ft__on-surface" style="margin-top: 0;">
            {text("c3_1252_contacts_0213", "并排比对")} <b>{effectivePrimary.name}</b> {text("c3_1252_contacts_0214", "与")} <b>{effectiveSecondary.name}</b>{text("c3_1252_contacts_0215", "，逐字段选择保留方。可随时重置默认值。人物文档与互动、关系历史会保留。")}
        </p>
        <div class="lvct-merge__switch" role="group" aria-label="切换主次人物">
            <button class="b3-button b3-button--text" style="border-radius: var(--lv-r-pill, 9999px);" type="button" onclick={switchPrimarySecondary} disabled={submitting}>
                <ChevronLeft size={14} strokeWidth={1.6} /> {text("c3_1252_contacts_0216", "切换主次")} <ChevronRight size={14} strokeWidth={1.6} />
            </button>
            <button class="b3-button b3-button--text" style="border-radius: var(--lv-r-pill, 9999px);" type="button" onclick={resetDefault} disabled={submitting}>
                {text("wb2_mergeResetDefault", "重置默认")}
            </button>
        </div>
    </header>

    <div class="lvct-merge__headrow" role="row">
        <div class="lvct-merge__col lvct-merge__col--label">{text("c3_1252_contacts_0217", "字段")}</div>
        <div class="lvct-merge__col">{text("c3_1252_contacts_0218", "主人物（保留）：")}<b>{effectivePrimary.name}</b></div>
        <div class="lvct-merge__col">{text("c3_1252_contacts_0219", "次人物（合并后解绑）：")}<b>{effectiveSecondary.name}</b></div>
        <div class="lvct-merge__col lvct-merge__col--choice">{text("c3_1252_contacts_0220", "选择保留方")}</div>
    </div>

    {#each Object.entries(fieldLabels) as [field, label] (field)}
        {@const sel = plan.fields[field as keyof ContactMergePlan["fields"]]}
        <div class="lvct-merge__row" role="row">
            <div class="lvct-merge__col lvct-merge__col--label">{label}</div>
            <div class="lvct-merge__col" data-field-primary={field}>{primaryValue(field as keyof ContactMergePlan["fields"]) || "—"}</div>
            <div class="lvct-merge__col" data-field-secondary={field}>{secondaryValue(field as keyof ContactMergePlan["fields"]) || "—"}</div>
            <div class="lvct-merge__col lvct-merge__col--choice" role="radiogroup" aria-label={`${label} 保留方`}>
                <label class="lvct-merge__radio">
                    <input
                        type="radio"
                        name={`merge-${field}`}
                        value="primary"
                        checked={sel.choice === "primary"}
                        onchange={() => updateFieldChoice(field as keyof ContactMergePlan["fields"], "primary")}
                    />
                    <span>{text("c3_1252_contacts_0221", "主")}</span>
                </label>
                <label class="lvct-merge__radio">
                    <input
                        type="radio"
                        name={`merge-${field}`}
                        value="secondary"
                        checked={sel.choice === "secondary"}
                        onchange={() => updateFieldChoice(field as keyof ContactMergePlan["fields"], "secondary")}
                    />
                    <span>{text("c3_1252_contacts_0023", "次")}</span>
                </label>
                <label class="lvct-merge__radio">
                    <input
                        type="radio"
                        name={`merge-${field}`}
                        value="custom"
                        checked={sel.choice === "custom"}
                        onchange={() => updateFieldChoice(field as keyof ContactMergePlan["fields"], "custom", "")}
                    />
                    <span>{text("c3_1252_contacts_0222", "自定义")}</span>
                </label>
                {#if field !== "birthday" && primaryValue(field as keyof ContactMergePlan["fields"]) && secondaryValue(field as keyof ContactMergePlan["fields"]) && primaryValue(field as keyof ContactMergePlan["fields"]) !== secondaryValue(field as keyof ContactMergePlan["fields"])}
                    <button
                        type="button"
                        class="b3-chip font-size-10"
                        style="padding: 1px 8px; border-radius: var(--lv-r-pill, 9999px);"
                        onclick={() => mergeBothValues(field as keyof ContactMergePlan["fields"])}
                        title="合并保留主次双方的值（顿号分隔）"
                    >{text("c3_1252_contacts_0223", "保留两者")}</button>
                {/if}
                {#if sel.choice === "custom"}
                    {#if field === "birthday"}
                        <div class="lvct-merge__birthday-custom" style="display:flex;flex-direction:column;gap:4px;flex:1 1 100%;">
                            <div style="display:flex;gap:4px;flex-wrap:wrap;">
                                <button type="button" class="b3-chip font-size-10" style="min-height:44px;" onclick={() => updateFieldChoice("birthday", "custom", primaryValue("birthday"))}>{text("wb2_mergeUsePrimaryBirthday", "用主人物生日")}</button>
                                <button type="button" class="b3-chip font-size-10" style="min-height:44px;" onclick={() => updateFieldChoice("birthday", "custom", secondaryValue("birthday"))}>{text("wb2_mergeUseSecondaryBirthday", "用次人物生日")}</button>
                            </div>
                            <input
                                class="b3-text-field lvct-merge__custom"
                                type="date"
                                value={sel.customValue ?? ""}
                                oninput={(event) => updateBirthdayCustom({ customValue: (event.currentTarget as HTMLInputElement).value })}
                                aria-label={text("wb2_mergeCustomBirthdayAria", "自定义生日日期")}
                            />
                            <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;">
                                <label class="lvct-merge__radio" style="min-height:44px;">
                                    <input type="checkbox" checked={sel.customIsLunar === true} onchange={(event) => updateBirthdayCustom({ customIsLunar: (event.currentTarget as HTMLInputElement).checked, customLunarLeap: (event.currentTarget as HTMLInputElement).checked ? sel.customLunarLeap === true : false })} />
                                    <span>{text("wb2_mergeLunarBirthday", "农历生日")}</span>
                                </label>
                                <label class="lvct-merge__radio" style="min-height:44px;">
                                    <input type="checkbox" checked={sel.customLunarLeap === true} disabled={sel.customIsLunar !== true} onchange={(event) => updateBirthdayCustom({ customLunarLeap: (event.currentTarget as HTMLInputElement).checked })} />
                                    <span>{text("wb2_mergeLunarLeap", "闰月")}</span>
                                </label>
                            </div>
                            <span class="ft__smaller ft__on-surface">{BirthDateCodec.formatDisplay({ birthday: sel.customValue ?? "", isLunar: sel.customIsLunar === true, lunarLeap: sel.customLunarLeap === true })}</span>
                        </div>
                    {:else}
                        <input
                            class="b3-text-field fn__block lvct-merge__custom"
                            type="text"
                            value={sel.customValue ?? ""}
                            oninput={(event) => updateFieldChoice(field as keyof ContactMergePlan["fields"], "custom", (event.currentTarget as HTMLInputElement).value)}
                            aria-label={text("wb2_mergeCustomValueAria", "{label} 自定义值", { label })}
                        />
                    {/if}
                {/if}
            </div>
        </div>
    {/each}

    <div class="lvct-merge__row lvct-merge__row--tags" role="row">
        <div class="lvct-merge__col lvct-merge__col--label">{text("c3_1252_contacts_0224", "标签")}</div>
        <div class="lvct-merge__col" data-field-primary="tags">{effectivePrimary.tags.join("、") || "—"}</div>
        <div class="lvct-merge__col" data-field-secondary="tags">{effectiveSecondary.tags.join("、") || "—"}</div>
        <div class="lvct-merge__col lvct-merge__col--choice" role="group" aria-label="标签合并模式">
            <label class="lvct-merge__radio">
                <input type="radio" name="merge-tags" value="union" checked={plan.tagsMode === "union"} onchange={() => setTagsMode("union")} />
                <span>{text("c3_1252_contacts_0225", "并集去重")}</span>
            </label>
            <label class="lvct-merge__radio">
                <input type="radio" name="merge-tags" value="primary" checked={plan.tagsMode === "primary"} onchange={() => setTagsMode("primary")} />
                <span>{text("c3_1252_contacts_0226", "仅主")}</span>
            </label>
            <label class="lvct-merge__radio">
                <input type="radio" name="merge-tags" value="secondary" checked={plan.tagsMode === "secondary"} onchange={() => setTagsMode("secondary")} />
                <span>{text("c3_1252_contacts_0227", "仅次")}</span>
            </label>
            <input
                class="b3-text-field fn__block lvct-merge__custom"
                type="text"
                placeholder="追加标签（顿号、逗号或空格分隔）"
                value={tagsInput}
                oninput={(event) => { tagsInput = (event.currentTarget as HTMLInputElement).value; plan = { ...plan, additionalTags: parseTagsInput() }; }}
                aria-label="追加标签"
            />
        </div>
    </div>

    {#if resolved}
        <section class="lvct-merge__preview" aria-label="合并预览">
            <h4>{text("c3_1252_contacts_0228", "合并预览")}</h4>
            <dl class="lvct-merge__preview-grid">
                <div><dt>{text("c3_1252_contacts_0229", "姓名")}</dt><dd>{resolved.draft.name}</dd></div>
                <div><dt>{text("c3_1252_contacts_0230", "电话")}</dt><dd>{resolved.draft.phone || "—"}</dd></div>
                <div><dt>{text("c3_1252_contacts_0231", "邮箱")}</dt><dd>{resolved.draft.email || "—"}</dd></div>
                <div><dt>{text("c3_1252_contacts_0232", "微信")}</dt><dd>{resolved.draft.wechat || "—"}</dd></div>
                <div><dt>{text("c3_1252_contacts_0233", "网站")}</dt><dd>{resolved.draft.website || "—"}</dd></div>
                <div><dt>{text("c3_1252_contacts_0234", "生日")}</dt><dd>{resolved.draft.birthday ? BirthDateCodec.formatDisplay({ birthday: resolved.draft.birthday, isLunar: Boolean(resolved.draft.isLunar), lunarLeap: Boolean(resolved.draft.lunarLeap) }) : "—"}</dd></div>
                <div><dt>{text("c3_1252_contacts_0235", "分组")}</dt><dd>{resolved.draft.group || "—"}</dd></div>
                <div><dt>{text("c3_1252_contacts_0224", "标签")}</dt><dd>{resolved.draft.tags.join("、") || "—"}</dd></div>
            </dl>
        </section>
    {/if}

    {#if validationErrors.length > 0}
        <div class="lvct-merge__errors" role="alert">
            <ShieldAlert size={16} strokeWidth={1.6} /> {text("c3_1252_contacts_0236", "校验未通过：")}{validationErrors.join("；")}
        </div>
    {/if}

    {#if incomplete}
        <section class="lvct-merge__incomplete" role="alert" aria-label={text("wb2_mergeIncompleteTitle", "合并未完成")}>
            <h4 style="margin:0 0 6px;">{text("wb2_mergeIncompleteTitle", "合并未完成")}</h4>
            <p class="ft__smaller" style="margin:0 0 6px;">{text("wb2_mergeIncompleteDesc", "已中止合并并保护次人物未移入回收站；请核对失败步骤后重试。")}</p>
            <div class="ft__smaller" style="margin-bottom:6px;">
                <b>{text("wb2_mergeCompletedSteps", "已完成步骤")}：</b>
                {#if Object.entries(incomplete.migrated).some(([, count]) => count > 0)}
                    {Object.entries(incomplete.migrated).filter(([, count]) => count > 0).map(([key, count]) => `${migratedLabel(key)} ${count}`).join("、")}
                {:else}
                    {text("wb2_mergeNoneCompleted", "暂无")}
                {/if}
            </div>
            <ul style="margin:0 0 8px;padding-left:18px;">
                {#each incomplete.failures as failure, i (failure.label + ":" + i)}
                    <li class="ft__smaller lvct-text-danger"><b>{failure.label}</b>：{failure.message}</li>
                {/each}
            </ul>
            <button type="button" class="b3-button b3-button--outline b3-button--small" style="min-height:44px;" onclick={() => void handleConfirm()} disabled={submitting}>
                {text("wb2_mergeRetryIncomplete", "重试合并")}
            </button>
        </section>
    {/if}
    {#if errorText}<p class="lvct-form__error" role="alert">{errorText}</p>{/if}
    <p class="ft__smaller ft__on-surface" role="status" aria-live="polite">{liveAnnounce}</p>

    <footer class="lvct-merge__footer">
        <button class="b3-button b3-button--cancel" style="border-radius: var(--lv-r-pill, 9999px);" type="button" onclick={() => void guardedClose(onClose)} disabled={submitting}>{text("commonCancel", "取消")}</button>
        <button class="b3-button b3-button--primary" style="border-radius: var(--lv-r-pill, 9999px);" type="button" onclick={handleConfirm} disabled={submitting || validationErrors.length > 0}>
            {submitting ? text("commonSaving", "执行中…") : text("wb2_mergeExecute", "执行合并")}
        </button>
    </footer>
</div>

<style>
.lvct-merge {
    display: flex;
    flex-direction: column;
    gap: 12px;
    min-width: 0;
}
.lvct-merge__head {
    display: flex;
    flex-direction: column;
    gap: 4px;
}
.lvct-merge__title {
    margin: 0;
    font-size: 15px;
    font-weight: 600;
    color: var(--lvct-text-1);
}
.lvct-merge__incomplete {
    border: 1px solid color-mix(in srgb, var(--lvct-danger, #e11d48) 30%, transparent);
    background: var(--lvct-danger-soft, rgba(225, 29, 72, 0.08));
    border-radius: var(--lvct-r-card, 16px);
    padding: 10px 14px;
}
.lvct-merge__switch {
    display: flex;

    button {
        border-radius: var(--lv-r-pill, 9999px);
    }
}
.lvct-merge__headrow, .lvct-merge__row {
    display: grid;
    grid-template-columns: 80px minmax(0, 1fr) minmax(0, 1fr) 220px;
    gap: 8px;
    align-items: center;
    padding: 6px 8px;
    border-bottom: 1px solid var(--lvct-color-border-200);
}
.lvct-merge__headrow {
    background: var(--lvct-bg-app);
    border-radius: var(--lvct-r-md, 12px);
}
.lvct-merge__col { min-width: 0; overflow-wrap: anywhere; }
.lvct-merge__col--label { font-weight: 600; color: var(--lvct-text-1); }
.lvct-merge__col--choice { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.lvct-merge__radio { display: inline-flex; align-items: center; gap: 4px; cursor: pointer; color: var(--lvct-text-2); }
.lvct-merge__custom { width: 100%; min-width: 120px; border-radius: var(--lv-r-pill, 9999px); }
.lvct-merge__preview {
    border: 1px solid var(--lvct-color-border-200);
    border-radius: var(--lvct-r-card, 16px);
    padding: 12px 16px;
    background: var(--lvct-bg-surface);
    box-shadow: 0 2px 10px rgba(28, 24, 21, 0.04);
}
.lvct-merge__preview h4 { margin: 0 0 8px 0; color: var(--lvct-text-1); font-weight: 600; }
.lvct-merge__preview-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 160px), 1fr));
    gap: 6px 12px;
    margin: 0;
}
.lvct-merge__preview-grid dt { color: var(--lvct-text-3); font-size: 12px; }
.lvct-merge__preview-grid dd { margin: 0; color: var(--lvct-text-1); font-weight: 500; }
.lvct-merge__errors {
    display: flex;
    align-items: center;
    gap: 6px;
    color: var(--lvct-danger, #e11d48);
    background: var(--lvct-danger-soft);
    border: 1px solid color-mix(in srgb, var(--lvct-danger, #e11d48) 28%, transparent);
    padding: 6px 12px;
    border-radius: var(--lv-r-pill, 9999px);
}
.lvct-merge__footer {
    position: sticky;
    bottom: calc(-1 * var(--lvct-sp-4, 16px));
    background: var(--lvct-bg-elevated);
    padding: 10px 0 var(--lvct-sp-4, 16px);
    display: flex;
    gap: 8px;
    justify-content: flex-end;
    margin-top: 8px;
    border-top: 1px solid var(--lvct-border-subtle);
    z-index: 2;

    button {
        border-radius: var(--lv-r-pill, 9999px);
    }
}
:global(html[data-theme-mode="dark"]) .lvct-merge__footer,
:global(body[data-theme-mode="dark"]) .lvct-merge__footer,
:global(.theme--dark) .lvct-merge__footer {
    background: var(--lvct-bg-base);
}
@media (max-width: 640px) {
    .lvct-merge__headrow { display: none; }
    .lvct-merge__row {
        display: flex;
        flex-direction: column;
        align-items: stretch;
        gap: 6px;
    }
    .lvct-merge__custom {
        width: 100%;
        min-width: 0;
    }
    .lvct-merge__footer button {
        min-height: 44px;
        padding: 8px 16px;
        touch-action: manipulation;
    }
    .lvct-merge__radio {
        min-height: 38px;
        touch-action: manipulation;
    }
}
</style>
