import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";

registerHooks({
    resolve(specifier, context, nextResolve) {
        if (specifier === "siyuan") {
            return {
                shortCircuit: true,
                url: "data:text/javascript," + encodeURIComponent("export function fetchPost(){}"),
            };
        }
        if (specifier.startsWith(".") && context.parentURL?.startsWith("file:")) {
            const candidate = new URL(specifier + ".ts", context.parentURL);
            if (existsSync(fileURLToPath(candidate))) return nextResolve(candidate.href, context);
        }
        return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
        if (url.startsWith("file:") && url.endsWith(".ts")) {
            return {
                shortCircuit: true,
                format: "module",
                source: ts.transpileModule(readFileSync(fileURLToPath(url), "utf8"), {
                    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
                }).outputText,
            };
        }
        return nextLoad(url, context);
    },
});

const { KinshipService } = await import("../src/services/kinship-service.ts");
const { createLifecycleToken } = await import("../src/domain/lifecycle.ts");
const { DisposerRegistry } = await import("../src/libs/disposer.ts");

test("KinshipService: scheduleDefaultFamilyInit 注册至 Disposer 时安全注销", () => {
    const disposer = new DisposerRegistry();
    const token = createLifecycleToken();
    let cancelled = false;

    const fakeWindow = {
        setTimeout: () => 9999,
        clearTimeout: (id: number) => {
            if (id === 9999) cancelled = true;
        },
    };
    const origWindow = globalThis.window;
    globalThis.window = fakeWindow as any;

    try {
        const service = new KinshipService({
            plugin: {} as any,
            settings: { notebookId: "nb", avId: "av", dbBlockId: "db" } as any,
            lifecycleToken: token,
            isLifecycleActive: () => true,
            emitDataChanged: () => {},
        });

        const cancel = service.scheduleDefaultFamilyInit({} as any, 1000);
        disposer.add(cancel);

        assert.equal(cancelled, false);
        disposer.dispose();
        assert.equal(cancelled, true);
    } finally {
        globalThis.window = origWindow;
    }
});

test("KinshipService: dispose 调用自动取消后台排队任务", () => {
    const token = createLifecycleToken();
    let cancelled = false;

    const fakeWindow = {
        setTimeout: () => 8888,
        clearTimeout: (id: number) => {
            if (id === 8888) cancelled = true;
        },
    };
    const origWindow = globalThis.window;
    globalThis.window = fakeWindow as any;

    try {
        const service = new KinshipService({
            plugin: {} as any,
            settings: { notebookId: "nb", avId: "av", dbBlockId: "db" } as any,
            lifecycleToken: token,
            isLifecycleActive: () => true,
            emitDataChanged: () => {},
        });

        service.scheduleDefaultFamilyInit({} as any, 1000);
        assert.equal(cancelled, false);
        service.dispose();
        assert.equal(cancelled, true);
    } finally {
        globalThis.window = origWindow;
    }
});
