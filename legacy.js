(function () {
    "use strict";
    var base = "https://uzbbwvihkfzdbnowhglc.supabase.co";
    var key = "sb_publishable_a6YEwdDOpkZ6BI8pHXVPnQ_WlFMlHmf";
    var storageKey = "sb-uzbbwvihkfzdbnowhglc-auth-token";
    var session = null;
    var busy = false;

    function el(id) { return document.getElementById(id); }
    function status(message) { el("status").textContent = message; }
    function request(method, path, body, token, done) {
        var xhr = new XMLHttpRequest();
        xhr.open(method, base + path, true);
        xhr.setRequestHeader("apikey", key);
        xhr.setRequestHeader("Authorization", "Bearer " + (token || key));
        if (body !== null) xhr.setRequestHeader("Content-Type", "application/json");
        if (path.indexOf("/rest/v1/") === 0 && (method === "PATCH" || method === "DELETE")) {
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
