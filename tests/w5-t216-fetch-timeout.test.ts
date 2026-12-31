import test from "node:test";
import assert from "node:assert/strict";

import { uploadImageAsset, verifyManagedAssetReadable, ASSET_FETCH_TIMEOUT_MS } from "../src/api/assets.ts";
import { fetchLocalMapAssetJson, MAP_ASSET_FETCH_TIMEOUT_MS } from "../src/api/map-asset.ts";
import { createHttpKernelTransport, KernelTransportError } from "../src/api/client.ts";

function hangingFetch(capture: { aborted: boolean; signal: AbortSignal | null }) {
    return ((_input: RequestInfo | URL, init?: RequestInit) => {
        capture.signal = init?.signal ?? null;
        return new Promise((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
                capture.aborted = true;
                reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
            });
        });
    }) as typeof fetch;
}

test("T-W2-16 contacts: assets 上传承接默认超时并 abort 底层 fetch", async () => {
    assert.ok(ASSET_FETCH_TIMEOUT_MS > 0);
    const capture = { aborted: false, signal: null as AbortSignal | null };
    const started = Date.now();
    await assert.rejects(
        () => uploadImageAsset("data:image/png;base64,aGVsbG8=", {
            fetchImpl: hangingFetch(capture),
            timeoutMs: 20,
        }),
        /图片写入资源文件失败.*请求超时/,
    );
    assert.equal(capture.aborted, true);
    assert.ok(capture.signal instanceof AbortSignal);
    assert.ok(Date.now() - started < 1000);
});

test("T-W2-16 contacts: verifyManagedAssetReadable 回读超时 abort 底层 fetch", async () => {
    const capture = { aborted: false, signal: null as AbortSignal | null };
    await assert.rejects(
        () => verifyManagedAssetReadable("assets/demo.png", {
            fetchImpl: hangingFetch(capture),
            timeoutMs: 20,
        }),
        /资源回读失败.*请求超时/,
    );
    assert.equal(capture.aborted, true);
    assert.ok(capture.signal instanceof AbortSignal);
});

test("T-W2-16 contacts: 离线地图候选资源超时 abort 并继续下一候选", async () => {
    assert.ok(MAP_ASSET_FETCH_TIMEOUT_MS > 0);
    const capture = { aborted: false, signal: null as AbortSignal | null };
    const started = Date.now();
    await assert.rejects(
        () => fetchLocalMapAssetJson(["/maps/a.json", "/maps/b.json"], {
            fetchImpl: hangingFetch(capture),
            timeoutMs: 20,
        }),
        /请求超时（20ms）.*\/maps\/b\.json/,
    );
    assert.equal(capture.aborted, true);
    assert.ok(Date.now() - started < 1000);

    const okFetch = (async () => new Response(JSON.stringify({ ok: true }), { status: 200 })) as typeof fetch;
    assert.deepEqual(await fetchLocalMapAssetJson(["/maps/a.json"], { fetchImpl: okFetch, timeoutMs: 200 }), { ok: true });
});

test("T-W2-16 contacts: createHttpKernelTransport 默认超时 abort 底层 fetch", async () => {
    const capture = { aborted: false, signal: null as AbortSignal | null };
    const transport = createHttpKernelTransport({
        baseUrl: "http://127.0.0.1:6806",
        token: "test-token",
        fetchImpl: hangingFetch(capture),
    });
    const started = Date.now();
    await assert.rejects(
        () => transport.post("/api/system/version", {}, { timeoutMs: 20 }),
        (error: unknown) => {
            assert.ok(error instanceof KernelTransportError);
            assert.match(error.message, /请求超时（20ms）/);
            return true;
        },
    );
    assert.equal(capture.aborted, true);
    assert.ok(capture.signal instanceof AbortSignal);
    assert.ok(Date.now() - started < 1000);
});

test("T-W2-16 contacts: 外部 signal 仍可取消 createHttpKernelTransport", async () => {
    const capture = { aborted: false, signal: null as AbortSignal | null };
    const transport = createHttpKernelTransport({
        baseUrl: "http://127.0.0.1:6806",
        token: "test-token",
        fetchImpl: hangingFetch(capture),
    });
    const external = new AbortController();
    const pending = transport.post("/api/system/version", {}, { signal: external.signal, timeoutMs: 5000 });
    external.abort();
    await assert.rejects(() => pending, KernelTransportError);
    assert.equal(capture.aborted, true);
});
