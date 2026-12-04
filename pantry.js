(() => {
    "use strict";
    const sb = window.seshat.supabase;
    const get = id => document.getElementById(id);
    if (!sb.storage || typeof sb.rpc !== "function") {
        get("status").textContent = "Pantry could not load its Supabase client. Check your connection or use a modern browser, then reload.";
        get("status").classList.add("status-error");
        get("openDrawer").disabled = true;
        get("historyButton").disabled = true;
        return;
    }
    const bucket = sb.storage.from("pantry-receipts");
    const $ = (tag, className, text) => {
        const el = document.createElement(tag);
        if (className) el.className = className;
        if (text !== undefined) el.textContent = text;
        return el;
    };
    let user, lists = [], items = [], activeId = null, editingId = null, busy = false;
    let checkoutId = null, checkoutListId = null, checkoutIds = [], uploadedPath = null, pendingSave = null;
    const pendingKey = () => "seshat_pantry_pending_trip_" + user.id;

    function showMessage(id, message, error = false) {
        const node = get(id);
        node.textContent = message;
        node.classList.toggle("status-error", error);
    }
    function assertResult(result) {
        if (result.error) throw new Error(result.error.message || "The request failed.");
        return result.data;
    }
    async function run(action, target = "status") {
        if (busy) return;
        busy = true;
        showMessage(target, "");
        try { await action(); }
        catch (error) {
            console.error("Pantry:", error);
            showMessage(target, error.message || "Something went wrong. Please try again.", true);
        } finally { busy = false; }
    }
    const activeList = () => lists.find(list => list.id === activeId);
    function openDrawer() { get("drawer").showModal(); get("openDrawer").setAttribute("aria-expanded", "true"); }
    get("drawer").addEventListener("close", () => get("openDrawer").setAttribute("aria-expanded", "false"));
    get("openDrawer").addEventListener("click", openDrawer);
    get("openDrawerEmpty").addEventListener("click", openDrawer);
    get("closeDrawer").addEventListener("click", () => get("drawer").close());
    get("closeHistory").addEventListener("click", () => get("historyDialog").close());
    get("closeCheckout").addEventListener("click", () => {
        if (pendingSave) { showMessage("checkoutStatus", "Retry saving this trip before closing.", true); return; }
        get("checkoutDialog").close();
    });
    get("checkoutDialog").addEventListener("cancel", event => {
        if (pendingSave) { event.preventDefault(); showMessage("checkoutStatus", "Retry saving this trip before closing.", true); }
    });
    document.querySelector(".close-edit").addEventListener("click", () => get("editDialog").close());

    async function loadLists(preferredId = activeId) {
        lists = assertResult(await sb.from("pantry_lists").select("*").eq("user_id", user.id).order("created_at")) || [];
        activeId = lists.some(list => list.id === preferredId) ? preferredId : (lists[0]?.id || null);
        renderLists();
        await loadItems();
    }
    async function loadItems() {
        items = activeId
            ? assertResult(await sb.from("pantry_items").select("*").eq("user_id", user.id).eq("list_id", activeId).order("created_at")) || []
            : [];
        renderItems();
    }
    function renderLists() {
        const nav = get("listNavigation");
        nav.replaceChildren();
        for (const list of lists) {
            const button = $("button", "", list.name);
            button.type = "button";
            if (list.id === activeId) button.setAttribute("aria-current", "page");
            button.addEventListener("click", () => run(async () => {
                activeId = list.id;
                await loadItems();
                renderLists();
                get("drawer").close();
            }));
            nav.append(button);
        }
        get("listView").hidden = !activeId;
        get("noLists").hidden = !!activeId;
        if (activeList()) get("listTitle").textContent = activeList().name;
    }
    function renderItems() {
        const needed = get("neededItems"), checked = get("checkedItems");
        needed.replaceChildren(); checked.replaceChildren();
        const bought = items.filter(item => item.checked).length;
        get("needCount").textContent = String(items.length - bought);
        get("checkedCount").textContent = String(bought);
        get("listProgress").textContent = `${items.length - bought} needed · ${bought} in your cart`;
        get("checkoutHint").textContent = bought ? `${bought} item${bought === 1 ? "" : "s"} ready to save` : "Check items as you shop.";
        get("checkoutButton").disabled = !bought;
        for (const item of items) {
            const row = $("div", "item" + (item.checked ? " checked" : ""));
            const toggle = $("button", "check", item.checked ? "✓" : "");
            toggle.type = "button";
            toggle.setAttribute("aria-label", `${item.checked ? "Mark as needed" : "Mark as in cart"}: ${item.name}`);
            toggle.addEventListener("click", () => run(async () => {
                assertResult(await sb.from("pantry_items").update({checked: !item.checked}).eq("user_id", user.id).eq("id", item.id));
                await loadItems();
            }));
            const name = $("div", "item-name", item.name);
            if (Number(item.quantity) !== 1 || item.unit) name.append($("small", "", `${item.quantity} ${item.unit || ""}`.trim()));
            const edit = $("button", "quiet-button", "Edit");
            edit.type = "button";
            edit.setAttribute("aria-label", "Edit " + item.name);
            edit.addEventListener("click", () => {
                editingId = item.id;
                get("editName").value = item.name;
                get("editQuantity").value = item.quantity;
                get("editUnit").value = item.unit;
                get("editDialog").showModal();
            });
            const remove = $("button", "quiet-button danger", "×");
            remove.type = "button";
            remove.setAttribute("aria-label", "Remove " + item.name);
            remove.addEventListener("click", () => {
                if (!window.confirm(`Remove "${item.name}" from this list?`)) return;
                run(async () => {
                    assertResult(await sb.from("pantry_items").delete().eq("user_id", user.id).eq("id", item.id));
                    await loadItems();
                });
            });
            row.append(toggle, name, edit, remove);
            (item.checked ? checked : needed).append(row);
        }
        if (!needed.childElementCount) needed.append($("p", "muted", "Nothing needed right now."));
        if (!checked.childElementCount) checked.append($("p", "muted", "Items you check off will appear here."));
    }
    get("newListForm").addEventListener("submit", event => {
        event.preventDefault();
        run(async () => {
            const name = get("newListName").value.trim();
            if (!name) throw new Error("Enter a list name.");
            const id = crypto.randomUUID();
            assertResult(await sb.from("pantry_lists").insert({id, user_id: user.id, name}));
            get("newListName").value = "";
            await loadLists(id);
            get("drawer").close();
            get("itemName").focus();
        }, "drawerStatus");
    });
    get("addItemForm").addEventListener("submit", event => {
        event.preventDefault();
        run(async () => {
            const name = get("itemName").value.trim();
            if (!name) throw new Error("Enter an item name.");
            assertResult(await sb.from("pantry_items").insert({user_id: user.id, list_id: activeId, name}));
            get("itemName").value = "";
            await loadItems();
            get("itemName").focus();
        });
    });
    get("editForm").addEventListener("submit", event => {
        event.preventDefault();
        run(async () => {
            const name = get("editName").value.trim(), quantity = Number(get("editQuantity").value);
            if (!name || !Number.isFinite(quantity) || quantity <= 0) throw new Error("Enter a name and a valid quantity.");
            assertResult(await sb.from("pantry_items").update({name, quantity, unit: get("editUnit").value.trim()}).eq("user_id", user.id).eq("id", editingId));
            get("editDialog").close();
            await loadItems();
        }, "editStatus");
    });
    get("deleteList").addEventListener("click", () => {
        if (!activeList() || !window.confirm(`Delete "${activeList().name}" and all items in it? Shopping history will be kept.`)) return;
        run(async () => {
            assertResult(await sb.from("pantry_lists").delete().eq("user_id", user.id).eq("id", activeId));
            await loadLists(null);
        });
    });

    function addReviewItem(item, extra = false) {
        const row = $("div", "review-item");
        row.dataset.sourceId = item.id || "";
        const top = $("div", "row-top");
        const name = $("input");
        name.value = item.name || ""; name.placeholder = "Item name"; name.required = true; name.maxLength = 200;
        name.setAttribute("aria-label", "Item name");
        top.append(name);
        if (extra) {
            const remove = $("button", "quiet-button danger", "Remove");
            remove.type = "button"; remove.addEventListener("click", () => row.remove()); top.append(remove);
        }
        const fields = $("div", "review-fields");
        for (const [label, value, type] of [["Quantity", item.quantity || 1, "number"], ["Unit", item.unit || "", "text"], ["Line total", item.line_total ?? "", "number"]]) {
            const wrapper = $("label", "", label), input = $("input");
            input.type = type; input.value = value; input.dataset.field = label;
            if (type === "number") { input.min = label === "Quantity" ? "0.01" : "0"; input.step = label === "Quantity" ? "any" : "0.01"; }
            if (label === "Quantity") input.required = true;
            if (label === "Unit") input.maxLength = 40;
            wrapper.append(input); fields.append(wrapper);
        }
        row.append(top, fields); get("reviewItems").append(row);
    }
    get("checkoutButton").addEventListener("click", () => {
        const checked = items.filter(item => item.checked);
        if (!checked.length) return;
        checkoutId = crypto.randomUUID(); checkoutListId = activeId;
        checkoutIds = checked.map(item => item.id); uploadedPath = null; pendingSave = null;
        get("reviewItems").replaceChildren();
        checked.forEach(item => addReviewItem(item));
        get("tripTotal").value = ""; get("receiptFile").value = "";
        get("ocrText").value = ""; get("ocrArea").hidden = true; get("ocrSuggestions").replaceChildren();
        showMessage("checkoutStatus", "");
        get("checkoutDialog").showModal();
    });
    get("addExtra").addEventListener("click", () => addReviewItem({}, true));
    get("receiptFile").addEventListener("change", () => {
        uploadedPath = null; get("ocrArea").hidden = true; get("ocrSuggestions").replaceChildren();
    });

    function scanCandidates(text) {
        return text.split(/\r?\n/).map(line => {
            const match = line.trim().match(/^(.{2,}?)\s+\$?(\d{1,7}[.,]\d{2})\s*$/);
            if (!match || /^(sub\s*total|total|tax|gst|pst|hst|change|cash|debit|credit|balance)\b/i.test(match[1].trim())) return null;
            return {name: match[1].trim(), line_total: match[2].replace(",", ".")};
        }).filter(Boolean).slice(0, 100);
    }
    function showSuggestions() {
        const suggestions = get("ocrSuggestions");
        suggestions.replaceChildren();
        const candidates = scanCandidates(get("ocrText").value);
        if (!candidates.length) { suggestions.append($("p", "hint", "No item suggestions found. You can add items manually.")); return; }
        suggestions.append($("p", "hint", "Optional: add a recognized line as an extra item. Check for duplicates and correct mistakes."));
        candidates.forEach(candidate => {
            const button = $("button", "secondary", `Add ${candidate.name} · $${candidate.line_total}`);
            button.type = "button";
            button.addEventListener("click", () => { addReviewItem(candidate, true); button.disabled = true; });
            suggestions.append(button);
        });
    }
    get("ocrText").addEventListener("change", showSuggestions);
    function loadOcr() {
        if (window.Tesseract) return Promise.resolve();
        return new Promise((resolve, reject) => {
            const script = document.createElement("script");
            script.src = "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js";
            script.onload = resolve;
            script.onerror = () => { script.remove(); reject(new Error("Could not load the scanner. You can enter the receipt manually.")); };
            document.head.append(script);
        });
    }
    function receiptFile() {
        const file = get("receiptFile").files[0];
        if (file && (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 10485760)) {
            throw new Error("Choose a JPEG, PNG or WebP photo no larger than 10 MB.");
        }
        return file;
    }
    get("scanReceipt").addEventListener("click", () => run(async () => {
        const file = receiptFile();
        if (!file) throw new Error("Choose a receipt photo first.");
        showMessage("checkoutStatus", "Loading scanner and reading receipt…");
        get("scanReceipt").disabled = true;
        let worker;
        try {
            await loadOcr();
            worker = await window.Tesseract.createWorker("eng");
            const result = await worker.recognize(file);
            get("ocrText").value = result.data.text;
            get("ocrArea").hidden = false;
            showSuggestions();
            showMessage("checkoutStatus", "Review the recognized text and your receipt carefully.");
        } finally {
            if (worker) await worker.terminate();
            get("scanReceipt").disabled = false;
        }
    }, "checkoutStatus"));
    function collectReview() {
        return Array.from(get("reviewItems").children, row => ({
            source_id: row.dataset.sourceId || null,
            name: row.querySelector(".row-top input").value.trim(),
            quantity: Number(row.querySelector('[data-field="Quantity"]').value),
            unit: row.querySelector('[data-field="Unit"]').value.trim(),
            line_total: row.querySelector('[data-field="Line total"]').value || null
        }));
    }
    function lockReview(locked) {
        get("checkoutForm").querySelectorAll("input, textarea, button:not(#saveTrip)").forEach(el => { el.disabled = locked; });
        get("saveTrip").textContent = locked ? "Retry saving trip" : "Save trip & clear checked items";
    }
    async function submitPending() {
        const result = await sb.rpc("pantry_finish_trip", pendingSave);
        if (result.error) {
            // A database error response confirms the transaction did not commit.
            if (/^(P0001|22|23|42|PGRST)/.test(result.error.code || "")) {
                sessionStorage.removeItem(pendingKey());
                pendingSave = null;
                lockReview(false);
            }
            throw new Error(result.error.message || "Unable to save trip. Retry safely.");
        }
        sessionStorage.removeItem(pendingKey());
        pendingSave = null;
        lockReview(false);
        get("checkoutDialog").close();
        await loadLists(checkoutListId);
        showMessage("status", "Trip saved. Checked items were removed from the list.");
    }
    get("checkoutForm").addEventListener("submit", event => {
        event.preventDefault();
        run(async () => {
            if (pendingSave) { await submitPending(); return; }
            if (typeof sb.rpc !== "function") throw new Error("Checkout requires a modern browser with Supabase support.");
            const review = collectReview();
            if (review.some(item => !item.name || !Number.isFinite(item.quantity) || item.quantity <= 0)) throw new Error("Enter a name and valid quantity for each item.");
            const file = receiptFile();
            if (file && !uploadedPath) {
                const extension = {"image/jpeg":"jpg", "image/png":"png", "image/webp":"webp"}[file.type];
                const path = `${user.id}/${checkoutId}/receipt.${extension}`;
                const result = await bucket.upload(path, file, {contentType: file.type});
                if (result.error) {
                    // A previous upload may have succeeded despite a lost response.
                    const existing = await bucket.createSignedUrl(path, 60);
                    if (existing.error || !existing.data?.signedUrl) throw new Error(result.error.message || "Unable to upload receipt.");
                }
                uploadedPath = path;
            }
            const payload = {
                p_trip_id: checkoutId, p_list_id: checkoutListId, p_item_ids: checkoutIds,
                p_total: get("tripTotal").value || null, p_receipt_path: uploadedPath, p_items: review
            };
            // Persist the immutable request before sending, so a lost response can be retried safely.
            sessionStorage.setItem(pendingKey(), JSON.stringify(payload));
            pendingSave = payload;
            lockReview(true);
            await submitPending();
        }, "checkoutStatus");
    });

    get("historyButton").addEventListener("click", () => run(async () => {
        const dialog = get("historyDialog"), list = get("historyList");
        list.replaceChildren(); showMessage("historyStatus", "Loading…"); dialog.showModal();
        const trips = assertResult(await sb.from("pantry_trips").select("*").eq("user_id", user.id).order("completed_at", {ascending:false})) || [];
        const tripItems = assertResult(await sb.from("pantry_trip_items").select("*").eq("user_id", user.id)) || [];
        showMessage("historyStatus", trips.length ? "" : "No trips saved yet.");
        for (const trip of trips) {
            const details = $("details", "history-trip"), summary = $("summary", "", `${trip.list_name} · ${new Date(trip.completed_at).toLocaleDateString()}${trip.total === null ? "" : ` · $${Number(trip.total).toFixed(2)}`}`);
            details.append(summary);
            const ul = $("ul");
            tripItems.filter(item => item.trip_id === trip.id).forEach(item => ul.append($("li", "", `${item.name} · ${item.quantity}${item.unit ? " " + item.unit : ""}${item.line_total === null ? "" : ` · $${Number(item.line_total).toFixed(2)}`}`)));
            details.append(ul);
            if (trip.receipt_path) {
                const button = $("button", "secondary", "Open receipt");
                button.type = "button";
                button.addEventListener("click", () => run(async () => {
                    const data = assertResult(await bucket.createSignedUrl(trip.receipt_path, 60));
                    const link = $("a", "secondary", "View receipt photo");
                    link.href = data.signedUrl; link.target = "_blank"; link.rel = "noopener noreferrer";
                    button.replaceWith(link);
                    setTimeout(() => { if (link.isConnected) link.replaceWith(button); }, 55000);
                }, "historyStatus"));
                details.append(button);
            }
            list.append(details);
        }
    }, "historyStatus"));

    run(async () => {
        const result = await sb.auth.getUser();
        if (result.error && result.error.name !== "AuthSessionMissingError") throw new Error(result.error.message);
        user = result.data?.user;
        if (!user) { get("signedOut").hidden = false; get("openDrawer").disabled = true; get("historyButton").disabled = true; return; }
        await loadLists();
        const saved = sessionStorage.getItem(pendingKey());
        if (saved) {
            pendingSave = JSON.parse(saved);
            checkoutListId = pendingSave.p_list_id;
            lockReview(true);
            get("checkoutDialog").showModal();
            showMessage("checkoutStatus", "A previous save may not have completed. Retry to safely finish it.", true);
        }
    });
})();
