/**
 * 测试辅助：合并读取 PersonDetail 主组件与拆出的 detail/* 子组件源码，
 * 使既有静态契约回归测试在巨石组件模块化拆分后仍按完整组件域严格断言。
 */
import fs from "node:fs";
import path from "node:path";

export function readPersonDetailSources(rootDir = path.resolve(import.meta.dirname, "..")): string {
    const peopleDir = path.join(rootDir, "src", "components", "people");
    const files: string[] = [path.join(peopleDir, "PersonDetail.svelte")];
    const detailDir = path.join(peopleDir, "detail");
    if (fs.existsSync(detailDir)) {
        for (const entry of fs.readdirSync(detailDir).sort()) {
            if (entry.endsWith(".svelte")) {
                files.push(path.join(detailDir, entry));
            }
        }
    }
    return files
        .filter((file) => fs.existsSync(file))
        .map((file) => fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n"))
        .join("\n");
}
