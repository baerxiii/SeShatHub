const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const html = fs.readFileSync(path.join(root, "SeShatGolfHome.html"), "utf8");
const source = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi)]
    .map(match => match[1]).find(script => script.includes("function createFallbackGolfClient"));
const storageKey = "sb-uzbbwvihkfzdbnowhglc-auth-token";

function setup(options = {}) {
    const calls = [];
    const elements = {};
    const storage = {};
    if (options.session) storage[storageKey] = JSON.stringify(options.session);
    function element() {
        return {
            value: "", innerHTML: "", textContent: "", files: [],
            classList: { add() {}, remove() {} },
            listeners: {},
            addEventListener(type, handler) { this.listeners[type] = handler; }
        };
    }
    function getElement(id) {
        if (!elements[id]) elements[id] = element();
        return elements[id];
    }
    const document = {
        getElementById: getElement,
        querySelectorAll: () => [],
        addEventListener() {},
        createElement(tag) {
            if (tag === "canvas") {
                return { getContext: () => ({ drawImage() {} }), toDataURL: () => "data:image/jpeg;base64,photo" };
            }
            return element();
        }
    };
    function XHR() { this.headers = {}; }
    XHR.prototype.open = function(method, url) { this.method = method; this.url = url; };
    XHR.prototype.setRequestHeader = function(name, value) { this.headers[name] = value; };
    XHR.prototype.send = function(body) {
        const request = { method: this.method, url: this.url, headers: this.headers, body: body && JSON.parse(body) };
        calls.push(request);
        const response = options.respond ? options.respond(request) : { status: 200, data: [] };
        if (response.networkError) { this.onerror(); return; }
        this.status = response.status || 200;
        this.responseText = response.data === undefined ? "" : JSON.stringify(response.data);
        this.onload();
    };
    function FileReader() {}
    FileReader.prototype.readAsDataURL = function() { this.result = "data:image/jpeg;base64,input"; this.onload(); };
    function Image() { this.width = 100; this.height = 100; }
    Object.defineProperty(Image.prototype, "src", { set() { this.onload(); } });
    const navigator = {
        userAgent: options.userAgent || "Mozilla/5.0 (iPad; CPU OS 9_3 like Mac OS X)"
    };
    const window = {
        seshat: options.sharedClient ? { supabase: options.sharedClient } : undefined,
        addEventListener() {}
    };
    if (options.fetch) window.fetch = options.fetch;
    const context = {
        window, navigator, document, XMLHttpRequest: XHR, FileReader, Image, Promise,
        localStorage: {
            getItem: key => storage[key] || null,
            setItem: (key, value) => { storage[key] = value; },
            key: index => Object.keys(storage)[index],
            get length() { return Object.keys(storage).length; }
        },
        console
    };
    if (options.geolocation) navigator.geolocation = options.geolocation;
    const instrumented = source.replace(
        "    loadBaseData();",
        "    window.golfTest = { client: sb, fallback: useGolfFallback, state: state, load: loadBaseData, setStrokes: setStrokes, getPosition: getCurrentPosition };"
    );
    vm.runInNewContext(instrumented, context);
    return { api: window.golfTest, elements, getElement, calls, storage };
}

const session = {
    access_token: "test-access",
    refresh_token: "test-refresh",
    expires_at: Math.floor(Date.now() / 1000) + 3600
};

test("iOS 9 and 12 use the compatible client even when a shared client exists", () => {
    for (const version of ["9_3", "12_5"]) {
        const sharedClient = { from: () => ({ update() {} }) };
        const app = setup({ session, sharedClient, userAgent: "iPad OS " + version });
        assert.equal(app.api.fallback, true);
        assert.notEqual(app.api.client, sharedClient);
    }
    const sharedClient = { from: () => ({ update() {} }), rpc() {} };
    assert.equal(setup({ sharedClient, userAgent: "iPad OS 17_0" }).api.client, sharedClient);
});

