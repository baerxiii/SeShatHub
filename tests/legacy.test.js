const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

const source = fs.readFileSync(path.join(__dirname, "../legacy.js"), "utf8");
const storageKey = "sb-uzbbwvihkfzdbnowhglc-auth-token";

function setup(initialSession, respond) {
    const ids = ["status", "login", "app", "user", "tasks", "notes", "loginForm", "email", "password",
        "logout", "forget", "refresh", "taskForm", "taskTitle", "noteForm", "noteTitle", "noteContent",
        "pantryRefresh", "pantryLists", "pantryItems", "pantryListForm", "pantryListName",
        "pantryItemForm", "pantryItemName", "pantryItemQuantity", "pantryItemUnit"];
    function element() {
        return {
            children: [], value: "", hidden: false, textContent: "",
            appendChild(child) { this.children.push(child); }
        };
    }
    const elements = {};
    ids.forEach(id => { elements[id] = element(); });
    const storage = {};
    if (initialSession) storage[storageKey] = JSON.stringify(initialSession);
    const requests = [];
    function XHR() {}
    XHR.prototype.open = function (method, url) { this.method = method; this.url = url; };
    XHR.prototype.setRequestHeader = function () {};
    XHR.prototype.send = function (body) {
        requests.push({ method: this.method, url: this.url, body: body && JSON.parse(body) });
        const result = respond(this.method, this.url, body && JSON.parse(body));
        if (result.networkError) { this.onerror(); return; }
        this.status = result.status || 200;
        this.responseText = result.data === undefined ? "" : JSON.stringify(result.data);
        this.onload();
    };
    const context = {
        document: { getElementById: id => elements[id], createElement: element },
        localStorage: {
            getItem: key => storage[key] || null,
            setItem: (key, value) => { storage[key] = value; },
            removeItem: key => { delete storage[key]; }
        },
        XMLHttpRequest: XHR,
        window: { confirm: () => true, prompt: () => null }
    };
    vm.runInNewContext(source, context);
    return { elements, requests, storage };
}

function session(expiresAt) {
    return { access_token: "access", refresh_token: "refresh", expires_at: expiresAt, user: { id: "user-1", email: "test@example.com" } };
}
const future = Math.floor(Date.now() / 1000) + 3600;
const submit = el => el.onsubmit({ preventDefault() {} });

test("sign in and create task and note with compatible defaults", () => {
    const app = setup(null, (method, url) => {
        if (url.includes("grant_type=password")) return { data: session(future) };
        if (method === "GET") return { data: [] };
        return { status: 201 };
    });
    app.elements.email.value = "test@example.com";
    app.elements.password.value = "password";
    submit(app.elements.loginForm);
    assert.equal(app.elements.app.hidden, false);
    assert.equal(app.elements.password.value, "");
    assert.equal(JSON.parse(app.storage[storageKey]).user.id, "user-1");
    app.elements.taskTitle.value = "  Call  ";
    submit(app.elements.taskForm);
    app.elements.noteTitle.value = "Note";
    app.elements.noteContent.value = "Body";
    submit(app.elements.noteForm);
    const writes = app.requests.filter(r => r.method === "POST" && r.url.includes("/rest/v1/"));
    assert.deepEqual(JSON.parse(JSON.stringify(writes[0].body)), {
        title: "Call", notes: "", priority: "Medium", category: "Work", start_date: null, due_date: null, user_id: "user-1"
    });
    assert.equal(writes[1].body.content, "Body");
    assert.equal(writes[1].body.category, "Work");
});

test("refreshes expired sessions and displays text without HTML interpretation", () => {
    const app = setup(session(1), (method, url) => {
        if (url.includes("grant_type=refresh_token")) return { data: session(future) };
        if (url.includes("/tasks?")) return { data: [{ id: 1, title: "<img src=x>", completed: false }] };
        return { data: [] };
    });
    assert.equal(app.requests.filter(r => r.url.includes("grant_type=refresh_token")).length, 1);
    assert.equal(app.elements.tasks.children[0].children[0].textContent, "<img src=x>");
    assert.equal(JSON.parse(app.storage[storageKey]).expires_at, future);
});

test("reports a task load failure without hiding notes", () => {
    const app = setup(session(future), (method, url) => {
        if (url.includes("/tasks?")) return { status: 500, data: { message: "unavailable" } };
        return { data: [{ id: 2, title: "Saved", content: "Note" }] };
    });
    assert.match(app.elements.status.textContent, /Could not load tasks: unavailable/);
    assert.equal(app.elements.notes.children[0].children[0].textContent, "Saved");
});

