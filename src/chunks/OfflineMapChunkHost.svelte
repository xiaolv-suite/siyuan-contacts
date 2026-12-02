<script lang="ts">
    import type { ComponentProps } from "svelte";
    import OfflineContactsMap from "../components/people/OfflineContactsMap.svelte";

    type MapProps = ComponentProps<typeof OfflineContactsMap>;

    let { initialProps }: { initialProps: MapProps } = $props();
    // svelte-ignore state_referenced_locally
    let currentProps = $state<MapProps>({ ...initialProps });

    export function updateProps(nextProps: MapProps): void {
        currentProps = { ...nextProps };
    }
</script>

<OfflineContactsMap {...currentProps} />
