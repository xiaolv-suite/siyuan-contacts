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

const { OrganizationService } = await import("../src/services/org-service.ts");
const { createLifecycleToken } = await import("../src/domain/lifecycle.ts");

test("OrganizationService: 未初始化 settings 时抛出明确中文错误", async () => {
    const token = createLifecycleToken();
    const service = new OrganizationService({
        plugin: {} as any,
        settings: null,
        lifecycleToken: token,
        isLifecycleActive: () => true,
    });

    await assert.rejects(
        () => service.createOrganization("测试组织"),
        /人脉工作空间尚未初始化/,
    );
    await assert.rejects(
        () => service.listOrganizationMembers("org-doc-1"),
        /人脉工作空间尚未初始化/,
    );
    await assert.rejects(
        () => service.removeOrganization("org-doc-1"),
        /人脉工作空间尚未初始化/,
    );
});

test("OrganizationService: 生命周期非激活时拦截 profile 读写", async () => {
    const token = createLifecycleToken();
    token.invalidate();
    const service = new OrganizationService({
        plugin: {} as any,
        settings: { notebookId: "nb", avId: "av", dbBlockId: "db" } as any,
        lifecycleToken: token,
        isLifecycleActive: () => false,
    });

    await assert.rejects(
        () => service.loadOrganizationProfile("org-doc-1"),
        /人脉工作空间尚未初始化/,
    );
    await assert.rejects(
        () => service.saveOrganizationProfile("org-doc-1", { name: "测试" }),
        /人脉工作空间尚未初始化/,
    );
});