test("legacy client supports score updates, multi-row inserts, single rows, filters and deletes", async () => {
    const app = setup({
        session,
        respond: request => {
            if (request.method === "DELETE") return { status: 204 };
            return { data: request.method === "POST" && Array.isArray(request.body)
                ? request.body : [{ id: 7, strokes: 4 }] };
        }
    });
    const client = app.api.client;
    const updated = await client.from("golf_scores").update({ strokes: 4 }).eq("id", 7).select().single();
    assert.equal(updated.data.strokes, 4);
    assert.equal(app.calls[0].method, "PATCH");
    assert.match(app.calls[0].url, /id=eq\.7/);
    assert.equal(app.calls[0].headers.Authorization, "Bearer test-access");

    const rows = await client.from("golf_course_holes").insert([{ id: 1 }, { id: 2 }]).select();
    assert.equal(rows.data.length, 2);
    const one = await client.from("golf_scores").insert({ strokes: 4 }).select().single();
    assert.equal(one.data.id, 7);
    const deleted = await client.from("golf_scores").delete().eq("id", 7);
    assert.equal(deleted.error, null);
    assert.equal(app.calls[3].method, "DELETE");
});

test("legacy client refreshes expired sessions before requests", async () => {
    const app = setup({
        session: { ...session, expires_at: 1 },
        respond: request => request.url.includes("grant_type=refresh_token")
            ? { data: { ...session, access_token: "renewed" } }
            : { data: [{ id: 1 }] }
    });
    const result = await app.api.client.from("golf_rounds").select("*");
    assert.equal(result.data[0].id, 1);
    assert.equal(app.calls.length, 2);
    assert.equal(app.calls[1].headers.Authorization, "Bearer renewed");
    assert.equal(JSON.parse(app.storage[storageKey]).access_token, "renewed");
});

test("legacy client retries once with a refreshed token after authentication failure", async () => {
    const app = setup({
        session,
        respond: request => {
            if (request.url.includes("grant_type=refresh_token")) {
                return { data: { ...session, access_token: "renewed" } };
            }
            return request.headers.Authorization === "Bearer renewed"
                ? { data: [{ id: 2 }] } : { status: 401, data: { message: "JWT expired" } };
        }
    });
    const result = await app.api.client.from("golf_scores").select();
    assert.equal(result.data[0].id, 2);
    assert.equal(app.calls.length, 3);
    assert.equal(app.calls[2].headers.Authorization, "Bearer renewed");
});

test("iOS 12 can use native fetch with the compatible client", async () => {
    const requests = [];
    const app = setup({
        session,
        userAgent: "iPad OS 12_5",
        fetch: (url, options) => {
            requests.push({ url, options });
            return Promise.resolve({ ok: true, status: 200, text: () => Promise.resolve('[{"id":4}]') });
        }
    });
    const result = await app.api.client.from("golf_scores").select().single();
    assert.equal(result.data.id, 4);
    assert.equal(requests[0].options.headers.Authorization, "Bearer test-access");
    assert.equal(app.calls.length, 0);
});

test("legacy client reports network errors and rejects ambiguous single results", async () => {
    const offline = setup({ session, respond: () => ({ networkError: true }) });
    const error = await offline.api.client.from("golf_scores").select();
    assert.match(error.error.message, /Network error/);
    const app = setup({ session, respond: () => ({ data: [{ id: 1 }, { id: 2 }] }) });
    const many = await app.api.client.from("golf_scores").select().single();
    assert.match(many.error.message, /Expected one row/);
    const empty = setup({ session, respond: () => ({ status: 204 }) });
    const missing = await empty.api.client.from("golf_scores").insert({}).select().single();
    assert.match(missing.error.message, /received none/);
});

