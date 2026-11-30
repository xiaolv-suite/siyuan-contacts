<script lang="ts">
    import type { ComponentProps } from "svelte";
    import RelationGraph from "../components/graph/RelationGraph.svelte";

    type GraphProps = ComponentProps<typeof RelationGraph>;

    let { initialProps }: { initialProps: GraphProps } = $props();
    // svelte-ignore state_referenced_locally
    let currentProps = $state<GraphProps>({ ...initialProps });

    export function updateProps(nextProps: GraphProps): void {
        currentProps = { ...nextProps };
    }
</script>

<RelationGraph {...currentProps} />
