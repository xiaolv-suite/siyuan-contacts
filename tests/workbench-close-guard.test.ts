import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const workbench = readFileSync(fileURLToPath(new URL("../src/components/Workbench.svelte", import.meta.url)), "utf8");
const root = readFileSync(fileURLToPath(new URL("../src/components/WorkbenchRoot.svelte", import.meta.url)), "utf8");
const coordinator = readFileSync(fileURLToPath(new URL("../src/panels/ui-coordinator.ts", import.meta.url)), "utf8");

test("工作台宿主关闭统一走 canLeave：宿主 ✕/Esc/遮罩/下拉/移动端 ✕ 不丢速记草稿", () => {
    assert.match(workbench, /hostCloseChannel\?: \{ request\?: \(close: \(\) => void\) => void \}/, "工作台接收宿主关闭通道");
    assert.match(workbench, /hostCloseChannel\.request = \(close\) => \{[\s\S]{0,200}?canLeave\.requestClose\(\)/, "宿主关闭先请求 canLeave");
    assert.match(workbench, /facade\.closeWorkbenchDialog\?\.\(\)/, "移动端下拉仍走 facade 关闭入口");
    assert.match(root, /hostCloseChannel\?: \{ request\?: \(close: \(\) => void\) => void \}/, "根组件透传关闭通道");
    assert.match(root, /<Workbench[\s\S]*?\{hostCloseChannel\}/, "根组件把通道传给工作台");

    assert.match(coordinator, /import \{ dialogEscapeScope \} from "\.\.\/libs\/dialog-escape-scope"/);
    assert.match(coordinator, /closeWorkbenchDialog\(this: any\): void \{[\s\S]{0,260}?workbenchHostCloseChannel\?\.request/, "facade 关闭先请求宿主关闭通道");
    assert.match(coordinator, /closeBtn\.onclick = \(\) => this\.closeWorkbenchDialog\(\)/, "注入的移动端 ✕ 走安全关闭");
    assert.match(coordinator, /requestHostClose = \(event: Event\)/, "桌面 ✕/Esc/遮罩由捕获阶段拦截");
    assert.match(coordinator, /hostCloseChannel: this\.workbenchHostCloseChannel/, "通道传入 Workbench");
});