test("deleting a task clears reminders and reports cleanup errors", () => {
    const app = setup(session(future), (method, url) => {
        if (url.includes("push_reminders")) return { status: 500, data: { message: "cleanup failed" } };
        if (method === "DELETE") return { data: [{ id: 3 }] };
        if (url.includes("/tasks?")) return { data: [{ id: 3, title: "Task" }] };
        return { data: [] };
    });
    app.elements.tasks.children[0].children[4].onclick();
    assert.match(app.elements.status.textContent, /Task deleted, but reminders could not be cleared: cleanup failed/);
    assert.ok(app.requests.some(r => r.method === "DELETE" && r.url.includes("item_id=eq.3")));
});

test("reports a missing or inaccessible item instead of claiming a save", () => {
    const app = setup(session(future), (method, url) => {
        if (method === "PATCH") return { data: [] };
        if (url.includes("/tasks?")) return { data: [{ id: 3, title: "Task" }] };
        return { data: [] };
    });
    app.elements.tasks.children[0].children[2].onclick();
    assert.match(app.elements.status.textContent, /could not be saved/);
});
    test("loads shared lists and adds and checks items using the list owner's identity", () => {
        const app = setup(session(future), (method, url) => {
            if (url.includes("/pantry_lists?")) return { data: [{ id: "list-1", user_id: "owner-1", name: "Shared", household_id: "house-1" }] };
            if (url.includes("/pantry_items?") && method === "GET") return { data: [{ id: "item-1", name: "Milk", quantity: 2, unit: "L", checked: false }] };
            if (method === "PATCH") return { data: [{ id: "item-1" }] };
            return { data: [] };
        });
        app.elements.pantryRefresh.onclick();
        assert.match(app.elements.pantryLists.children[0].textContent, /shared/);
        app.elements.pantryItemName.value = "Bread";
        app.elements.pantryItemQuantity.value = "2";
        app.elements.pantryItemUnit.value = "loaves";
        submit(app.elements.pantryItemForm);
        const add = app.requests.find(r => r.method === "POST" && r.url.endsWith("/pantry_items"));
        assert.deepEqual(JSON.parse(JSON.stringify(add.body)), { user_id: "owner-1", list_id: "list-1", name: "Bread", quantity: 2, unit: "loaves" });
        app.elements.pantryItems.children[0].children[2].onclick();
        const update = app.requests.find(r => r.method === "PATCH");
        assert.match(update.url, /list_id=eq.list-1&user_id=eq.owner-1/);
        assert.equal(update.body.checked, true);
    });

    test("selects newly created list and rejects invalid quantities", () => {
        const app = setup(session(future), (method, url) => {
            if (method === "POST" && url.endsWith("/pantry_lists")) return { data: [{ id: "new" }] };
            if (url.includes("/pantry_lists?")) return { data: [
                { id: "old", user_id: "user-1", name: "Old" },
                { id: "new", user_id: "user-1", name: "New" }
            ] };
            return { data: [] };
        });
        app.elements.pantryListName.value = "New";
        submit(app.elements.pantryListForm);
        assert.equal(app.elements.pantryLists.value, "new");
        app.elements.pantryItemName.value = "Eggs";
        app.elements.pantryItemQuantity.value = "0";
        submit(app.elements.pantryItemForm);
        assert.match(app.elements.status.textContent, /quantity greater than zero/);
        assert.equal(app.requests.filter(r => r.method === "POST" && r.url.endsWith("/pantry_items")).length, 0);
    });

    test("failed pantry load clears the old selection and prevents writes", () => {
        let fail = false;
        const app = setup(session(future), (method, url) => {
            if (url.includes("/pantry_lists?")) return fail
                ? { status: 500, data: { message: "offline" } }
                : { data: [{ id: "list-1", user_id: "user-1", name: "List" }] };
            return { data: [] };
        });
        app.elements.pantryRefresh.onclick();
        fail = true;
        app.elements.pantryRefresh.onclick();
        app.elements.pantryItemName.value = "Milk";
        app.elements.pantryItemQuantity.value = "1";
        submit(app.elements.pantryItemForm);
        assert.match(app.elements.status.textContent, /select a shopping list/i);
        assert.equal(app.requests.filter(r => r.method === "POST" && r.url.endsWith("/pantry_items")).length, 0);
    });
