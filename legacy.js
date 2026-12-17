(function () {
    "use strict";
    var base = "https://uzbbwvihkfzdbnowhglc.supabase.co";
    var key = "sb_publishable_a6YEwdDOpkZ6BI8pHXVPnQ_WlFMlHmf";
    var storageKey = "sb-uzbbwvihkfzdbnowhglc-auth-token";
    var session = null;
    var busy = false;
    var pantryLists = [];
    var pantryActive = null;

    function el(id) { return document.getElementById(id); }
    function status(message) { el("status").textContent = message; }
    function request(method, path, body, token, done) {
        var xhr = new XMLHttpRequest();
        xhr.open(method, base + path, true);
        xhr.setRequestHeader("apikey", key);
        xhr.setRequestHeader("Authorization", "Bearer " + (token || key));
        if (body !== null) xhr.setRequestHeader("Content-Type", "application/json");
        if (path.indexOf("/rest/v1/") === 0 && (method === "PATCH" || method === "DELETE" ||
            (method === "POST" && path === "/rest/v1/pantry_lists"))) {
            xhr.setRequestHeader("Prefer", "return=representation");
        }
        xhr.onload = function () {
            var data = null;
            try { if (xhr.responseText) data = JSON.parse(xhr.responseText); }
            catch (error) { done("Invalid response from server."); return; }
            if (xhr.status < 200 || xhr.status >= 300) {
                done((data && (data.message || data.error_description || data.msg || data.error)) || ("HTTP " + xhr.status));
                return;
            }
            done(null, data);
        };
        xhr.onerror = function () { done("Network error. Check your connection and try again."); };
        xhr.ontimeout = function () { done("Request timed out. Please try again."); };
        xhr.timeout = 30000;
        xhr.send(body === null ? null : JSON.stringify(body));
    }
    function saveSession(value) {
        if (value && !value.expires_at && value.expires_in) {
            value.expires_at = Math.floor(Date.now() / 1000) + Number(value.expires_in);
        }
        try {
            if (value) localStorage.setItem(storageKey, JSON.stringify(value));
            else localStorage.removeItem(storageKey);
            session = value;
            return true;
        } catch (error) {
            status("Unable to save the session. Enable browser storage and try again.");
            return false;
        }
    }
    function token(done) {
        if (!session || !session.access_token) { done("Please sign in."); return; }
        if (session.expires_at && session.expires_at > Date.now() / 1000 + 60) {
            done(null, session.access_token);
            return;
        }
        if (!session.refresh_token) { done("Session expired. Please sign in again."); return; }
        request("POST", "/auth/v1/token?grant_type=refresh_token", { refresh_token: session.refresh_token }, null, function (err, data) {
            if (err) { done("Session refresh failed: " + err); return; }
            if (!data || !data.access_token || !data.refresh_token || !data.user) { done("Invalid session response."); return; }
            if (!saveSession(data)) { done("Unable to save the refreshed session."); return; }
            done(null, data.access_token);
        });
    }
    function api(method, path, body, done) {
        token(function (err, accessToken) {
            if (err) { done(err); return; }
            request(method, path, body, accessToken, done);
        });
    }
    function run(action) {
        if (busy) return;
        busy = true;
        status("Working...");
        action(function (err) {
            busy = false;
            status(err || "");
        });
    }
    function showApp() {
        el("login").hidden = true;
        el("app").hidden = false;
        el("user").textContent = "Signed in as " + session.user.email;
        loadAll();
    }
    function showLogin() {
        el("app").hidden = true;
        el("login").hidden = false;
        el("tasks").textContent = "";
        el("notes").textContent = "";
        el("user").textContent = "";
        pantryLists = [];
        pantryActive = null;
        el("pantryLists").textContent = "";
        el("pantryLists").disabled = true;
        el("pantryItems").textContent = "";
        el("pantryListName").value = "";
        el("pantryItemName").value = "";
        el("pantryItemQuantity").value = "1";
        el("pantryItemUnit").value = "";
    }
    function loadAll(notice) {
        run(function (done) {
            api("GET", "/rest/v1/tasks?select=*&user_id=eq." + encodeURIComponent(session.user.id) + "&order=created_at.desc", null, function (err, tasks) {
                var taskError = err || (!Array.isArray(tasks) ? "invalid response" : "");
                if (!taskError) renderTasks(tasks);
                api("GET", "/rest/v1/notes?select=*&user_id=eq." + encodeURIComponent(session.user.id) + "&order=updated_at.desc", null, function (noteErr, notes) {
                    var noteError = noteErr || (!Array.isArray(notes) ? "invalid response" : "");
                    if (!noteError) renderNotes(notes);
                    var messages = [];
                    if (notice) messages.push(notice);
                    if (taskError) messages.push("Could not load tasks: " + taskError);
                    if (noteError) messages.push("Could not load notes: " + noteError);
                    done(messages.join(" "));
                });
            });
        });
    }
    function item(container, title, detail) {
        var box = document.createElement("div");
        var heading = document.createElement("h3");
        var text = document.createElement("p");
        box.className = "item";
        heading.textContent = title;
        text.textContent = detail;
        box.appendChild(heading);
        box.appendChild(text);
        container.appendChild(box);
        return box;
    }
    function button(parent, label, action) {
        var control = document.createElement("button");
        control.type = "button";
        control.textContent = label;
        control.onclick = action;
        parent.appendChild(control);
    }
    function change(table, id, method, data) {
        run(function (done) {
            var path = "/rest/v1/" + table + "?id=eq." + encodeURIComponent(id) + "&user_id=eq." + encodeURIComponent(session.user.id);
            api(method, path, data, function (err, changed) {
                if (err) { done("Could not save: " + err); return; }
                if (!Array.isArray(changed) || changed.length !== 1) {
                    done("The item could not be saved. Refresh and try again.");
                    return;
                }
                if (table === "tasks" && method === "DELETE") {
                    var reminderPath = "/rest/v1/push_reminders?user_id=eq." + encodeURIComponent(session.user.id) +
                        "&item_type=eq.task&item_id=eq." + encodeURIComponent(id);
                    api("DELETE", reminderPath, null, function (reminderErr) {
                        done();
                        loadAll(reminderErr ? "Task deleted, but reminders could not be cleared: " + reminderErr : "");
                    });
                    return;
                }
                done();
                loadAll();
            });
        });
    }
    function renderTasks(tasks) {
        var list = el("tasks");
        list.textContent = "";
        tasks.forEach(function (task) {
            var box = item(list, task.title, (task.completed ? "Completed" : "Open") + (task.due_date ? " - Due " + task.due_date : ""));
            button(box, task.completed ? "Reopen" : "Complete", function () { change("tasks", task.id, "PATCH", { completed: !task.completed }); });
            button(box, "Edit title", function () {
                var title = window.prompt("Task title", task.title);
                if (title !== null && title.trim()) change("tasks", task.id, "PATCH", { title: title.trim() });
            });
            button(box, "Delete", function () {
                if (window.confirm("Delete this task?")) change("tasks", task.id, "DELETE", null);
            });
        });
        if (!tasks.length) list.textContent = "No tasks.";
    }
    function renderNotes(notes) {
        var list = el("notes");
        list.textContent = "";
        notes.forEach(function (note) {
            var box = item(list, (note.pinned ? "Pinned: " : "") + note.title, note.content || "");
            button(box, "Edit", function () {
                var title = window.prompt("Note title", note.title);
                if (title === null || !title.trim()) return;
                var content = window.prompt("Note content", note.content || "");
                if (content !== null) change("notes", note.id, "PATCH", { title: title.trim(), content: content, updated_at: new Date().toISOString() });
            });
            button(box, note.pinned ? "Unpin" : "Pin", function () { change("notes", note.id, "PATCH", { pinned: !note.pinned }); });
            button(box, "Delete", function () {
                if (window.confirm("Delete this note?")) change("notes", note.id, "DELETE", null);
            });
        });
        if (!notes.length) list.textContent = "No notes.";
    }
    function loadPantryItems(done) {
        el("pantryItems").textContent = "";
        if (!pantryActive) {
            el("pantryItems").textContent = "Select or create a shopping list.";
            done();
            return;
        }
        var path = "/rest/v1/pantry_items?select=*&list_id=eq." + encodeURIComponent(pantryActive.id) +
            "&user_id=eq." + encodeURIComponent(pantryActive.user_id) + "&order=created_at.asc";
        api("GET", path, null, function (err, items) {
            if (err || !Array.isArray(items)) { done("Could not load Pantry items: " + (err || "invalid response")); return; }
            renderPantryItems(items);
            done();
        });
    }
    function loadPantry(preferredId) {
        run(function (done) {
            api("GET", "/rest/v1/pantry_lists?select=*&order=created_at.asc", null, function (err, lists) {
                if (err || !Array.isArray(lists)) {
                    pantryActive = null;
                    pantryLists = [];
                    el("pantryLists").textContent = "";
                    el("pantryLists").disabled = true;
                    el("pantryItems").textContent = "";
                    done("Could not load Pantry lists: " + (err || "invalid response"));
                    return;
                }
                pantryLists = lists;
                pantryActive = null;
                var select = el("pantryLists");
                select.textContent = "";
                lists.forEach(function (list) {
                    var option = document.createElement("option");
                    option.value = list.id;
                    option.textContent = list.name + (list.household_id ? " (shared)" : " (personal)");
                    select.appendChild(option);
                    if (list.id === preferredId) pantryActive = list;
                });
                if (!pantryActive && lists.length) pantryActive = lists[0];
                select.disabled = !pantryActive;
                if (pantryActive) select.value = pantryActive.id;
                loadPantryItems(done);
            });
        });
    }
    function pantryChange(id, method, data) {
        var list = pantryActive;
        if (!list) { status("Select a shopping list first."); return; }
        run(function (done) {
            var path = "/rest/v1/pantry_items?id=eq." + encodeURIComponent(id) +
                "&list_id=eq." + encodeURIComponent(list.id) + "&user_id=eq." + encodeURIComponent(list.user_id);
            api(method, path, data, function (err, changed) {
                if (err) { done("Could not save Pantry item: " + err); return; }
                if (!Array.isArray(changed) || changed.length !== 1) {
                    done("The Pantry item could not be saved. Refresh and try again.");
                    return;
                }
                loadPantryItems(done);
            });
        });
    }
    function renderPantryItems(items) {
        var container = el("pantryItems");
        container.textContent = "";
        items.forEach(function (entry) {
            var box = item(container, entry.name, (entry.checked ? "In cart" : "To buy") +
                " - " + entry.quantity + (entry.unit ? " " + entry.unit : ""));
            button(box, entry.checked ? "Remove from cart" : "Add to cart", function () {
                pantryChange(entry.id, "PATCH", { checked: !entry.checked });
            });
            button(box, "Edit", function () {
                var name = window.prompt("Item name", entry.name);
                if (name === null) return;
                var quantity = window.prompt("Quantity", String(entry.quantity));
                if (quantity === null) return;
                var unit = window.prompt("Unit", entry.unit || "");
                if (unit === null) return;
                var amount = Number(quantity);
                if (!name.trim() || name.trim().length > 200 || !quantity.trim() || !isFinite(amount) || amount <= 0) {
                    status("Enter an item name and a quantity greater than zero.");
                    return;
                }
                pantryChange(entry.id, "PATCH", { name: name.trim(), quantity: amount, unit: unit.trim() });
            });
            button(box, "Delete", function () {
                if (window.confirm("Remove this item from the shopping list?")) pantryChange(entry.id, "DELETE", null);
            });
        });
        if (!items.length) container.textContent = "No items on this list.";
    }
    el("pantryRefresh").onclick = function () { loadPantry(pantryActive && pantryActive.id); };
    el("pantryLists").onchange = function () {
        if (busy) {
            if (pantryActive) el("pantryLists").value = pantryActive.id;
            return;
        }
        var id = el("pantryLists").value;
        pantryActive = null;
        pantryLists.forEach(function (list) { if (list.id === id) pantryActive = list; });
        run(function (done) { loadPantryItems(done); });
    };
    el("pantryListForm").onsubmit = function (event) {
        event.preventDefault();
        var name = el("pantryListName").value.trim();
        if (!name || name.length > 120) { status("Enter a list name of up to 120 characters."); return; }
        run(function (done) {
            api("POST", "/rest/v1/pantry_lists", { user_id: session.user.id, name: name }, function (err, created) {
                if (err) { done("Could not create Pantry list: " + err); return; }
                if (!Array.isArray(created) || created.length !== 1 || !created[0].id) {
                    done("List creation returned an invalid response. Refresh Pantry before retrying.");
                    return;
                }
                el("pantryListName").value = "";
                done();
                loadPantry(created[0].id);
            });
        });
    };
    el("pantryItemForm").onsubmit = function (event) {
        event.preventDefault();
        if (!pantryActive) { status("Load and select a shopping list first."); return; }
        var name = el("pantryItemName").value.trim();
        var quantity = el("pantryItemQuantity").value.trim();
        var amount = Number(quantity);
        if (!name || name.length > 200 || !quantity || !isFinite(amount) || amount <= 0) {
            status("Enter an item name and a quantity greater than zero.");
            return;
        }
        var list = pantryActive;
        run(function (done) {
            api("POST", "/rest/v1/pantry_items", {
                user_id: list.user_id, list_id: list.id, name: name,
                quantity: amount, unit: el("pantryItemUnit").value.trim()
            }, function (err) {
                if (err) { done("Could not add Pantry item: " + err); return; }
                el("pantryItemName").value = "";
                el("pantryItemQuantity").value = "1";
                el("pantryItemUnit").value = "";
                loadPantryItems(done);
            });
        });
    };
    el("loginForm").onsubmit = function (event) {
        event.preventDefault();
        run(function (done) {
            request("POST", "/auth/v1/token?grant_type=password", { email: el("email").value.trim(), password: el("password").value }, null, function (err, data) {
                if (err) { done("Sign-in failed: " + err); return; }
                if (!data || !data.access_token || !data.refresh_token || !data.user) { done("Invalid sign-in response."); return; }
                if (!saveSession(data)) { done("Unable to save the session."); return; }
                el("password").value = "";
                done();
                showApp();
            });
        });
    };
    el("logout").onclick = function () {
        run(function (done) {
            api("POST", "/auth/v1/logout", null, function (err) {
                if (err) { done("Sign-out failed: " + err); return; }
                if (!saveSession(null)) { done("Unable to clear the session."); return; }
                showLogin();
                done();
            });
        });
    };
    el("refresh").onclick = function () { loadAll(); };
    el("forget").onclick = function () {
        if (busy || !window.confirm("Remove the saved session from this device? This does not sign out other devices.")) return;
        if (saveSession(null)) {
            showLogin();
            status("Session removed from this device.");
        }
    };
    function add(form, table, payload, clear) {
        el(form).onsubmit = function (event) {
            event.preventDefault();
            var data = payload();
            if (!data.title) { status("A title is required."); return; }
            data.user_id = session.user.id;
            run(function (done) {
                api("POST", "/rest/v1/" + table, data, function (err) {
                    if (err) { done("Could not add " + table + ": " + err); return; }
                    clear();
                    done();
                    loadAll();
                });
            });
        };
    }
    add("taskForm", "tasks", function () { return { title: el("taskTitle").value.trim(), notes: "", priority: "Medium", category: "Work", start_date: null, due_date: null }; }, function () { el("taskTitle").value = ""; });
    add("noteForm", "notes", function () { return { title: el("noteTitle").value.trim(), content: el("noteContent").value, category: "Work", pinned: false }; }, function () { el("noteTitle").value = ""; el("noteContent").value = ""; });
    try { session = JSON.parse(localStorage.getItem(storageKey) || "null"); }
    catch (error) { status("Unable to read the saved session. Please sign in."); }
    if (session && session.access_token && session.user && session.user.id) showApp();
}());