test("failed refresh reports an error without erasing the course list", async () => {
    const app = setup({ session, respond: () => ({ networkError: true }) });
    app.api.state.courses = [{ id: 1, name: "Existing course" }];
    await app.api.load();
    assert.equal(app.api.state.courses[0].name, "Existing course");
    assert.match(app.getElement("global-status").textContent, /Network error/);
});

test("iOS 9 can save and update scores without GPS", async () => {
    const app = setup({
        session,
        respond: request => request.method === "POST" || request.method === "PATCH"
            ? { data: [{ id: 9, ...request.body }] } : { data: [] }
    });
    Object.assign(app.api.state, {
        activeRoundId: 1,
        rounds: [{ id: 1, course_id: 1 }],
        courses: [{ id: 1, name: "Course" }],
        holes: [{ id: 1, course_id: 1, hole_number: 1, par: 4 }],
        players: [{ id: 3, player_name: "Golfer" }]
    });
    await app.api.setStrokes(3, 1, 1);
    await app.api.setStrokes(3, 1, 2);
    const writes = app.calls.filter(call => call.url.includes("/golf_scores"));
    assert.deepEqual(writes.map(call => call.method), ["POST", "PATCH"]);
    assert.equal(writes[1].body.strokes, 2);
    assert.match(app.elements["scorecard-shot-reading"].innerHTML, /GPS location was unavailable/);
});

test("legacy GPS requests and photo saves use the device and compatible client", async () => {
    const app = setup({
        session,
        geolocation: { getCurrentPosition: success => success({ coords: { latitude: 49, longitude: -119, accuracy: 10 } }) },
        respond: request => request.method === "POST" ? { data: [{ id: 10, ...request.body }] } : { data: [] }
    });
    const position = await app.api.getPosition();
    assert.equal(position.coords.latitude, 49);
    app.getElement("gps-photo-file").files = [{ name: "photo.jpg" }];
    app.getElement("gps-hole-select").value = "1";
    app.elements["capture-gps-photo-btn"].listeners.click();
    for (let i = 0; i < 10 && !app.elements["gps-photo-status"].textContent.includes("Saved GPS photo"); i++) {
        await new Promise(resolve => setImmediate(resolve));
    }
    const photo = app.calls.find(call => call.url.includes("/golf_gps_photos") && call.method === "POST");
    assert.equal(photo.body.latitude, 49);
    assert.equal(photo.body.photo_url, "data:image/jpeg;base64,photo");
    assert.match(app.elements["gps-photo-status"].textContent, /Saved GPS photo/);
});

test("legacy GPS shot falls back to a normal insert if the RPC is unavailable", async () => {
    const app = setup({
        session,
        geolocation: { getCurrentPosition: success => success({ coords: { latitude: 49, longitude: -119, accuracy: 10 } }) },
        respond: request => {
            if (request.url.includes("/rpc/")) return { status: 404, data: { message: "RPC unavailable" } };
            if (request.method === "POST") return { data: [{ id: 10, ...request.body }] };
            return { data: [] };
        }
    });
    Object.assign(app.api.state, { activeRoundId: 1, rounds: [{ id: 1, course_id: 1 }] });
    app.getElement("gps-player-select").value = "3";
    app.getElement("gps-hole-select").value = "1";
    app.elements["mark-gps-shot-btn"].listeners.click();
    for (let i = 0; i < 10 && !app.getElement("gps-status").textContent.includes("Marked Shot"); i++) {
        await new Promise(resolve => setImmediate(resolve));
    }
    const shot = app.calls.find(call => call.url.includes("/golf_shots") && call.method === "POST");
    assert.equal(shot.body.latitude, 49);
    assert.equal(shot.body.player_id, 3);
    assert.match(app.getElement("gps-status").textContent, /Marked Shot #1/);
});

test("legacy Hub offers a Golf link after sign in", () => {
    const legacy = fs.readFileSync(path.join(root, "legacy.html"), "utf8");
    assert.match(legacy, /href="SeShatGolfHome\.html"/);
    assert.match(legacy, /id="app" hidden/);
});
