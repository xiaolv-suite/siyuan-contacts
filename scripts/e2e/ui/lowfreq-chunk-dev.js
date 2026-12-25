/**
 * UI 回归源码头：OPT-07a 的低频界面在产物里从 chunks/contacts-lowfreq.js 加载；
 * 回归直接跑 Vite 源码，没有 dist/chunks，这里按同一 mount 契约注册源码实现。
 * 只影响 scripts/e2e/ui，不进入插件产物。
 */
import { mount, unmount } from "svelte";
import ContactsLowFreqChunkHost from "../../../src/chunks/ContactsLowFreqChunkHost.svelte";

const lowFreqModule = {
    mount(target, props) {
        const app = mount(ContactsLowFreqChunkHost, {
            target,
            props: { initialProps: props },
        });
        return {
            update(nextProps) {
                app.updateProps?.(nextProps);
            },
            requestClose() {
                return app.requestClose ? Promise.resolve(app.requestClose()) : Promise.resolve(true);
            },
            destroy() {
                void unmount(app);
            },
        };
    },
};

window.__lvChunks = { ...(window.__lvChunks ?? {}), "contacts-lowfreq": lowFreqModule };
