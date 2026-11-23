import { compile } from 'svelte/compiler';
import fs from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import ts from 'typescript';

const mockSiyuanUrl = 'data:text/javascript,' + encodeURIComponent(`
export class Plugin {
    constructor() {
        this.name = 'siyuan-contacts';
        this.app = { appId: 'mock-app' };
        this.eventBus = { on: () => {}, off: () => {} };
        this.i18n = {};
    }
}
export function getFrontend() { return 'desktop'; }
export function openTab() {}
export function confirm() {}
export function showMessage() {}
export function fetchPost() { return Promise.resolve({ code: 0, data: null }); }
export function fetchSyncPost() { return { code: 0, data: null }; }
export class Dialog {
    constructor() { this.element = { querySelector: () => null }; }
    destroy() {}
}
`);

export async function resolve(specifier, context, nextResolve) {
    if (specifier === 'siyuan') {
        return {
            url: mockSiyuanUrl,
            shortCircuit: true,
        };
    }
    if (specifier.startsWith('.') || specifier.startsWith('/')) {
        const parentPath = context.parentURL ? fileURLToPath(context.parentURL) : process.cwd();
        const parentDir = path.dirname(parentPath);
        const resolvedPath = path.resolve(parentDir, specifier);
        for (const ext of ['', '.ts', '.js', '.svelte', '.json', '/index.ts', '/index.js']) {
            const candidate = resolvedPath + ext;
            if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
                return {
                    url: pathToFileURL(candidate).href,
                    shortCircuit: true,
                };
            }
        }
    }
    return nextResolve(specifier, context);
}

export async function load(url, context, nextLoad) {
    if (url.endsWith('.svelte')) {
        const filePath = fileURLToPath(url);
        const source = fs.readFileSync(filePath, 'utf8');
        const compiled = compile(source, {
            filename: filePath,
            generate: 'server',
        });
        return {
            format: 'module',
            shortCircuit: true,
            source: compiled.js.code,
        };
    }
    if (url.endsWith('.ts')) {
        const filePath = fileURLToPath(url);
        const source = fs.readFileSync(filePath, 'utf8');
        const result = ts.transpileModule(source, {
            compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext },
        });
        return {
            format: 'module',
            shortCircuit: true,
            source: result.outputText,
        };
    }
    if (url.endsWith('.json')) {
        const filePath = fileURLToPath(url);
        const source = fs.readFileSync(filePath, 'utf8');
        return {
            format: 'module',
            shortCircuit: true,
            source: `export default ${source};`,
        };
    }
    return nextLoad(url, context);
}
