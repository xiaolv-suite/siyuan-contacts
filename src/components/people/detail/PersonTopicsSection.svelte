<script lang="ts">
    import { onDestroy } from "svelte";
    import { Pin } from "@lucide/svelte";
    import { requestErrorMessage } from "../../../shared/error-presenter";
    import { isImeComposing } from "../../../libs/core/lv-ime";
    import { copyPlainText } from "../../../shared/clipboard";
    import type { PersonTopicItem } from "../../../domain/topics";

    let {
        personDocId,
        topics,
        loading = false,
        error = $bindable(""),
        busyTopicId = $bindable(""),
        onTopicsChange,
        onAddTopic,
        onRemoveTopic,
        onConvertToInteraction,
        onChanged,
        text,
    }: {
        personDocId: string;
        topics: PersonTopicItem[];
        loading?: boolean;
        error?: string;
        busyTopicId?: string;
        onTopicsChange: (next: PersonTopicItem[]) => void;
        onAddTopic?: (docId: string, content: string) => Promise<PersonTopicItem[]>;
        onRemoveTopic: (topicId: string) => Promise<void>;
        onConvertToInteraction: (topic: PersonTopicItem) => Promise<void>;
        onChanged: () => void;
        text: (key: string, fallback: string, values?: Record<string, string | number>) => string;
    } = $props();

    let newTopicText = $state("");
    let addingTopic = $state(false);
    let copiedTopicId = $state("");
    let copiedTopicTimer: ReturnType<typeof setTimeout> | null = null;

    onDestroy(() => {
        if (copiedTopicTimer) clearTimeout(copiedTopicTimer);
    });

    async function handleAddTopic() {
        if (!onAddTopic || addingTopic || !newTopicText.trim()) return;
        const targetDocId = personDocId;
        addingTopic = true;
        error = "";
        try {
            const list = await onAddTopic(targetDocId, newTopicText.trim());
            if (personDocId === targetDocId) {
                onTopicsChange(list);
                newTopicText = "";
                onChanged();
            }
        } catch (err) {
            if (personDocId === targetDocId) error = requestErrorMessage(err);
        } finally {
            addingTopic = false;
        }
    }

    async function handleCopyTopic(topic: PersonTopicItem) {
        try {
            await copyPlainText(topic.text);
            copiedTopicId = topic.id;
            if (copiedTopicTimer) clearTimeout(copiedTopicTimer);
            copiedTopicTimer = setTimeout(() => {
                if (copiedTopicId === topic.id) copiedTopicId = "";
            }, 1500);
        } catch (err) {
            error = `复制失败：${requestErrorMessage(err)}`;
        }
    }
</script>

<section class="lvct-detail__section lvct-detail__topics-section" aria-labelledby="lvct-topics-title">
    <h4 id="lvct-topics-title" style="margin: 0 0 6px 0;">{text("topicsTitle", "")}</h4>
    {#if error}<p class="ft__smaller lvct-text-danger" role="alert">{error}</p>{/if}
    <div class="lvct-detail__topics-input-row">
        <input
            class="b3-text-field fn__flex-1"
            type="text"
            placeholder={text("topicsPlaceholder", "")}
            aria-label={text("topicsAddAria", "")}
            bind:value={newTopicText}
            disabled={addingTopic || loading}
            onkeydown={(event) => { if (isImeComposing(event)) return; if (event.key === "Enter") { event.preventDefault(); void handleAddTopic(); } }}
        />
        <button type="button" class="b3-button b3-button--outline" disabled={addingTopic || loading || !newTopicText.trim()} onclick={handleAddTopic}>
            {addingTopic ? text("topicsAdding", "") : text("topicsAddBtn", "")}
        </button>
    </div>
    {#if topics.length > 0}
        <ul class="lvct-detail__topics-list">
            {#each topics as topic (topic.id)}
                <li class="lvct-detail__topic-item">
                    <span class="lvct-detail__topic-text" style="display: inline-flex; align-items: center;"><Pin size={12} class="lvct-icon-inline" /> {topic.text}</span>
                    <span class="lvct-detail__topic-actions">
                        <button type="button" class="b3-button b3-button--text" onclick={() => void handleCopyTopic(topic)}>{copiedTopicId === topic.id ? "已复制 ✓" : "复制"}</button>
                        <button type="button" class="b3-button b3-button--text" onclick={() => void onConvertToInteraction(topic)}>{text("topicsConvertBtn", "转互动")}</button>
                        <button type="button" class="b3-button b3-button--cancel" disabled={Boolean(busyTopicId)} onclick={() => void onRemoveTopic(topic.id)}>×</button>
                    </span>
                </li>
            {/each}
        </ul>
    {/if}
</section>
