const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

function createWorker() {
    const listeners = new Map(), stores = new Map();
    let offline = false, skipped = false, claimed = false;
    const makeCache = name => {
        if (!stores.has(name)) stores.set(name, new Map());
        const values = stores.get(name);
        return {
            put: async (request, response) => values.set(new URL(request.url || request).href, response),
            match: async (request, options = {}) => {
                const url = new URL(request.url || request).href;
                if (values.has(url)) return values.get(url);
                if (options.ignoreSearch) {
                    const path = new URL(url); path.search = "";
                    return [...values].find(([key]) => {
                        const candidate = new URL(key); candidate.search = "";
                        return candidate.href === path.href;
                    })?.[1];
                }
                return undefined;
            }
        };
    };
    const self = {
        location: {href:"https://pantry.example/service-worker.js", origin:"https://pantry.example"},
        clients: {claim:async () => { claimed = true; }},
        skipWaiting:async () => { skipped = true; },
        addEventListener: (name, handler) => listeners.set(name, handler)
    };
    const context = {
        self, URL, Request, AbortController, setTimeout, clearTimeout, console,
        caches: {
            open: async name => makeCache(name),
            keys: async () => [...stores.keys()],
            delete: async name => stores.delete(name)
        },
        fetch: async request => {
            if (offline) throw new Error("offline");
            const type = new URL(request.url).origin === self.location.origin ? "basic" : "opaque";
            return {ok:type === "basic", type, clone() { return this; }};
        }
    };
    vm.runInNewContext(fs.readFileSync(require.resolve("../service-worker.js"), "utf8"), context);
    return {
        listeners, stores,
        setOffline: value => { offline = value; },
        state: () => ({skipped, claimed})
    };
}

test("service worker caches Pantry assets and serves them when offline", async () => {
    const worker = createWorker();
    worker.stores.set("seshat-pantry-shell-v7", new Map());
    const pending = [];
    worker.listeners.get("install")({waitUntil: promise => pending.push(promise)});
    await Promise.all(pending);
    const cache = worker.stores.get("seshat-pantry-shell-v7");
    for (const asset of ["pantry.html", "pantry.js", "pantry.css", "recipe-quantities.js", "_offline/supabase-js-v2.js"]) {
        assert.ok(cache.has(new URL(asset, "https://pantry.example/service-worker.js").href), asset);
    }
    assert.equal(cache.get("https://pantry.example/_offline/supabase-js-v2.js").type, "opaque");
    assert.equal(worker.state().skipped, true);

    worker.setOffline(true);
    let responsePromise;
    worker.listeners.get("fetch")({
        request: new Request("https://pantry.example/pantry.css?v=offline"),
        respondWith: promise => { responsePromise = promise; }
    });
    const response = await responsePromise;
    assert.equal(response.type, "basic");
});

test("service worker activation only removes old Pantry shell caches", async () => {
    const worker = createWorker();
    worker.stores.set("seshat-pantry-shell-v7", new Map());
    worker.stores.set("seshat-pantry-shell-old", new Map());
    worker.stores.set("other-app-cache", new Map());
    const pending = [];
    worker.listeners.get("activate")({waitUntil: promise => pending.push(promise)});
    await Promise.all(pending);
    assert.deepEqual([...worker.stores.keys()].sort(), ["other-app-cache", "seshat-pantry-shell-v7"]);
    assert.equal(worker.state().claimed, true);
});
