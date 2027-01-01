// The guard that keeps page fetches away from internal addresses.
import assert from "node:assert/strict";
import test from "node:test";
import { isFetchableUrl, isPublicAddress, safeFetch } from "../../services/search/urlSafety";
import { createPageFetcher } from "../../services/search/pageFetcher";

test("internal addresses are refused in every notation", () => {
    for (const url of [
        "http://[::ffff:127.0.0.1]/", "http://[::ffff:7f00:1]/", "http://[fd00::1]/", "http://[fe80::1]/", "http://[::1]/", "http://[::]/", "http://[64:ff9b::7f00:1]/",
        "http://2130706433/", "http://0x7f.1/", "http://100.64.0.1/", "http://localhost./", "http://api.localhost/", "http://127.0.0.1:27017/",
    ]) assert.equal(isFetchableUrl(url), false, url);
    for (const url of ["https://example.com/", "http://8.8.8.8/", "http://[2606:4700::1111]/"]) assert.equal(isFetchableUrl(url), true, url);
    assert.equal(isPublicAddress("not an address"), false);
});

const names: Record<string, string[]> = { "good.example": ["93.184.216.34"], "inside.example": ["127.0.0.1"], "mixed.example": ["93.184.216.34", "10.0.0.5"] };
const resolve = async (host: string) => names[host] ?? [];

test("a public name that points inside is refused before anything is sent", async () => {
    const fetchFn = (async () => assert.fail("must not be fetched")) as typeof fetch;
    for (const host of ["inside.example", "mixed.example", "unknown.example"]) {
        await assert.rejects(safeFetch(`http://${host}/`, {}, { fetchFn, resolve }), /not a public/, host);
    }
});

test("every redirect is checked, and public ones are followed", async () => {
    const visited: string[] = [];
    const redirectTo = (target: string) => (async (url: string, init: RequestInit) => {
        visited.push(url);
        assert.equal(init.redirect, "manual");
        return url.endsWith("/start") ? new Response(null, { status: 302, headers: { location: target } }) : new Response("page");
    }) as typeof fetch;
    for (const target of ["http://127.0.0.1:27017/", "http://inside.example/", "file:///etc/passwd"]) {
        await assert.rejects(safeFetch("http://good.example/start", {}, { fetchFn: redirectTo(target), resolve }), /not a public/, target);
    }
    assert.ok(visited.every((url) => url === "http://good.example/start"));

    const page = await createPageFetcher({ timeoutMs: 1000, maxBytes: 100 }, redirectTo("/next"), resolve)("http://good.example/start");
    assert.deepEqual(page, { status: 200, body: "page" });
    const loop = (async () => new Response(null, { status: 302, headers: { location: "/start" } })) as typeof fetch;
    await assert.rejects(safeFetch("http://good.example/start", {}, { fetchFn: loop, resolve }), /Too many redirects/);
});
