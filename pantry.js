(() => {
    "use strict";
    const sb = window.seshat.supabase;
    const get = id => document.getElementById(id);
    if (!sb.storage || typeof sb.rpc !== "function") {
        get("status").textContent = "Pantry could not load its Supabase client. Check your connection or use a modern browser, then reload.";
        get("status").classList.add("status-error");
        get("openDrawer").disabled = true;
        get("historyButton").disabled = true;
        get("pricesButton").disabled = true; get("spendingButton").disabled = true; get("regionButton").disabled = true; get("stockButton").disabled = true; get("householdButton").disabled = true; get("mealPlanButton").disabled = true;
        return;
    }
    const bucket = sb.storage.from("pantry-receipts");
    const photoBucket = sb.storage.from("pantry-item-photos");
    const $ = (tag, className, text) => {
        const el = document.createElement(tag);
        if (className) el.className = className;
        if (text !== undefined) el.textContent = text;
        return el;
    };
    let user, household = null, householdsReady = false, shared = false, offlineMode = !navigator.onLine, syncInProgress = false;
    let lists = [], items = [], priceMemory = [], frequent = [], stock = [], depositRates = [], region = "", activeId = null, editingId = null, busy = false, depositOverride = false, taxOverride = false;
    let restockTargets = [], restockAvailable = true;
    let stockAddAppearance = null, itemAddAppearance = null, barcodeProduct = null;
    let kitchenMeals = {state: "loading", slots: {}, workspace: "", date: ""}, kitchenMealsVersion = 0;
    let kitchenInventoryError = "";
    let checkoutId = null, checkoutListId = null, checkoutIds = [], uploadedPath = null, pendingSave = null;
    const pendingKey = () => "seshat_pantry_pending_trip_" + user.id;
    const pendingScopeKey = () => "seshat_pantry_pending_scope_" + user.id;
    const workspaceKey = () => shared && household ? "household-" + household.id : "personal";
    const offlineKey = (kind, id = "") => `seshat_pantry_offline_v1_${user.id}_${workspaceKey()}_${kind}${id ? "_" + id : ""}`;

    function readOffline(key) {
        const value = localStorage.getItem(key);
        return value === null ? null : JSON.parse(value);
    }
    function writeOffline(key, value) {
        localStorage.setItem(key, JSON.stringify(value));
    }
    function offlineQueue() {
        return readOffline(`seshat_pantry_offline_v1_${user.id}_queue`) || [];
    }
    function renderOfflineStatus() {
        const queue = user ? offlineQueue() : [];
        const status = get("offlineStatus");
        const connected = navigator.onLine && !offlineMode;
        get("stockButton").disabled = !connected;
        ["historyButton", "pricesButton", "spendingButton", "regionButton", "householdButton", "mealPlanButton",
            "openItemDetails", "openRecipe", "openHouseholdRecipe", "moveList", "deleteList",
            "openStockAdd", "addLowItems", "reviewRestock", "openPutAway", "useFirstRecipes", "undoStock",
            "stockBarcodeAdd", "listBarcodeAdd", "refreshKitchen", "kitchenMealPlan"].forEach(id => { get(id).disabled = !connected; });
        get("newListForm").querySelectorAll("input,button").forEach(control => { control.disabled = !connected; });
        get("postalForm").querySelectorAll("input,button").forEach(control => { control.disabled = !connected; });
        get("saveTrip").disabled = !connected;
        get("checkoutButton").disabled = !connected || !items.some(item => item.checked);
        status.hidden = !offlineMode && !queue.length;
        const retry = get("retryOfflineSync");
        retry.hidden = !queue.length || !navigator.onLine || syncInProgress;
        if (offlineMode) {
            get("offlineStatusText").textContent = `Offline — showing the last saved list. You can add items and check them off; ${queue.length} change${queue.length === 1 ? "" : "s"} will sync when reconnected. Checkout and other edits need a connection.`;
        } else if (queue.length) {
            get("offlineStatusText").textContent = `Back online — ${queue.length} list change${queue.length === 1 ? "" : "s"} waiting to sync.`;
        } else get("offlineStatusText").textContent = "";
    }
    function setOfflineMode(value) {
        offlineMode = value;
        renderOfflineStatus();
        updateMealPlanActions();
        if (user) renderItems();
        if (location.hash === "#stock") renderStock();
        renderKitchenMeals();
    }
    function cacheLists(value = lists) {
        writeOffline(offlineKey("lists"), value);
    }
    function cacheItems(value = items, id = activeId) {
        if (id) writeOffline(offlineKey("items", id), value);
    }
    function queueOfflineChange(change) {
        const queue = offlineQueue();
        change.operationId ||= crypto.randomUUID();
        if (change.type === "checked") {
            const existing = queue.find(entry => entry.type === "checked" && entry.itemId === change.itemId);
            if (existing) existing.checked = change.checked;
            else queue.push(change);
        } else queue.push(change);
        writeOffline(`seshat_pantry_offline_v1_${user.id}_queue`, queue);
        renderOfflineStatus();
    }
    async function syncOfflineQueue() {
        if (!user || !navigator.onLine || syncInProgress) return;
        syncInProgress = true;
        try {
            if (!offlineQueue().length) {
                await refreshWorkspace();
                setOfflineMode(false);
                return;
            }
            setOfflineMode(false);
            while (offlineQueue().length) {
                const change = offlineQueue()[0];
                if (change.type === "add") {
                    assertResult(await sb.from("pantry_items").upsert(change.item, {onConflict: "id"}));
                } else if (change.type === "checked") {
                    assertResult(await sb.from("pantry_items").update({checked: change.checked})
                        .eq("user_id", change.userId).eq("id", change.itemId));
                } else throw new Error("Unknown offline list change. Keep this browser data and contact support.");
                writeOffline(`seshat_pantry_offline_v1_${user.id}_queue`, offlineQueue().filter(entry => {
                    if (entry.operationId !== change.operationId) return true;
                    return entry.type === "checked" && entry.checked !== change.checked;
                }));
            }
            await loadLists(activeId);
            setOfflineMode(false);
        } catch (error) {
            setOfflineMode(true);
            console.error("Pantry offline sync:", error);
            showMessage("status", "Could not sync offline list changes. They remain saved here and will retry when connected.", true);
        } finally {
            syncInProgress = false;
            renderOfflineStatus();
            if (!offlineMode && navigator.onLine && offlineQueue().length) setTimeout(syncOfflineQueue, 0);
        }
    }
    window.addEventListener("online", syncOfflineQueue);
    window.addEventListener("offline", () => setOfflineMode(true));
    get("retryOfflineSync").addEventListener("click", () => syncOfflineQueue());

    function renderPage() {
        const showStock = Boolean(user) && location.hash === "#stock";
        document.body.classList.toggle("stock-page-active", showStock);
        get("stockPage").hidden = !showStock;
        get("listView").hidden = showStock || !activeId;
        get("noLists").hidden = showStock || !!activeId;
        document.title = showStock ? "House Pantry · SeShat Pantry" : "SeShat Pantry";
    }
    window.addEventListener("hashchange", renderPage);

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
    const dataOwner = () => shared ? household.owner_id : user.id;
    function scopeQuery(query, prefix = "") {
        if (!householdsReady) return query;
        const field = prefix + "household_id";
        return shared ? query.eq(field, household.id) : query.is(field, null);
    }
    const scopeFields = () => shared ? {user_id: dataOwner(), household_id: household.id} : {user_id: user.id};
    function renderWorkspace() {
        get("workspaceControls").hidden = !household;
        get("workspaceLabel").textContent = shared ? household?.name + " household" : "Personal pantry";
        get("personalWorkspace").setAttribute("aria-pressed", String(!shared));
        get("householdWorkspace").setAttribute("aria-pressed", String(shared));
        get("moveList").hidden = !household || !activeId || (shared && household.owner_id !== user.id);
        get("moveList").textContent = shared ? "Move list to personal" : "Move list to household";
    }
    async function loadHousehold() {
        let result;
        try {
            result = await sb.rpc("pantry_my_household");
        } catch (error) {
            const cached = readOffline(`seshat_pantry_household_v1_${user.id}`);
            if (cached === null && navigator.onLine && !offlineMode) throw error;
            householdsReady = true;
            household = cached?.household || null;
            setOfflineMode(true);
            renderWorkspace();
            return;
        }
        if (result.error) {
            if (["PGRST202", "42883"].includes(result.error.code)) {
                householdsReady = false; household = null; shared = false;
                return;
            }
            const cached = readOffline(`seshat_pantry_household_v1_${user.id}`);
            if (cached === null && !offlineMode) assertResult(result);
            householdsReady = true;
            household = cached?.household || null;
            setOfflineMode(true);
            renderWorkspace();
            return;
        }
        householdsReady = true;
        household = result.data?.[0] || null;
        writeOffline(`seshat_pantry_household_v1_${user.id}`, {household});
        if (!household) shared = false;
        renderWorkspace();
    }
    async function refreshWorkspace() {
        await loadLists();
        await loadStock();
        await loadFrequent();
        renderWorkspace();
        if (navigator.onLine) setOfflineMode(false);
    }
    async function switchWorkspace(next) {
        if (pendingSave) throw new Error("Finish retrying the pending checkout before switching workspaces.");
        if (next && !household) throw new Error("Join or create a household first.");
        shared = next;
        get("stockSearch").value = "";
        localStorage.setItem("pantry_workspace_" + user.id, shared ? household.id : "personal");
        activeId = null;
        locationFilter = "all";
        lists = []; items = []; stock = []; restockTargets = [];
        kitchenMealsVersion++;
        kitchenMeals = {state: "loading", slots: {}, workspace: workspaceKey(), date: dateKey(new Date())};
        kitchenInventoryError = "";
        renderLists();
        renderItems();
        await refreshWorkspace();
    }
    get("personalWorkspace").addEventListener("click", () => run(() => switchWorkspace(false)));
    get("householdWorkspace").addEventListener("click", () => run(() => switchWorkspace(true)));
    get("refreshWorkspace").addEventListener("click", () => run(refreshWorkspace));

    async function renderHousehold() {
        const invitations = assertResult(await sb.rpc("pantry_pending_invitations")) || [];
        const box = get("householdInvitations");
        box.replaceChildren();
        for (const invite of invitations) {
            const row = $("div", "household-row");
            row.append($("span", "", `Invitation to ${invite.household_name} from ${invite.owner_email}`));
            const accept = $("button", "secondary", "Accept");
            accept.type = "button"; accept.disabled = !!household;
            accept.addEventListener("click", () => run(async () => {
                assertResult(await sb.rpc("pantry_respond_invitation", {p_invitation: invite.id, p_accept: true}));
                await loadHousehold();
                await switchWorkspace(true);
                await renderHousehold();
                showMessage("householdStatus", "Joined the household. Your personal data remains private.");
            }, "householdStatus"));
            const decline = $("button", "quiet-button", "Decline");
            decline.type = "button";
            decline.addEventListener("click", () => run(async () => {
                assertResult(await sb.rpc("pantry_respond_invitation", {p_invitation: invite.id, p_accept: false}));
                await renderHousehold();
            }, "householdStatus"));
            row.append(accept, decline); box.append(row);
        }
        get("createHouseholdForm").hidden = !!household;
        get("householdMembers").hidden = !household;
        if (!household) return;
        get("householdTitle").textContent = household.name;
        const owner = household.owner_id === user.id;
        get("inviteHouseholdForm").hidden = !owner;
        get("leaveHousehold").hidden = owner;
        const people = assertResult(await sb.rpc("pantry_household_people", {p_household: household.id})) || [];
        const peopleBox = get("householdPeople"); peopleBox.replaceChildren();
        for (const person of people) {
            const row = $("div", "household-row");
            row.append($("span", "", person.email + (person.is_owner ? " (owner)" : "")));
            if (owner && !person.is_owner) {
                const remove = $("button", "quiet-button danger", "Remove");
                remove.type = "button";
                remove.addEventListener("click", () => {
                    if (!window.confirm(`Remove ${person.email} from the household? They will lose access to shared data.`)) return;
                    run(async () => {
                        assertResult(await sb.rpc("pantry_remove_member", {p_household: household.id, p_user: person.user_id}));
                        await renderHousehold();
                    }, "householdStatus");
                });
                row.append(remove);
            }
            peopleBox.append(row);
        }
        const sent = get("sentInvitations"); sent.replaceChildren();
        if (owner) {
            const pending = assertResult(await sb.rpc("pantry_sent_invitations", {p_household: household.id})) || [];
            for (const invitation of pending) {
                const row = $("div", "household-row");
                row.append($("span", "", `Pending: ${invitation.email}`));
                const cancel = $("button", "quiet-button", "Cancel");
                cancel.type = "button";
                cancel.addEventListener("click", () => run(async () => {
                    assertResult(await sb.rpc("pantry_cancel_invitation", {p_invitation: invitation.id}));
                    await renderHousehold();
                }, "householdStatus"));
                row.append(cancel); sent.append(row);
            }
        }
    }
    get("householdButton").addEventListener("click", () => run(async () => {
        get("householdDialog").showModal();
        if (!householdsReady) throw new Error("Apply the pantry household migration in Supabase first.");
        const wasShared = shared;
        await loadHousehold();
        if (wasShared && !shared) {
            activeId = null;
            await refreshWorkspace();
            showMessage("status", "You no longer have access to the household. Showing your personal pantry.", true);
        }
        await renderHousehold();
    }, "householdStatus"));
    get("closeHousehold").addEventListener("click", () => get("householdDialog").close());
    get("createHouseholdForm").addEventListener("submit", event => {
        event.preventDefault();
        run(async () => {
            assertResult(await sb.rpc("pantry_create_household", {p_name: get("householdName").value.trim()}));
            await loadHousehold();
            await switchWorkspace(true);
            await renderHousehold();
            showMessage("householdStatus", "Household created. Move personal entries and lists when you are ready.");
        }, "householdStatus");
    });
    get("inviteHouseholdForm").addEventListener("submit", event => {
        event.preventDefault();
        run(async () => {
            const email = get("inviteEmail").value.trim();
            assertResult(await sb.rpc("pantry_invite_household", {p_household: household.id, p_email: email}));
            await renderHousehold();
            const app = new URL("pantry.html", document.baseURI);
            const body = `You are invited to join my SeShat Pantry household. Sign in with ${email}, open Pantry, and accept the invitation: ${app.href}`;
            const link = $("a", "secondary link-button", "Open email app to send invitation");
            link.href = "mailto:" + encodeURIComponent(email) + "?subject=" + encodeURIComponent("SeShat Pantry invitation") + "&body=" + encodeURIComponent(body);
            get("householdStatus").replaceChildren(document.createTextNode("Invitation saved. A confirmed matching account can accept it. "), link);
        }, "householdStatus");
    });
    get("leaveHousehold").addEventListener("click", () => {
        if (!window.confirm("Leave this household? You will lose access to its shared data.")) return;
        run(async () => {
            assertResult(await sb.rpc("pantry_remove_member", {p_household: household.id, p_user: user.id}));
            shared = false;
            await loadHousehold();
            await switchWorkspace(false);
            await renderHousehold();
            showMessage("householdStatus", "You left the household.");
        }, "householdStatus");
    });
    async function moveEntry(table, entry) {
        if (!household) throw new Error("Join or create a household first.");
        if (shared && household.owner_id !== user.id) throw new Error("Only the household owner can move shared data to personal.");
        const destination = shared ? "personal" : "household";
        if (!window.confirm(`Move "${entry.name}" to ${destination}?`)) return;
        const fields = shared ? {user_id: user.id, household_id: null} : {user_id: household.owner_id, household_id: household.id};
        const rows = assertResult(await sb.from(table).update(fields).eq("id", entry.id).eq("user_id", dataOwner()).select("id"));
        if (!rows?.length) throw new Error("The entry could not be moved. Refresh and try again.");
        if (table === "pantry_lists") await loadLists(null);
        else await loadStock();
    }
    get("moveList").addEventListener("click", () => run(() => moveEntry("pantry_lists", activeList())));

    function itemEmoji(name) {
        const text = String(name || "").toLowerCase();
        const categories = [
            [/\b(milk|cream|yogurt|yoghurt)\b/, "🥛"], [/\b(bread|bun|bagel|toast)\b/, "🍞"],
            [/\b(egg|eggs)\b/, "🥚"], [/\b(cheese)\b/, "🧀"],
            [/\b(chicken|beef|pork|meat)\b/, "🥩"], [/\b(fish|salmon|tuna)\b/, "🐟"],
            [/\b(apple|banana|orange|fruit|berries)\b/, "🍎"],
            [/\b(broccoli|carrot|lettuce|vegetable|tomato|tomatoes)\b/, "🥦"],
            [/\b(rice|grain)\b/, "🍚"], [/\b(pasta|noodle|spaghetti)\b/, "🍝"],
            [/\b(juice|soda|drink)\b/, "🧃"], [/\b(soap|detergent)\b/, "🧼"],
            [/\b(shampoo|lotion)\b/, "🧴"], [/\b(toilet paper|tissue)\b/, "🧻"],
            [/\b(beans|soup|canned)\b/, "🥫"]
        ];
        return categories.find(([pattern]) => pattern.test(text))?.[1] || "📦";
    }
    function foodImageUrl(value) {
        try {
            const url = new URL(value);
            return url.protocol === "https:" && url.hostname === "images.openfoodfacts.org" ? url.href : "";
        } catch { return ""; }
    }
    function appearanceIcon(entry, className) {
        const appearance = entry.appearance || {};
        const icon = $("span", className, appearance.emoji || itemEmoji(entry.name));
        icon.setAttribute("aria-hidden", "true");
        const showImage = url => {
            if (!url || !icon.isConnected) return;
            const image = $("img");
            image.alt = "";
            image.addEventListener("load", () => icon.replaceChildren(image));
            image.src = url;
        };
        if (typeof appearance.photo_path === "string") {
            photoBucket.createSignedUrl(appearance.photo_path, 300).then(result => {
                if (result.error) { console.error("Pantry item photo:", result.error); return; }
                showImage(result.data?.signedUrl);
            }).catch(error => console.error("Pantry item photo:", error));
        } else {
            const url = foodImageUrl(appearance.image_url);
            if (url) setTimeout(() => showImage(url), 0);
        }
        return icon;
    }
    function appearanceCredit(entry) {
        const appearance = entry.appearance || {};
        if (appearance.photo_path || !foodImageUrl(appearance.image_url) || !/^\d{8,14}$/.test(appearance.barcode || "")) return null;
        const credit = $("span", "appearance-credit");
        const link = $("a", "", "Photo: Open Food Facts contributors");
        link.href = "https://world.openfoodfacts.org/product/" + appearance.barcode;
        link.target = "_blank"; link.rel = "noopener noreferrer";
        const license = $("a", "", "CC BY-SA 3.0");
        license.href = "https://creativecommons.org/licenses/by-sa/3.0/";
        license.target = "_blank"; license.rel = "noopener noreferrer";
        credit.append(link, document.createTextNode(" · "), license);
        return credit;
    }

    let appearanceTarget = null, appearanceDraft = {}, lookupVersion = 0, cameraVersion = 0, cameraStream = null, scanTimer = null, savingAppearance = false;
    function stopCamera() {
        cameraVersion++;
        clearTimeout(scanTimer);
        scanTimer = null;
        if (cameraStream) cameraStream.getTracks().forEach(track => track.stop());
        cameraStream = null;
        get("barcodeVideo").srcObject = null;
        get("barcodeVideo").hidden = true;
        get("stopBarcode").hidden = true;
    }
    function openAppearance(entry, table) {
        appearanceTarget = {id: entry.id, table};
        const adding = table === "new_stock" || table === "new_item";
        barcodeProduct = null;
        get("appearanceHeading").textContent = adding ? "Add by barcode" : "Item photo or emoji";
        get("saveAppearance").textContent = adding ? "Continue to item details" : "Save appearance";
        get("barcodeAddHelp").hidden = !adding;
        for (const id of ["appearanceUploadLabel", "appearanceUploadHelp", "removeAppearancePhoto"]) get(id).hidden = adding;
        appearanceDraft = {...(entry.appearance || {})};
        get("appearanceItemName").textContent = entry.name;
        get("appearanceEmoji").value = appearanceDraft.emoji || "";
        get("appearanceBarcode").value = appearanceDraft.barcode || "";
        get("appearanceFile").value = "";
        get("productResult").replaceChildren();
        get("productResult").hidden = true;
        showMessage("appearanceStatus", "");
        get("appearanceDialog").showModal();
        if (adding) get("appearanceBarcode").focus();
    }
    function openBarcodeAdd(table) {
        if (!navigator.onLine || offlineMode) {
            showMessage(table === "new_stock" ? "stockStatus" : "status", "Adding by barcode needs an internet connection.", true);
            return;
        }
        openAppearance({name: table === "new_stock" ? "Add to your pantry" : "Add to your shopping list"}, table);
    }
    get("stockBarcodeAdd").addEventListener("click", () => openBarcodeAdd("new_stock"));
    get("listBarcodeAdd").addEventListener("click", () => openBarcodeAdd("new_item"));
    get("closeAppearance").addEventListener("click", () => get("appearanceDialog").close());
    get("appearanceDialog").addEventListener("cancel", event => { if (savingAppearance) event.preventDefault(); });
    get("appearanceDialog").addEventListener("close", () => {
        lookupVersion++;
        stopCamera();
        appearanceTarget = null;
    });
    get("appearanceBarcode").addEventListener("input", () => {
        lookupVersion++;
        barcodeProduct = null;
        get("productResult").replaceChildren();
        get("productResult").hidden = true;
    });
    get("stopBarcode").addEventListener("click", stopCamera);
    get("scanBarcode").addEventListener("click", async () => {
        if (!("BarcodeDetector" in window) || !navigator.mediaDevices?.getUserMedia) {
            showMessage("appearanceStatus", "Camera barcode scanning is unavailable here. Enter the barcode instead.", true);
            return;
        }
        stopCamera();
        const version = cameraVersion;
        try {
            const detector = new BarcodeDetector();
            const stream = await navigator.mediaDevices.getUserMedia({video: {facingMode: "environment"}, audio: false});
            if (version !== cameraVersion || !get("appearanceDialog").open) { stream.getTracks().forEach(track => track.stop()); return; }
            cameraStream = stream;
            const video = get("barcodeVideo");
            video.srcObject = stream; video.hidden = false; get("stopBarcode").hidden = false;
            await video.play();
            if (version !== cameraVersion) return;
            showMessage("appearanceStatus", "Point the camera at the barcode.");
            const scan = async () => {
                if (version !== cameraVersion || !cameraStream) return;
                try {
                    const codes = await detector.detect(video);
                    if (version !== cameraVersion || !cameraStream) return;
                    const code = codes.find(item => /^(?:\d{8}|\d{12,14})$/.test(item.rawValue));
                    if (code) {
                        get("appearanceBarcode").value = code.rawValue;
                        get("appearanceBarcode").dispatchEvent(new Event("input"));
                        stopCamera();
                        showMessage("appearanceStatus", "Barcode scanned. Look it up to confirm the product.");
                        return;
                    }
                    scanTimer = setTimeout(scan, 250);
                } catch (error) {
                    if (version !== cameraVersion) return;
                    stopCamera();
                    console.error("Barcode scanner:", error);
                    showMessage("appearanceStatus", "Unable to scan. Enter the barcode instead.", true);
                }
            };
            scan();
        } catch (error) {
            if (version !== cameraVersion) return;
            stopCamera();
            console.error("Barcode camera:", error);
            showMessage("appearanceStatus", "Camera unavailable or permission denied. Enter the barcode instead.", true);
        }
    });
    get("lookupBarcode").addEventListener("click", async () => {
        const barcode = get("appearanceBarcode").value.trim();
        if (!/^(?:\d{8}|\d{12,14})$/.test(barcode)) {
            showMessage("appearanceStatus", "Enter an 8, 12, 13 or 14 digit UPC/EAN barcode.", true);
            return;
        }
        const version = ++lookupVersion;
        get("productResult").replaceChildren(); get("productResult").hidden = true;
        showMessage("appearanceStatus", "Looking up product...");
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 15000);
        try {
            const url = new URL("https://world.openfoodfacts.org/api/v2/product/" + barcode + ".json");
            url.searchParams.set("fields", "product_name,brands,quantity,image_front_small_url");
            const response = await fetch(url, {signal: controller.signal});
            if (!response.ok) throw new Error("Product lookup failed (" + response.status + ").");
            const data = await response.json();
            if (version !== lookupVersion || !get("appearanceDialog").open) return;
            if (data.status !== 1 || !data.product) {
                showMessage("appearanceStatus", appearanceTarget?.table.startsWith("new_")
                    ? "No product found. Continue to item details to enter it manually, or try another barcode."
                    : "No product found. Try another barcode or upload a photo.", true);
                return;
            }
            const product = data.product;
            const result = get("productResult");
            result.append($("p", "", [product.brands, product.product_name, product.quantity].filter(Boolean).join(" · ") || "Unnamed product"));
            const imageUrl = foodImageUrl(product.image_front_small_url);
            if (imageUrl) {
                const image = $("img", "product-preview");
                image.alt = "Product photo"; image.src = imageUrl;
                result.append(image);
            }
            const link = $("a", "", "View product and image attribution on Open Food Facts");
            link.href = "https://world.openfoodfacts.org/product/" + barcode;
            link.target = "_blank"; link.rel = "noopener noreferrer";
            result.append(link);
            const confirm = $("button", "secondary", "Use this product");
            confirm.type = "button";
            confirm.addEventListener("click", () => {
                if (version !== lookupVersion) return;
                barcodeProduct = {name: [product.brands, product.product_name].filter(Boolean).join(" ").slice(0, 200), size: String(product.quantity || "").slice(0, 80)};
                appearanceDraft.barcode = barcode;
                delete appearanceDraft.photo_path;
                if (imageUrl) appearanceDraft.image_url = imageUrl;
                else delete appearanceDraft.image_url;
                get("appearanceFile").value = "";
                showMessage("appearanceStatus", appearanceTarget?.table.startsWith("new_")
                    ? "Product selected. Continue to review the name, quantity, and destination before adding."
                    : imageUrl ? "Product selected. Save to apply it." : "Product selected; no photo is available. The emoji will be used.");
            });
            result.append(confirm); result.hidden = false;
            showMessage("appearanceStatus", "Confirm this is the right product.");
        } catch (error) {
            if (version !== lookupVersion || !get("appearanceDialog").open) return;
            console.error("Product lookup:", error);
            showMessage("appearanceStatus", "Product lookup failed or timed out. Try again or upload a photo.", true);
        } finally { clearTimeout(timeout); }
    });
    get("removeAppearancePhoto").addEventListener("click", () => {
        delete appearanceDraft.photo_path;
        delete appearanceDraft.image_url;
        delete appearanceDraft.barcode;
        get("appearanceBarcode").value = "";
        get("appearanceFile").value = "";
        lookupVersion++;
        get("productResult").hidden = true;
        showMessage("appearanceStatus", "Photo removed. Save to apply this change.");
    });
    get("appearanceForm").addEventListener("submit", event => {
        event.preventDefault();
        run(async () => {
            savingAppearance = true;
            get("closeAppearance").disabled = true;
            get("saveAppearance").disabled = true;
            try {
                const target = appearanceTarget;
                if (!target) throw new Error("Open an item before saving its appearance.");
                if (!navigator.onLine || offlineMode) throw new Error("This change needs an internet connection.");
                if (target.table === "new_stock" || target.table === "new_item") {
                    const barcode = get("appearanceBarcode").value.trim();
                    if (barcode && !/^(?:\d{8}|\d{12,14})$/.test(barcode)) throw new Error("Enter an 8, 12, 13 or 14 digit UPC/EAN barcode, or clear it for manual entry.");
                    if (barcode && get("productResult").querySelector("button") && (!barcodeProduct || appearanceDraft.barcode !== barcode)) {
                        throw new Error("Confirm the product with Use this product, or clear the barcode to enter an item manually.");
                    }
                    const appearance = appearanceDraft.barcode === barcode ? {...appearanceDraft} : {};
                    if (barcode) appearance.barcode = barcode;
                    if (get("appearanceEmoji").value) appearance.emoji = get("appearanceEmoji").value;
                    const product = barcodeProduct;
                    if (target.table === "new_stock") {
                        if (get("stockName").value && !window.confirm("Replace your unsaved pantry item details with this item?")) return;
                        get("stockForm").reset();
                        stockAddAppearance = appearance;
                        get("stockName").value = product?.name || "";
                        get("stockSize").value = product?.size || "";
                        updateStockBarcodeInfo();
                        get("appearanceDialog").close();
                        openStockAdd();
                    } else {
                        get("appearanceDialog").close();
                        openItemDialog({name: product?.name || "", ...itemDefaults(product?.name || ""), appearance});
                    }
                    return;
                }
                if (get("appearanceBarcode").value.trim() !== (appearanceDraft.barcode || "")) {
                    throw new Error("Look up and confirm the barcode, or use Remove current photo to clear it.");
                }
                const file = get("appearanceFile").files[0];
                const appearance = {...appearanceDraft};
                if (get("appearanceEmoji").value) appearance.emoji = get("appearanceEmoji").value;
                else delete appearance.emoji;
                if (file) {
                    const extension = {"image/jpeg":"jpg", "image/png":"png", "image/webp":"webp"}[file.type];
                    if (!extension || file.size > 10485760) throw new Error("Choose a JPEG, PNG or WebP photo no larger than 10 MB.");
                    const path = `${user.id}/${crypto.randomUUID()}.${extension}`;
                    assertResult(await photoBucket.upload(path, file, {contentType: file.type}));
                    appearance.photo_path = path;
                    delete appearance.image_url;
                }
                const result = await sb.from(target.table).update({appearance}).eq("user_id", dataOwner()).eq("id", target.id);
                if (result.error) {
                    if (file) throw new Error("The photo uploaded, but the item update could not be confirmed. Reload to check; the photo remains in private storage. " + (result.error.message || ""));
                    if (["PGRST204", "42703"].includes(result.error.code)) throw new Error("Apply the pantry item appearance migration in Supabase before saving.");
                    assertResult(result);
                }
                get("appearanceDialog").close();
                try {
                    if (target.table === "pantry_stock") await loadStock();
                    else await loadItems();
                } catch (error) {
                    console.error("Pantry:", error);
                    showMessage(target.table === "pantry_stock" ? "stockStatus" : "status", "Appearance saved, but could not refresh. Please reload the page.", true);
                }
            } finally {
                savingAppearance = false;
                get("closeAppearance").disabled = false;
                get("saveAppearance").disabled = false;
            }
        }, "appearanceStatus");
    });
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
        try {
            lists = assertResult(await scopeQuery(sb.from("pantry_lists").select("*").eq("user_id", dataOwner()).order("created_at"))) || [];
            cacheLists();
        } catch (error) {
            const cached = readOffline(offlineKey("lists"));
            if (cached === null) {
                setOfflineMode(true);
                throw error;
            }
            lists = cached;
            setOfflineMode(true);
        }
        activeId = lists.some(list => list.id === preferredId) ? preferredId : (lists[0]?.id || null);
        renderLists();
        await loadItems();
    }
    async function loadItems() {
        if (activeId) {
            try {
                items = assertResult(await sb.from("pantry_items").select("*").eq("user_id", dataOwner()).eq("list_id", activeId).order("created_at")) || [];
            } catch (error) {
                const cached = readOffline(offlineKey("items", activeId));
                if (cached === null) {
                    setOfflineMode(true);
                    throw error;
                }
                items = cached;
                setOfflineMode(true);
            }
            for (const change of offlineQueue()) {
                if (change.type === "add" && change.item.list_id === activeId && !items.some(item => item.id === change.item.id)) items.push(change.item);
                if (change.type === "checked") {
                    const item = items.find(entry => entry.id === change.itemId);
                    if (item) item.checked = change.checked;
                }
            }
            cacheItems();
        } else items = [];
        renderItems();
        renderStock();
        renderOfflineStatus();
    }
    async function loadPriceMemory() {
        priceMemory = assertResult(await sb.from("pantry_price_memory").select("*").eq("user_id", user.id)) || [];
        get("rememberedItems").replaceChildren(...priceMemory.map(item => {
            const option = $("option"); option.value = item.name; return option;
        }));
    }
    async function loadFrequent() {
        const query = sb.from("pantry_trip_items").select(householdsReady ? "name,pantry_trips!inner(household_id)" : "name").eq("user_id", dataOwner()).limit(3000);
        const rows = assertResult(await scopeQuery(query, "pantry_trips.")) || [];
        const counts = new Map();
        for (const row of rows) {
            const key = row.name.trim().toLowerCase();
            const entry = counts.get(key) || {name: row.name.trim(), count: 0};
            entry.count++;
            counts.set(key, entry);
        }
        frequent = [...counts.values()].filter(entry => entry.count >= 2).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
        const known = new Set(priceMemory.map(item => item.name_key));
        const extra = frequent.filter(entry => !known.has(entry.name.toLowerCase())).map(entry => { const o = $("option"); o.value = entry.name; return o; });
        get("rememberedItems").append(...extra);
        renderSuggestions();
    }
    function renderSuggestions() {
        const box = get("suggestions");
        box.replaceChildren();
        const onList = new Set(items.filter(item => !item.checked).map(item => item.name.trim().toLowerCase()));
        const picks = frequent.filter(entry => !onList.has(entry.name.toLowerCase())).slice(0, 8);
        box.hidden = !picks.length || !activeId;
        if (box.hidden) return;
        box.append($("span", "hint", "You often buy:"));
        for (const entry of picks) {
            const button = $("button", "", "+ " + entry.name);
            button.type = "button";
            button.addEventListener("click", () => run(async () => {
                assertResult(await sb.from("pantry_items").insert({user_id: dataOwner(), list_id: activeId, name: entry.name, ...itemDefaults(entry.name)}));
                await loadItems();
            }));
            box.append(button);
        }
    }
    async function loadStock() {
        stock = assertResult(await scopeQuery(sb.from("pantry_stock").select("*").eq("user_id", dataOwner()).order("created_at"))) || [];
        const result = await scopeQuery(sb.from("pantry_restock_targets").select("*").eq("user_id", dataOwner()));
        if (result.error && ["PGRST205", "42P01"].includes(result.error.code)) {
            restockTargets = [];
            restockAvailable = false;
        } else {
            restockTargets = assertResult(result) || [];
            restockAvailable = true;
        }
        await loadKitchenMeals();
        kitchenInventoryError = "";
        renderStock();
    }
    let locationFilter = "all";
    const locationKey = value => String(value || "").trim().toLocaleLowerCase();
    function renderLocations() {
        const locations = new Map(["Pantry", "Fridge", "Freezer"].map(name => [locationKey(name), name]));
        const customLocations = new Map();
        for (const entry of stock) {
            const name = String(entry.storage_location || "").trim(), key = locationKey(name);
            if (key && !locations.has(key) && !customLocations.has(key)) customLocations.set(key, name);
        }
        const options = [["all", "All locations"], ["unassigned", "Not set"],
            ...[...locations, ...[...customLocations].sort((a, b) => a[1].localeCompare(b[1]))].map(([key, name]) => ["place:" + key, name])];
        if (!options.some(([value]) => value === locationFilter)) locationFilter = "all";
        get("stockLocationFilter").replaceChildren(...options.map(([value, name]) => {
            const option = $("option", "", name); option.value = value; return option;
        }));
        get("stockLocationFilter").value = locationFilter;
        get("stockLocationOptions").replaceChildren(...[...locations.values(), ...customLocations.values()].map(name => {
            const option = $("option"); option.value = name; return option;
        }));
        const rooms = get("storageRooms");
        rooms.replaceChildren();
        for (const [key, name] of [...locations, ...[...customLocations].sort((a, b) => a[1].localeCompare(b[1]))]) {
            const filter = "place:" + key;
            const entries = stock.filter(entry => locationKey(entry.storage_location) === key);
            const button = $("button", "storage-room");
            button.type = "button";
            button.setAttribute("aria-pressed", String(locationFilter === filter));
            button.setAttribute("aria-label", `Open ${name}, ${entries.length} item${entries.length === 1 ? "" : "s"}`);

            const kind = key === "fridge" ? "fridge" : key === "freezer" ? "freezer" : "pantry";
            const art = $("span", `storage-room-art storage-room-${kind}`);
            art.setAttribute("aria-hidden", "true");
            const interior = $("span", "storage-room-interior");
            for (let shelfIndex = 0; shelfIndex < 3; shelfIndex++) {
                const shelf = $("span", "storage-room-shelf");
                for (const entry of entries.slice(shelfIndex * 3, shelfIndex * 3 + 3)) {
                    const icon = appearanceIcon(entry, "storage-room-item");
                    icon.title = entry.name;
                    shelf.append(icon);
                }
                interior.append(shelf);
            }
            const door = $("span", "storage-room-door");
            door.append($("span", "storage-room-handle"));
            art.append(interior, door);

            const caption = $("span", "storage-room-caption");
            caption.append($("strong", "storage-room-name", name));
            caption.append($("span", "storage-room-count", `${entries.length} item${entries.length === 1 ? "" : "s"}`));
            button.append(art, caption);
            button.addEventListener("click", () => {
                get("stockSearch").value = "";
                locationFilter = filter;
                get("stockLocationFilter").value = filter;
                renderStock();
            });
            rooms.append(button);
        }
        const shortcuts = get("storageShortcuts");
        shortcuts.replaceChildren();
        for (const [filter, label, count] of [
            ["all", "All locations", stock.length],
            ["unassigned", "Not set", stock.filter(entry => !locationKey(entry.storage_location)).length]
        ]) {
            const button = $("button", "storage-shortcut", `${label} · ${count}`);
            button.type = "button";
            button.setAttribute("aria-pressed", String(locationFilter === filter));
            button.addEventListener("click", () => {
                get("stockSearch").value = "";
                locationFilter = filter;
                get("stockLocationFilter").value = filter;
                renderStock();
            });
            shortcuts.append(button);
        }
    }
    function visibleStock() {
        const search = get("stockSearch").value.trim().toLocaleLowerCase();
        if (search) return stock.filter(entry => [entry.name, entry.storage_location, entry.portion_label]
            .some(value => String(value || "").toLocaleLowerCase().includes(search)));
        if (locationFilter === "all") return stock;
        if (locationFilter === "unassigned") return stock.filter(entry => !locationKey(entry.storage_location));
        return stock.filter(entry => "place:" + locationKey(entry.storage_location) === locationFilter);
    }
    get("stockLocationFilter").addEventListener("change", () => {
        get("stockSearch").value = "";
        locationFilter = get("stockLocationFilter").value;
        renderStock();
    });
    get("stockSearch").addEventListener("input", renderStock);
    const isLow = entry => Number(entry.min_quantity) > 0 && Number(entry.quantity) <= Number(entry.min_quantity);
    function expiryStatus(entry, now = new Date()) {
        if (!entry.best_before || Number(entry.quantity) <= 0) return "";
        const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
        const remaining = Math.round((Date.parse(entry.best_before + "T00:00:00Z") - today) / 86400000);
        if (remaining < 0) return "Past best-before";
        if (remaining === 0) return "Best before today";
        if (remaining <= 3) return `Best before in ${remaining} day${remaining === 1 ? "" : "s"}`;
        return "";
    }
    function expiryFields(date) {
        if (!date) return {best_before: null, expiry_timezone: null};
        const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
        if (!timezone) throw new Error("Your time zone could not be determined. Set a time zone on this device and try again.");
        return {best_before: date, expiry_timezone: timezone};
    }
    function revealStock(entry) {
        get("stockSearch").value = entry.name;
        expandedStock.add(entry.id);
        renderStock();
        const card = [...get("stockItems").children].find(row => row.dataset.stockId === entry.id);
        card?.querySelector("summary")?.focus();
        card?.scrollIntoView({block: "nearest"});
    }
    function renderKitchenOverview() {
        showMessage("kitchenStatus", kitchenInventoryError || (offlineMode || !navigator.onLine
            ? "Offline: inventory may be out of date. Reconnect and refresh the overview before making changes." : ""), Boolean(kitchenInventoryError));
        const box = get("kitchenLowItems");
        box.replaceChildren();
        for (const entry of stock.filter(isLow)) {
            const button = $("button", "kitchen-stock-link");
            button.type = "button";
            button.append($("strong", "", entry.name), $("span", "", `${entry.quantity} ${entry.unit || ""} left · ${entry.storage_location || "Not set"}`));
            button.addEventListener("click", () => revealStock(entry));
            box.append(button);
        }
        if (!box.childElementCount) box.append($("p", "muted", "Nothing is running low at your configured levels."));
        renderKitchenMeals();
    }
    function renderKitchenMeals() {
        const today = new Date();
        get("kitchenMealsDate").textContent = today.toLocaleDateString(undefined, {weekday: "long", month: "short", day: "numeric"});
        const box = get("kitchenMeals");
        box.replaceChildren();
        if (offlineMode || !navigator.onLine) {
            showMessage("kitchenMealsStatus", "Reconnect to load today's saved meals.");
            return;
        }
        if (kitchenMeals.workspace !== workspaceKey() || kitchenMeals.date !== dateKey(today) || kitchenMeals.state === "loading") {
            showMessage("kitchenMealsStatus", "Refresh the overview to load today's saved meals.");
            return;
        }
        if (kitchenMeals.state === "error") {
            showMessage("kitchenMealsStatus", "Could not load today's meals. Refresh the overview to retry. " + kitchenMeals.error, true);
            return;
        }
        const day = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"][today.getDay()];
        for (const [key, name] of mealTypes) {
            const slot = kitchenMeals.slots[`${day}_${key}`];
            const meal = $("div", "kitchen-meal");
            meal.append($("strong", "", name), $("span", "", slot?.title || "Not planned"));
            if (slot?.servings) meal.append($("small", "", `${slot.servings} servings`));
            box.append(meal);
        }
        showMessage("kitchenMealsStatus", "");
    }
    async function loadKitchenMeals() {
        const version = ++kitchenMealsVersion, workspace = workspaceKey(), today = new Date();
        kitchenMeals = {state: "loading", slots: {}, workspace, date: dateKey(today)};
        renderKitchenMeals();
        if (offlineMode || !navigator.onLine) return;
        try {
            const rows = assertResult(await scopeQuery(sb.from("pantry_meal_plans").select("slots")
                .eq("user_id", dataOwner()).eq("week_start", mondayOf(today)))) || [];
            if (version !== kitchenMealsVersion || workspace !== workspaceKey()) return;
            kitchenMeals = {...kitchenMeals, state: "ready", slots: rows[0]?.slots || {}};
        } catch (error) {
            if (version !== kitchenMealsVersion || workspace !== workspaceKey()) return;
            console.error("Kitchen overview:", error);
            kitchenMeals = {...kitchenMeals, state: "error", error: error.message};
        }
        renderKitchenMeals();
    }
    get("refreshKitchen").addEventListener("click", () => run(async () => {
        try {
            await loadStock();
            if (kitchenMeals.state !== "error") showMessage("kitchenStatus", "Overview refreshed.");
        }
        catch (error) {
            kitchenInventoryError = "Inventory could not be refreshed and may be out of date. " + error.message;
            throw new Error(kitchenInventoryError);
        }
    }, "kitchenStatus"));
    get("kitchenMealPlan").addEventListener("click", () => run(openMealPlan, "kitchenStatus"));
    const sameStockItem = (entry, item) => item.name.trim().toLowerCase() === entry.name.trim().toLowerCase()
        && (!entry.appearance?.barcode || !item.appearance?.barcode || entry.appearance.barcode === item.appearance.barcode);
    const onList = entry => items.some(item => !item.checked && sameStockItem(entry, item));
    const restockIdentity = entry => ({
        name_key: entry.name.trim().toLowerCase(),
        unit_key: (entry.unit || "").trim().toLowerCase(),
        barcode: String(entry.appearance?.barcode || "")
    });
    const restockKey = identity => JSON.stringify([identity.name_key, identity.unit_key, identity.barcode]);
    function restockGroups() {
        const groups = new Map(), visibleIds = new Set(visibleStock().map(entry => entry.id));
        for (const entry of stock) {
            const identity = restockIdentity(entry), key = restockKey(identity);
            if (!groups.has(key)) groups.set(key, {key, identity, entry, quantity: 0, visible: false});
            const group = groups.get(key);
            group.quantity += Number(entry.quantity);
            group.visible ||= visibleIds.has(entry.id);
        }
        for (const target of restockTargets) {
            const group = groups.get(restockKey(target));
            if (group) group.target = Number(target.target_quantity);
        }
        for (const group of groups.values()) group.quantity = Number(group.quantity.toPrecision(15));
        return groups;
    }
    function restockSuggestions() {
        return [...restockGroups().values()].filter(group => group.visible && group.target > group.quantity
            && !items.some(item => sameStockItem(group.entry, item)))
            .map(group => ({...group, needed: Number((group.target - group.quantity).toPrecision(15))}))
            .filter(group => group.needed > 0);
    }
    function lowStockToAdd() {
        const result = [];
        for (const entry of visibleStock()) {
            if (isLow(entry) && !onList(entry) && !result.some(item => sameStockItem(entry, item))) result.push(entry);
        }
        return result;
    }
    async function ensureActiveList() {
        if (activeId) return;
        assertResult(await sb.from("pantry_lists").insert({...scopeFields(), name: "Shopping list"}));
        await loadLists();
        if (!activeId) throw new Error("Could not create a shopping list. Please try again.");
    }
    async function addStockToList(entry) {
        const defaults = itemDefaults(entry.name);
        const values = {user_id: dataOwner(), list_id: activeId, name: entry.name, ...defaults, unit: entry.unit || defaults.unit || ""};
        if (entry.appearance && Object.keys(entry.appearance).length) values.appearance = entry.appearance;
        assertResult(await sb.from("pantry_items").insert(values));
    }
    function assertStockResult(result) {
        if (result.error && (["PGRST202", "42883"].includes(result.error.code) || /frozen_on|portion_label/.test(result.error.message || ""))) {
            throw new Error("This inventory feature requires the kitchen tools migration in Supabase.");
        }
        if (result.error && ["PGRST204", "42703"].includes(result.error.code) && /storage_location/i.test(result.error.message || "")) {
            throw new Error("Storage locations require the pantry storage locations migration in Supabase.");
        }
        if (result.error && ["PGRST204", "42703"].includes(result.error.code) && /best_before|expiry_timezone/i.test(result.error.message || "")) {
            throw new Error("Best-before dates require the pantry expiry migration in Supabase.");
        }
        if (result.error && ["PGRST204", "42703"].includes(result.error.code) && /container_size/i.test(result.error.message || "")) {
            throw new Error("Container size requires the pantry database update. Apply the container size migration in Supabase.");
        }
        return assertResult(result);
    }
    async function changeStock(entry, fields) {
        if (Object.keys(fields).length === 1 && "quantity" in fields) {
            await editStockWithUndo(entry, fields.quantity);
            return;
        }
        assertStockResult(await sb.from("pantry_stock").update(fields).eq("user_id", dataOwner()).eq("id", entry.id));
        await loadStock();
    }
    const undoKey = () => `pantry_stock_undo_${user.id}_${workspaceKey()}`;
    function renderStockUndo() {
        const pending = user ? readOffline(undoKey()) : null;
        get("stockUndo").hidden = !pending;
        get("stockUndoLabel").textContent = pending?.label || "";
    }
    async function editStockWithUndo(entry, quantity, remove = false) {
        const previous = user ? readOffline(undoKey()) : null;
        let pending = previous;
        const request = {p_id: entry.id, p_quantity: quantity ?? null, p_remove: remove, p_expected: Number(entry.quantity)};
        if (!pending?.request || JSON.stringify(pending.request) !== JSON.stringify(request)) {
            pending = {operation: crypto.randomUUID(), request, label: `${remove ? "Removed" : "Changed quantity for"} ${entry.name}.`};
        }
        writeOffline(undoKey(), pending);
        const result = await sb.rpc("pantry_edit_stock", {p_operation: pending.operation, ...request});
        if (result.error && result.status !== 0) {
            if (previous) writeOffline(undoKey(), previous);
            else localStorage.removeItem(undoKey());
            renderStockUndo();
        }
        assertStockResult(result);
        renderStockUndo();
        await loadStock();
    }
    get("undoStock").addEventListener("click", () => run(async () => {
        const pending = readOffline(undoKey());
        if (!pending) throw new Error("No inventory action is available to undo.");
        assertResult(await sb.rpc("pantry_undo_stock", {p_operation: pending.operation}));
        localStorage.removeItem(undoKey());
        renderStockUndo();
        await loadStock();
        showMessage("stockStatus", "Inventory action undone.");
    }, "stockStatus"));
    function renderUseFirst() {
        const box = get("useFirstItems");
        box.replaceChildren();
        const entries = stock.filter(entry => expiryStatus(entry)).sort((a, b) => a.best_before.localeCompare(b.best_before));
        for (const entry of entries) {
            const button = $("button", "use-first-item");
            button.type = "button";
            button.append($("strong", "", entry.name), $("span", "", `${entry.quantity} ${entry.unit || ""} · ${entry.storage_location || "Not set"}`),
                $("small", "", `${expiryStatus(entry)} · ${entry.best_before}`));
            button.addEventListener("click", () => revealStock(entry));
            box.append(button);
        }
        if (!entries.length) box.append($("p", "muted", "Nothing needs using soon."));
    }
    let putAwayRows = [];
    async function openPutAway() {
        await loadStock();
        putAwayRows = stock.filter(entry => !entry.storage_location && Number(entry.quantity) > 0).slice(0, 200);
        const box = get("putAwayItems");
        box.replaceChildren();
        for (const entry of putAwayRows) {
            const label = $("label", "put-away-row", `${entry.name} · ${entry.quantity} ${entry.unit || ""}`);
            const input = $("input");
            input.setAttribute("list", "stockLocationOptions");
            input.maxLength = 80;
            input.placeholder = "Choose or type a location";
            input.dataset.stockId = entry.id;
            label.append(input);
            box.append(label);
        }
        showMessage("putAwayStatus", putAwayRows.length ? "" : "Everything is already put away.");
        get("savePutAway").disabled = !putAwayRows.length;
        get("putAwayDialog").showModal();
    }
    get("openPutAway").addEventListener("click", () => run(openPutAway, "stockStatus"));
    get("closePutAway").addEventListener("click", () => get("putAwayDialog").close());
    get("putAwayForm").addEventListener("submit", event => {
        event.preventDefault();
        run(async () => {
            const selected = [...get("putAwayItems").querySelectorAll("input")].filter(input => input.value.trim()).map(input => ({
                id: input.dataset.stockId, location: input.value.trim(), quantity: Number(putAwayRows.find(entry => entry.id === input.dataset.stockId).quantity)
            }));
            if (!selected.length) throw new Error("Choose a location for at least one batch.");
            assertResult(await sb.rpc("pantry_put_away", {p_items: selected}));
            get("putAwayDialog").close();
            await loadStock();
            showMessage("stockStatus", "Groceries put away.");
        }, "putAwayStatus");
    });
    get("closeUseFirst").addEventListener("click", () => get("useFirstDialog").close());
    get("useFirstRecipes").addEventListener("click", () => run(async () => {
        await loadStock();
        const rows = assertResult(await sb.from("seshat_hub_recipes").select("*").eq("user_id", user.id).eq("recipe_type", "food").order("title")) || [];
        const box = get("useFirstRecipeItems");
        box.replaceChildren();
        for (const recipe of rows) {
            const lines = window.recipeQuantities.lines(recipe);
            const matches = recipeExpiryMatches(lines.join("\n"));
            if (!matches.length) continue;
            const article = $("article", "use-first-recipe");
            article.append($("h3", "", recipe.title), $("p", "hint", "Uses: " + matches.map(entry => entry.name).join(", ")));
            const button = $("button", "secondary", "Review ingredients");
            button.type = "button";
            button.disabled = !activeId;
            button.addEventListener("click", () => {
                recipes = [recipe];
                recipeDialogMode = "recipe";
                get("recipeSelectLabel").hidden = false;
                const option = $("option", "", recipe.title); option.value = recipe.id;
                get("recipeSelect").replaceChildren(option);
                get("recipeHeading").textContent = "Add from food recipe";
                get("addRecipeItems").textContent = "Add selected to list";
                resetRecipeServings();
                renderRecipe();
                showMessage("recipeStatus", "");
                get("useFirstDialog").close();
                get("recipeDialog").showModal();
            });
            article.append(button);
            box.append(article);
        }
        showMessage("useFirstStatus", box.childElementCount ? (activeId ? "" : "Select a shopping list to add ingredients.") : "No saved food recipes match use-first items.");
        get("useFirstDialog").showModal();
    }, "stockStatus"));
    let transferTarget = null;
    function openTransfer(entry) {
        transferTarget = {id: entry.id, location: entry.storage_location || "", workspace: workspaceKey()};
        get("transferDescription").textContent = `${entry.name} · ${entry.quantity} ${entry.unit || ""} · currently ${entry.storage_location || "Not set"}`;
        const locations = new Map(["Pantry", "Fridge", "Freezer"].map(name => [locationKey(name), name]));
        for (const row of stock) if (row.storage_location) locations.set(locationKey(row.storage_location), row.storage_location);
        const options = [["", "Not set"], ...[...locations.values()].map(name => [name, name])]
            .filter(([value]) => locationKey(value) !== locationKey(entry.storage_location));
        get("transferLocation").replaceChildren(...options.map(([value, name]) => {
            const option = $("option", "", name); option.value = value; return option;
        }));
        const preferred = options.find(([value]) => value !== "");
        if (preferred) get("transferLocation").value = preferred[0];
        showMessage("transferStatus", "");
        get("transferDialog").showModal();
        get("transferLocation").focus();
    }
    get("closeTransfer").addEventListener("click", () => get("transferDialog").close());
    get("transferDialog").addEventListener("cancel", event => { if (get("saveTransfer").disabled) event.preventDefault(); });
    get("transferForm").addEventListener("submit", event => {
        event.preventDefault();
        run(async () => {
            if (!navigator.onLine || offlineMode) throw new Error("Moving a batch needs an internet connection.");
            const target = transferTarget, location = get("transferLocation").value;
            if (!target || target.workspace !== workspaceKey()) throw new Error("The workspace changed. Close and reopen this transfer.");
            get("saveTransfer").disabled = true;
            get("closeTransfer").disabled = true;
            try {
                const rows = assertStockResult(await scopeQuery(sb.from("pantry_stock").update({storage_location: location})
                    .eq("user_id", dataOwner()).eq("id", target.id).eq("storage_location", target.location)).select("id"));
                if (rows?.length !== 1) throw new Error("This batch moved or is no longer accessible. Refresh the overview and reopen the transfer.");
                get("transferDialog").close();
                try {
                    await loadStock();
                    showMessage("stockStatus", `Moved batch to ${location || "Not set"}. Dates and labels were kept unchanged.`);
                    get("stockSearch").focus();
                } catch (error) {
                    console.error("Pantry transfer refresh:", error);
                    showMessage("stockStatus", "Batch moved, but inventory could not be refreshed. Refresh before making another change.", true);
                }
            } finally {
                get("saveTransfer").disabled = false;
                get("closeTransfer").disabled = false;
            }
        }, "transferStatus");
    });
    const expandedStock = new Set();
    function renderStock() {
        const box = get("stockItems");
        const canEdit = navigator.onLine && !offlineMode;
        renderStockUndo();
        renderUseFirst();
        renderKitchenOverview();
        box.replaceChildren();
        renderLocations();
        const visible = visibleStock();
        const selectedLocation = get("stockLocationFilter").selectedOptions[0]?.textContent || "All locations";
        get("shelfHeading").textContent = get("stockSearch").value.trim() ? "Search results across all locations" : locationFilter === "all" ? "Everything at home"
            : locationFilter === "unassigned" ? "Items without a location"
                : `Inside your ${selectedLocation.toLocaleLowerCase()}`;
        const groups = restockGroups(), suggestions = restockAvailable ? restockSuggestions() : [];
        get("restockUnavailable").hidden = restockAvailable;
        get("reviewRestock").hidden = !suggestions.length;
        get("reviewRestock").textContent = `Review ${suggestions.length} restock suggestion${suggestions.length === 1 ? "" : "s"}`;
        get("stockCount").textContent = String(stock.length);
        const low = lowStockToAdd();
        get("stockSummaryCount").textContent = String(stock.length);
        get("stockLowCount").textContent = String(stock.filter(isLow).length);
        get("stockExpiryCount").textContent = String(stock.filter(entry => expiryStatus(entry)).length);
        get("addLowItems").hidden = !low.length;
        get("addLowItems").textContent = `Add ${low.length} low item${low.length === 1 ? "" : "s"} to list`;
        for (const entry of visible) {
            const batchName = entry.name + (entry.best_before ? " (best before " + entry.best_before + ")" : "") + (entry.storage_location ? " (in " + entry.storage_location + ")" : "");
            const row = $("details", "stock-card" + (isLow(entry) ? " stock-card-low" : ""));
            row.dataset.stockId = entry.id;
            row.open = expandedStock.has(entry.id);
            row.addEventListener("toggle", () => {
                if (row.open) expandedStock.add(entry.id);
                else expandedStock.delete(entry.id);
            });
            const summary = $("summary", "stock-card-summary");
            const icon = appearanceIcon(entry, "stock-card-icon");
            const name = $("div", "stock-card-name", entry.name);
            const description = `${entry.quantity}${entry.unit ? " " + entry.unit : ""} on hand${entry.container_size ? " · " + entry.container_size + " each" : ""}${entry.best_before ? " · best before " + entry.best_before : ""}${entry.storage_location ? " · " + entry.storage_location : ""}${entry.frozen_on ? " · frozen " + entry.frozen_on : ""}${entry.portion_label ? " · " + entry.portion_label : ""}`;
            name.append($("span", "stock-card-quantity", description));
            if (isLow(entry)) name.append($("span", "low-badge", "Running low"));
            const expiry = expiryStatus(entry);
            if (expiry) name.append($("span", "expiry-badge", expiry));
            const transfer = $("button", "quiet-button stock-transfer", "Move");
            transfer.type = "button";
            transfer.disabled = !canEdit;
            transfer.setAttribute("aria-label", "Move " + batchName + " to another location");
            transfer.addEventListener("click", event => {
                event.preventDefault();
                event.stopPropagation();
                openTransfer(entry);
            });
            summary.append(icon, name, transfer);
            const quantity = $("input", "stock-quantity-input");
            quantity.type = "number"; quantity.min = "0"; quantity.step = "any"; quantity.required = true; quantity.value = entry.quantity;
            quantity.disabled = !canEdit;
            quantity.setAttribute("aria-label", "Quantity on hand for " + batchName);
            quantity.addEventListener("change", () => {
                const value = quantity.valueAsNumber;
                if (!Number.isFinite(value) || value < 0) {
                    quantity.value = entry.quantity;
                    showMessage("stockStatus", "Enter a non-negative quantity.", true);
                    return;
                }
                run(() => changeStock(entry, {quantity: value}), "stockStatus");
            });
            const use = $("button", "quiet-button", "−1");
            use.type = "button";
            use.classList.add("stock-step");
            use.disabled = Number(entry.quantity) <= 0;
            use.disabled ||= !canEdit;
            use.setAttribute("aria-label", "Use one " + batchName);
            use.addEventListener("click", () => run(() => changeStock(entry, {quantity: Math.max(0, Number(entry.quantity) - 1)}), "stockStatus"));
            const more = $("button", "quiet-button", "+1");
            more.type = "button";
            more.disabled = !canEdit;
            more.classList.add("stock-step");
            more.setAttribute("aria-label", "Add one " + batchName);
            more.addEventListener("click", () => run(() => changeStock(entry, {quantity: Number(entry.quantity) + 1}), "stockStatus"));
            const min = $("input", "min-input");
            min.type = "number"; min.min = "0"; min.step = "any"; min.required = true; min.value = entry.min_quantity;
            min.disabled = !canEdit;
            min.title = "Low-stock level";
            min.setAttribute("aria-label", "Low-stock level for " + batchName);
            min.addEventListener("change", () => {
                const value = min.valueAsNumber;
                if (!Number.isFinite(value) || value < 0) {
                    min.value = entry.min_quantity;
                    showMessage("stockStatus", "Enter a non-negative low-stock level.", true);
                    return;
                }
                run(() => changeStock(entry, {min_quantity: value}), "stockStatus");
            });
            const add = $("button", isLow(entry) ? "primary" : "secondary", "Add to list");
            add.type = "button";
            add.disabled = !canEdit;
            add.classList.add("stock-card-add");
            add.setAttribute("aria-label", `Add ${batchName} to ${activeList()?.name || "your shopping list"}`);
            add.addEventListener("click", () => run(async () => {
                if (onList(entry)) { showMessage("stockStatus", `${entry.name} is already on your list.`); return; }
                await ensureActiveList();
                await addStockToList(entry);
                await loadItems();
                showMessage("stockStatus", `Added ${entry.name} to ${activeList().name}.`);
            }, "stockStatus"));
            const remove = $("button", "quiet-button danger", "×");
            remove.type = "button";
            remove.disabled = !canEdit;
            remove.setAttribute("aria-label", "Remove " + batchName + " from pantry");
            remove.addEventListener("click", () => {
                if (!window.confirm(`Remove "${batchName}" from your pantry?`)) return;
                run(async () => {
                    await editStockWithUndo(entry, null, true);
                }, "stockStatus");
            });
            const controls = $("div", "stock-card-controls");
            const levels = $("div", "stock-card-levels");
            const quantityLabel = $("label", "stock-level-label", "On hand");
            quantityLabel.append(quantity);
            const stepControls = $("div", "stock-step-controls");
            stepControls.append(use, more);
            const lowLabel = $("label", "stock-level-label", "Low at");
            lowLabel.append(min);
            levels.append(quantityLabel, lowLabel);
            const sizeLabel = $("label", "stock-level-label stock-size-label", "Container size (optional)");
            const size = $("input");
            size.type = "text";
            size.disabled = !canEdit;
            size.maxLength = 80;
            size.placeholder = "e.g. 500 g or 1 L";
            size.value = entry.container_size || "";
            size.setAttribute("aria-label", "Container size for " + batchName);
            size.addEventListener("change", () => {
                const value = size.value.trim();
                if (value !== (entry.container_size || "")) {
                    run(() => changeStock(entry, {container_size: value}), "stockStatus");
                }
            });
            sizeLabel.append(size);
            const dateLabel = $("label", "stock-level-label stock-size-label", "Best-before date (optional)");
            const date = $("input");
            date.type = "date";
            date.disabled = !canEdit;
            date.value = entry.best_before || "";
            date.setAttribute("aria-label", "Best-before date for " + batchName);
            date.addEventListener("change", () => {
                if (date.value !== (entry.best_before || "")) {
                    run(async () => {
                        try { await changeStock(entry, expiryFields(date.value)); }
                        catch (error) { date.value = entry.best_before || ""; throw error; }
                    }, "stockStatus");
                }
            });
            dateLabel.append(date);
            const targetLabel = $("label", "stock-level-label stock-size-label", "Restock target (optional)");
            const targetInput = $("input");
            const identity = restockIdentity(entry);
            const group = groups.get(restockKey(identity));
            targetInput.type = "number"; targetInput.min = "0"; targetInput.step = "any";
            targetInput.value = group.target ?? "";
            targetInput.disabled = !restockAvailable;
            targetInput.disabled ||= !canEdit;
            targetInput.setAttribute("aria-label", "Restock target for " + batchName);
            targetInput.addEventListener("change", () => {
                const value = targetInput.value === "" ? null : targetInput.valueAsNumber;
                if (value !== null && (!Number.isFinite(value) || value <= 0)) {
                    targetInput.value = group.target ?? "";
                    showMessage("stockStatus", "Enter a positive restock target, or clear it.", true);
                    return;
                }
                run(async () => {
                    try {
                        if (value === null) {
                            let query = sb.from("pantry_restock_targets").delete().eq("user_id", dataOwner());
                            query = scopeQuery(query).eq("name_key", identity.name_key).eq("unit_key", identity.unit_key).eq("barcode", identity.barcode);
                            assertResult(await query);
                        } else {
                            assertResult(await sb.from("pantry_restock_targets").upsert(
                                {...scopeFields(), household_id: shared ? household.id : null, ...identity, target_quantity: value},
                                {onConflict: "user_id,household_id,name_key,unit_key,barcode"}
                            ));
                        }
                        await loadStock();
                    } catch (error) { targetInput.value = group.target ?? ""; throw error; }
                }, "stockStatus");
            });
            targetLabel.append(targetInput);
            const targetHint = $("p", "hint", `Combined across batches with the same name, unit and barcode: ${group.quantity}${entry.unit ? " " + entry.unit : ""} on hand.`);
            const locationLabel = $("label", "stock-level-label stock-size-label", "Storage location (optional)");
            const locationInput = $("input");
            locationInput.type = "text";
            locationInput.disabled = !canEdit;
            locationInput.maxLength = 80;
            locationInput.setAttribute("list", "stockLocationOptions");
            locationInput.placeholder = "e.g. Pantry, Fridge, Freezer";
            locationInput.value = entry.storage_location || "";
            locationInput.setAttribute("aria-label", "Storage location for " + batchName);
            locationInput.addEventListener("change", () => {
                const value = locationInput.value.trim();
                locationInput.value = value;
                if (value !== (entry.storage_location || "")) {
                    run(async () => {
                        try { await changeStock(entry, {storage_location: value}); }
                        catch (error) { locationInput.value = entry.storage_location || ""; throw error; }
                    }, "stockStatus");
                }
            });
            locationLabel.append(locationInput);
            const freezerFields = $("div", "two-columns stock-size-label");
            for (const [field, title, type] of [["frozen_on", "Frozen on", "date"], ["portion_label", "Portion / leftovers label", "text"]]) {
                const label = $("label", "stock-level-label", title), input = $("input");
                input.type = type; input.value = entry[field] || ""; input.disabled = !canEdit;
                if (type === "text") input.maxLength = 120;
                input.setAttribute("aria-label", `${title} for ${batchName}`);
                input.addEventListener("change", () => run(async () => {
                    try { await changeStock(entry, {[field]: input.value.trim() || (type === "date" ? null : "")}); }
                    catch (error) { input.value = entry[field] || ""; throw error; }
                }, "stockStatus"));
                label.append(input); freezerFields.append(label);
            }
            const appearance = $("button", "quiet-button", "Photo / emoji");
            appearance.type = "button";
            appearance.disabled = !canEdit;
            appearance.setAttribute("aria-label", "Change photo or emoji for " + batchName);
            appearance.addEventListener("click", () => openAppearance(entry, "pantry_stock"));
            const move = $("button", "quiet-button", shared ? "Move to personal" : "Move to household");
            move.type = "button";
            move.disabled = !canEdit;
            move.hidden = !household || (shared && household.owner_id !== user.id);
            move.addEventListener("click", () => run(() => moveEntry("pantry_stock", entry), "stockStatus"));
            const credit = appearanceCredit(entry);
            controls.append(stepControls, add, remove);
            row.append(summary, levels, sizeLabel, dateLabel, locationLabel, freezerFields, targetLabel, targetHint, appearance, move);
            if (credit) row.append(credit);
            row.append(controls);
            box.append(row);
        }
        if (!visible.length) {
            const empty = $("div", "stock-empty");
            if (get("stockSearch").value.trim()) empty.append($("h3", "", "No matching items"), $("p", "muted", "Try an item name, location or portion label."));
            else if (stock.length) empty.append($("h3", "", "No items in this location"), $("p", "muted", "Choose another location or assign a location to an item."));
            else if (offlineMode || !navigator.onLine) empty.append($("h3", "", "House pantry needs a connection"), $("p", "muted", "Your saved shopping lists remain available offline."));
            else empty.append($("span", "stock-empty-icon", "🫙"), $("h3", "", "Your shelves are ready"), $("p", "muted", "Add the things you keep at home and your pantry will take shape."));
            box.append(empty);
        }
    }
    get("addLowItems").addEventListener("click", () => run(async () => {
        const low = lowStockToAdd();
        await ensureActiveList();
        for (const entry of low) await addStockToList(entry);
        await loadItems();
        showMessage("stockStatus", `Added ${low.length} low item${low.length === 1 ? "" : "s"} to ${activeList().name}.`);
    }, "stockStatus"));
    let reviewedRestock = [];
    get("reviewRestock").addEventListener("click", () => run(async () => {
        await loadItems();
        await loadStock();
        reviewedRestock = restockSuggestions();
        if (!reviewedRestock.length) {
            showMessage("stockStatus", "No restock suggestions are available. Refresh your pantry and list.");
            return;
        }
        const box = get("restockSuggestions");
        box.replaceChildren();
        reviewedRestock.forEach((group, index) => {
            const row = $("div", "restock-row");
            const label = group.entry.name + (group.entry.unit ? " (" + group.entry.unit + ")" : "") + (group.identity.barcode ? " · barcode " + group.identity.barcode : "");
            const include = $("input");
            include.type = "checkbox"; include.checked = true;
            include.setAttribute("aria-label", "Include " + label);
            const description = $("span", "", `${label}: ${group.quantity} on hand, target ${group.target}`);
            const quantity = $("input");
            quantity.type = "number"; quantity.min = "0"; quantity.step = "any"; quantity.required = true; quantity.value = group.needed;
            quantity.dataset.index = String(index);
            quantity.setAttribute("aria-label", "Quantity to buy for " + label);
            include.addEventListener("change", () => { quantity.disabled = !include.checked; });
            row.append(include, description, quantity);
            box.append(row);
        });
        showMessage("restockStatus", "");
        get("restockDialog").showModal();
    }, "stockStatus"));
    get("closeRestock").addEventListener("click", () => get("restockDialog").close());
    get("restockForm").addEventListener("submit", event => {
        event.preventDefault();
        run(async () => {
            const selected = [...get("restockSuggestions").querySelectorAll('input[type="number"]:not(:disabled)')].map(input => ({
                group: reviewedRestock[Number(input.dataset.index)], quantity: input.valueAsNumber
            }));
            if (!selected.length) throw new Error("Select at least one suggestion.");
            if (selected.some(item => !Number.isFinite(item.quantity) || item.quantity <= 0)) throw new Error("Enter a positive quantity for each selected item.");
            await ensureActiveList();
            await loadItems();
            await loadStock();
            const current = new Map(restockSuggestions().map(group => [group.key, group]));
            if (selected.some(({group}) => !current.has(group.key) || current.get(group.key).needed !== group.needed)) {
                throw new Error("Stock, targets, or the shopping list changed. Close and review the suggestions again.");
            }
            const additions = selected.map(({group, quantity}) => {
                const entry = current.get(group.key).entry;
                const values = {user_id: dataOwner(), list_id: activeId, name: entry.name, ...itemDefaults(entry.name), quantity, unit: entry.unit || ""};
                if (entry.appearance && Object.keys(entry.appearance).length) values.appearance = entry.appearance;
                return values;
            });
            assertResult(await sb.from("pantry_items").insert(additions));
            get("restockDialog").close();
            try {
                await loadItems();
                showMessage("stockStatus", `Added ${additions.length} restock item${additions.length === 1 ? "" : "s"} to ${activeList().name}.`);
            } catch (error) {
                console.error("Pantry:", error);
                showMessage("stockStatus", "Items were added, but the list could not be refreshed. Refresh before adding more.", true);
            }
        }, "restockStatus");
    });
    function updateStockBarcodeInfo() {
        const hasAppearance = Boolean(stockAddAppearance && Object.keys(stockAddAppearance).length);
        get("stockBarcodeInfo").hidden = !hasAppearance;
        get("stockBarcodeInfo").textContent = stockAddAppearance?.barcode
            ? `Barcode ${stockAddAppearance.barcode}. ${stockAddAppearance.image_url ? "Confirmed product photo included." : "Automatic emoji or selected fallback; no product photo."}`
            : hasAppearance ? "Manual item with your selected fallback emoji." : "";
        get("clearStockBarcode").hidden = !hasAppearance;
    }
    get("clearStockBarcode").addEventListener("click", () => {
        stockAddAppearance = null;
        updateStockBarcodeInfo();
    });
    function openStockAdd() {
        showMessage("stockAddStatus", "");
        if (!get("stockName").value && !get("stockLocation").value && locationFilter.startsWith("place:")) {
            get("stockLocation").value = get("stockLocationFilter").selectedOptions[0].textContent;
        }
        get("stockAddDialog").showModal();
        get("stockName").focus();
    }
    get("openStockAdd").addEventListener("click", openStockAdd);
    get("closeStockAdd").addEventListener("click", () => get("stockAddDialog").close());
    get("stockAddDialog").addEventListener("cancel", event => {
        if (get("saveStock").disabled) event.preventDefault();
    });
    get("stockForm").addEventListener("submit", event => {
        event.preventDefault();
        run(async () => {
            get("saveStock").disabled = true;
            get("closeStockAdd").disabled = true;
            try {
                const name = get("stockName").value.trim(), quantity = Number(get("stockQty").value);
                if (!name || !Number.isFinite(quantity) || quantity < 0) throw new Error("Enter an item name and a valid quantity.");
                const size = get("stockSize").value.trim();
                const values = {...scopeFields(), name, quantity, unit: get("stockUnit").value.trim()};
                if (stockAddAppearance && Object.keys(stockAddAppearance).length) values.appearance = stockAddAppearance;
                if (size) values.container_size = size;
                if (get("stockBestBefore").value) Object.assign(values, expiryFields(get("stockBestBefore").value));
                const location = get("stockLocation").value.trim();
                if (location) values.storage_location = location;
                if (get("stockFrozenOn").value) values.frozen_on = get("stockFrozenOn").value;
                if (get("stockPortionLabel").value.trim()) values.portion_label = get("stockPortionLabel").value.trim();
                assertStockResult(await sb.from("pantry_stock").insert(values));
                stockAddAppearance = null;
                updateStockBarcodeInfo();
                get("stockFrozenOn").value = ""; get("stockPortionLabel").value = "";
                get("stockName").value = ""; get("stockQty").value = "1"; get("stockUnit").value = ""; get("stockSize").value = ""; get("stockBestBefore").value = ""; get("stockLocation").value = "";
                get("stockAddDialog").close();
                try {
                    await loadStock();
                    showMessage("stockStatus", `Added ${name} to your pantry.`);
                } catch (error) {
                    console.error("Pantry:", error);
                    showMessage("stockStatus", `Added ${name}, but could not refresh your pantry. Please reload the page.`, true);
                }
            } finally {
                get("saveStock").disabled = false;
                get("closeStockAdd").disabled = false;
            }
        }, "stockAddStatus");
    });
    function findMemory(name) {
        return priceMemory.find(item => item.name_key === name.trim().toLowerCase());
    }
    function itemDefaults(name) {
        const memory = findMemory(name);
        const original = window.pantryPricing.defaults(name);
        if (!memory) return original;
        return {
            unit: memory.unit || "",
            estimated_unit_price: memory.estimated_unit_price,
            package_type: memory.package_type, package_count: memory.package_count,
            size_value: memory.size_value, size_unit: memory.size_unit,
            tax_class: memory.tax_class, deposit_containers: memory.deposit_containers
        };
    }
    const money = value => "$" + Number(value).toFixed(2);
    function overridesForRegion() {
        return Object.fromEntries(depositRates.filter(row => row.region === region).map(row => [row.name_key, row.rate]));
    }
    async function loadDepositRates() {
        depositRates = assertResult(await sb.from("pantry_deposit_overrides").select("*").eq("user_id", user.id)) || [];
    }
    function applyRegion(code) {
        region = window.pantryPricing.regions[code] ? code : "";
        get("regionSelect").value = region;
        get("regionButton").textContent = region ? "📍 " + window.pantryPricing.regions[region].name : "📍 Set region";
        if (user) localStorage.setItem("pantry_region_" + user.id, region);
        renderItems();
        showMessage("regionStatus", region
            ? `Using ${window.pantryPricing.regions[region].name}. Verify each item's tax class and deposits.`
            : "Select a region to estimate taxes and deposits.");
    }
    Object.entries(window.pantryPricing.regions).forEach(([code, details]) => {
        const option = $("option", "", details.name);
        option.value = code;
        get("regionSelect").append(option);
    });
    get("stockButton").addEventListener("click", () => {
        if (location.hash !== "#stock") location.hash = "stock";
        else renderPage();
    });
    get("backToList").addEventListener("click", () => {
        if (location.hash !== "#list") location.hash = "list";
        else renderPage();
    });
    get("regionButton").addEventListener("click", () => get("regionDialog").showModal());
    get("closeRegion").addEventListener("click", () => get("regionDialog").close());
    get("regionSelect").addEventListener("change", () => applyRegion(get("regionSelect").value));
    get("detectRegion").addEventListener("click", () => run(async () => {
        if (!navigator.geolocation) throw new Error("Location is unavailable. Choose your region manually.");
        get("detectRegion").disabled = true;
        showMessage("regionStatus", "Requesting location permission…");
        try {
            const position = await new Promise((resolve, reject) => navigator.geolocation.getCurrentPosition(resolve, reject, {
                enableHighAccuracy:false, timeout:10000, maximumAge:0
            }));
            const url = new URL("https://nominatim.openstreetmap.org/reverse");
            url.searchParams.set("format", "jsonv2");
            url.searchParams.set("addressdetails", "1");
            url.searchParams.set("zoom", "5");
            url.searchParams.set("lat", position.coords.latitude.toFixed(1));
            url.searchParams.set("lon", position.coords.longitude.toFixed(1));
            const controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), 12000);
            let response;
            try { response = await fetch(url, {signal:controller.signal, headers:{Accept:"application/json"}}); }
            finally { clearTimeout(timeout); }
            if (!response.ok) throw new Error("Location lookup failed. Choose your region manually.");
            const data = await response.json();
            const detected = window.pantryPricing.regionFromAddress(data.address);
            if (!detected) throw new Error("Could not identify a Canadian region. Choose it manually.");
            applyRegion(detected);
            showMessage("regionStatus", `Detected ${window.pantryPricing.regions[detected].name}. Please verify the selection.`);
        } catch (error) {
            if (error.code === 1) throw new Error("Location permission denied or blocked. Allow location in your browser's site settings, or choose your region manually.");
            if (error.name === "AbortError" || error.code === 3) throw new Error("Location lookup timed out. Choose your region manually.");
            if (error instanceof TypeError) throw new Error("Location service unavailable. Choose your region manually.");
            throw error;
        } finally { get("detectRegion").disabled = false; }
    }, "regionStatus"));
    function renderEstimate() {
        const estimate = window.pantryPricing.estimate(items, region, overridesForRegion());
        get("estimateTotal").textContent = money(estimate.total);
        get("estimateBreakdown").textContent = `Items ${money(estimate.subtotal)} · estimated tax ${money(estimate.tax)} · deposits ${money(estimate.deposits)}`;
        const notes = [];
        if (estimate.missingPrices) notes.push(`${estimate.missingPrices} item(s) have no price`);
        if (estimate.unknownTax) notes.push(`${estimate.unknownTax} priced item(s) have unknown tax`);
        if (estimate.unknownDeposits) notes.push(`${estimate.unknownDeposits} item(s) have unknown deposits`);
        const missingContainers = items.filter(item =>
            Number(item.deposit_containers || 0) === 0 &&
            ["gst", "gst_pst"].includes(window.pantryPricing.defaults(item.name || "").tax_class)
        ).length;
        if (missingContainers) notes.push(`${missingContainers} beverage item(s) may need a container count; use Edit`);
        notes.push(region ? `${window.pantryPricing.regions[region].name} estimate; check tax classes, deposits and recycling fees` : "Select a region to estimate taxes and deposits");
        get("estimateWarning").textContent = notes.join(" · ") + ".";
    }
    function openItemDialog(item) {
        itemAddAppearance = !item.id ? item.appearance || null : null;
        get("itemBarcodeInfo").hidden = !itemAddAppearance?.barcode;
        get("itemBarcodeInfo").textContent = itemAddAppearance?.barcode ? `Barcode ${itemAddAppearance.barcode}. Review the product name and quantity before adding.` : "";
        editingId = item.id || null;
        get("editHeading").textContent = editingId ? "Edit item" : "Add item";
        get("saveItemDetails").textContent = editingId ? "Save changes" : "Add item";
        get("editName").value = item.name || "";
        get("editQuantity").value = item.quantity || 1;
        get("editUnit").value = item.unit || "";
        get("editPackage").value = item.package_type || "each";
        get("editPackCount").value = item.package_count || 1;
        get("editSize").value = item.size_value ?? "";
        get("editSizeUnit").value = item.size_unit || "";
        get("editPrice").value = item.estimated_unit_price ?? "";
        get("editTax").value = item.tax_class || "unknown";
        taxOverride = false;
        updateTaxHelp();
        get("editDeposit").value = item.deposit_containers ?? 0;
        const existingRate = overridesForRegion()[String(item.name || "").trim().toLowerCase()];
        get("editDepositOverride").value = existingRate ?? "";
        depositOverride = false;
        get("packageDetails").open = false;
        get("depositDetails").open = false;
        showMessage("editStatus", "");
        get("editDialog").showModal();
    }
    function updateTaxHelp() {
        get("taxHelp").textContent = get("editTax").value === "unknown"
            ? "Not enough information to suggest a tax class. Select one if you know it."
            : "Suggestion or saved choice only: check the product and shopping region. Tax rules can depend on packaging and ingredients.";
    }
    get("openItemDetails").addEventListener("click", () => {
        const name = get("itemName").value.trim();
        openItemDialog({name, ...itemDefaults(name)});
    });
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
        renderPage();
        if (activeList()) get("listTitle").textContent = activeList().name;
        renderWorkspace();
        renderStock();
    }
    function renderItems() {
        const needed = get("neededItems"), checked = get("checkedItems");
        needed.replaceChildren(); checked.replaceChildren();
        const bought = items.filter(item => item.checked).length;
        get("needCount").textContent = String(items.length - bought);
        get("checkedCount").textContent = String(bought);
        get("listProgress").textContent = `${items.length - bought} needed · ${bought} in your cart`;
        get("checkoutHint").textContent = bought ? `${bought} item${bought === 1 ? "" : "s"} ready to save` : "Check items as you shop.";
        get("checkoutButton").disabled = !bought || offlineMode || !navigator.onLine;
        renderEstimate();
        renderSuggestions();
        for (const item of items) {
            const row = $("div", "item" + (item.checked ? " checked" : ""));
            const toggle = $("button", "check", item.checked ? "✓" : "");
            toggle.type = "button";
            toggle.setAttribute("aria-label", `${item.checked ? "Mark as needed" : "Mark as in cart"}: ${item.name}`);
            toggle.addEventListener("click", () => run(async () => {
                if (!navigator.onLine || offlineMode) {
                    item.checked = !item.checked;
                    queueOfflineChange({type: "checked", userId: dataOwner(), itemId: item.id, checked: item.checked});
                    cacheItems();
                    renderItems();
                    return;
                }
                assertResult(await sb.from("pantry_items").update({checked: !item.checked}).eq("user_id", dataOwner()).eq("id", item.id));
                await loadItems();
            }));
            const name = $("div", "item-name", item.name);
            const size = item.size_value ? ` · ${item.size_value} ${item.size_unit || ""}` : "";
            const pack = item.package_count > 1 ? ` · ${item.package_count} per ${item.package_type}` : item.package_type && item.package_type !== "each" ? ` · ${item.package_type}` : "";
            const price = item.estimated_unit_price !== null && item.estimated_unit_price !== undefined ? ` · est. ${money(Number(item.quantity) * Number(item.estimated_unit_price))}` : " · price unknown";
            const comparison = window.pantryPricing.unitCost(item);
            let deposit = "";
            if (Number(item.deposit_containers) > 0) {
                const key = String(item.name || "").trim().toLowerCase();
                const rate = window.pantryPricing.depositRate(region, item, overridesForRegion()[key]);
                deposit = rate === null ? " · deposit unknown" : ` · deposit ${money(rate * Number(item.deposit_containers) * Number(item.quantity))}`;
            }
            name.append($("small", "", `${item.quantity} ${item.unit || ""}${pack}${size}${price}${comparison ? " · " + comparison : ""}${deposit}`.trim()));
            const edit = $("button", "quiet-button", "Edit");
            edit.type = "button";
            edit.disabled = offlineMode || !navigator.onLine;
            edit.setAttribute("aria-label", "Edit " + item.name);
            edit.addEventListener("click", () => openItemDialog(item));
            const flipp = $("a", "flipp-link", "Flipp");
            const url = new URL("https://flipp.com/search");
            url.searchParams.set("q", item.name);
            const postal = localStorage.getItem("pantry_flipp_postal") || "";
            if (postal) url.searchParams.set("postal_code", postal.replace(/\s/g, ""));
            flipp.href = url.href; flipp.target = "_blank"; flipp.rel = "noopener noreferrer";
            flipp.setAttribute("aria-label", "Find " + item.name + " on Flipp");
            const remove = $("button", "quiet-button danger", "×");
            remove.type = "button";
            remove.disabled = offlineMode || !navigator.onLine;
            remove.setAttribute("aria-label", "Remove " + item.name);
            remove.addEventListener("click", () => {
                if (!window.confirm(`Remove "${item.name}" from this list?`)) return;
                run(async () => {
                    assertResult(await sb.from("pantry_items").delete().eq("user_id", dataOwner()).eq("id", item.id));
                    await loadItems();
                });
            });
            const visual = appearanceIcon(item, "item-icon");
            const appearance = $("button", "quiet-button appearance-button", "Photo / emoji");
            appearance.type = "button";
            appearance.disabled = offlineMode || !navigator.onLine;
            appearance.setAttribute("aria-label", "Change photo or emoji for " + item.name);
            appearance.addEventListener("click", () => openAppearance(item, "pantry_items"));
            const credit = appearanceCredit(item);
            if (credit) name.append(credit);
            row.append(toggle, visual, name, flipp, edit, appearance, remove);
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
            assertResult(await sb.from("pantry_lists").insert({id, ...scopeFields(), name}));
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
            const remembered = findMemory(name);
            if (!activeId) throw new Error("Create or select a list before adding items.");
            if (!navigator.onLine || offlineMode) {
                const item = {id: crypto.randomUUID(), user_id: dataOwner(), list_id: activeId, name, quantity: 1, unit: "", checked: false, ...itemDefaults(name)};
                queueOfflineChange({type: "add", item});
                items.push(item);
                cacheItems();
                get("itemName").value = "";
                renderItems();
                get("itemName").focus();
                return;
            }
            assertResult(await sb.from("pantry_items").insert({user_id: dataOwner(), list_id: activeId, name, ...itemDefaults(name)}));
            get("itemName").value = "";
            await loadItems();
            get("priceHint").textContent = remembered
                ? `Used the last reviewed price and package for ${name}. Check size and price with Edit.`
                : "Press Enter to add another. Use Edit for quantity, size and pricing.";
            get("itemName").focus();
        });
    });
    get("editForm").addEventListener("submit", event => {
        event.preventDefault();
        run(async () => {
            const name = get("editName").value.trim(), quantity = Number(get("editQuantity").value);
            if (!name || !Number.isFinite(quantity) || quantity <= 0) throw new Error("Enter a name and a valid quantity.");
            const packageCount = Number(get("editPackCount").value), depositContainers = Number(get("editDeposit").value);
            if (!Number.isInteger(packageCount) || packageCount < 1 || !Number.isInteger(depositContainers) || depositContainers < 0) throw new Error("Enter whole numbers for package and deposit counts.");
            if (depositContainers > 0 && !Number.isInteger(quantity)) throw new Error("Use a whole quantity for deposit-bearing packages.");
            const size = get("editSize").value, sizeUnit = get("editSizeUnit").value;
            if (!!size !== !!sizeUnit) {
                get("packageDetails").open = true;
                throw new Error("Enter both a size and its unit, or leave both blank.");
            }
            const rate = get("editDepositOverride").value;
            if (rate !== "" && !region) {
                get("depositDetails").open = true;
                throw new Error("Choose a region before saving a deposit override.");
            }
            const nameKey = name.toLowerCase(), existingRate = overridesForRegion()[nameKey];
            let rateChanged = false;
            if (region && rate !== "") {
                assertResult(await sb.from("pantry_deposit_overrides").upsert({user_id:user.id, region, name_key:nameKey, rate:Number(rate)}, {onConflict:"user_id,region,name_key"}));
                rateChanged = true;
            } else if (region && existingRate !== undefined) {
                assertResult(await sb.from("pantry_deposit_overrides").delete().eq("user_id", user.id).eq("region", region).eq("name_key", nameKey));
                rateChanged = true;
            }
            if (rateChanged) {
                try { await loadDepositRates(); }
                catch (error) { throw new Error("Deposit override was saved, but could not be refreshed; item changes were not saved: " + error.message); }
            }
            const values = {
                name, quantity, unit: get("editUnit").value.trim(),
                package_type: get("editPackage").value, package_count: packageCount,
                size_value: size || null, size_unit: sizeUnit,
                estimated_unit_price: get("editPrice").value || null,
                tax_class: get("editTax").value, deposit_containers: depositContainers
            };
            try {
                if (editingId) {
                    assertResult(await sb.from("pantry_items").update(values).eq("user_id", dataOwner()).eq("id", editingId));
                } else {
                    if (!activeId) throw new Error("Select a shopping list before adding items.");
                    assertResult(await sb.from("pantry_items").insert({...values, ...(itemAddAppearance ? {appearance: itemAddAppearance} : {}), user_id:dataOwner(), list_id:activeId}));
                    get("itemName").value = "";
                }
            } catch (error) {
                if (rateChanged) throw new Error("Deposit override saved, but item changes failed: " + error.message);
                throw error;
            }
            get("editDialog").close();
            await loadItems();
        }, "editStatus");
    });
    get("editDeposit").addEventListener("input", () => { depositOverride = true; });
    get("editTax").addEventListener("change", () => { taxOverride = true; updateTaxHelp(); });
    get("editForm").addEventListener("invalid", event => {
        const section = event.target.closest("details");
        if (section) section.open = true;
    }, true);
    function suggestDeposit() {
        if (depositOverride) return;
        const detected = window.pantryPricing.defaults(get("editName").value);
        const type = get("editPackage").value;
        if (detected.tax_class !== "gst_pst" && detected.tax_class !== "gst") return;
        if (["case", "carton", "pack", "can", "bottle"].includes(type)) {
            get("editDeposit").value = ["can", "bottle"].includes(type) ? 1 : get("editPackCount").value;
        } else {
            get("editDeposit").value = 0;
        }
    }
    get("editPackage").addEventListener("change", suggestDeposit);
    get("editPackCount").addEventListener("input", suggestDeposit);
    get("editName").addEventListener("input", () => {
        const detected = window.pantryPricing.defaults(get("editName").value);
        if (!taxOverride) get("editTax").value = detected.tax_class;
        updateTaxHelp();
        suggestDeposit();
    });
    get("itemName").addEventListener("input", () => {
        const memory = findMemory(get("itemName").value);
        get("priceHint").textContent = memory
            ? `Last reviewed: ${memory.estimated_unit_price === null ? "price unknown" : money(memory.estimated_unit_price) + " per " + (memory.unit || memory.package_type)} · ${memory.package_count} per ${memory.package_type}${memory.size_value ? ` · ${memory.size_value} ${memory.size_unit}` : ""}. Review after adding.`
            : "Press Enter to add another. Use Edit for quantity, size and pricing.";
    });
    get("postalCode").value = localStorage.getItem("pantry_flipp_postal") || "";
    get("postalForm").addEventListener("submit", event => {
        event.preventDefault();
        const code = get("postalCode").value.toUpperCase().replace(/\s/g, "");
        if (code && !/^[A-Z]\d[A-Z]\d[A-Z]\d$/.test(code)) { showMessage("postalStatus", "Enter a Canadian postal code or leave it blank.", true); return; }
        localStorage.setItem("pantry_flipp_postal", code ? code.slice(0, 3) + " " + code.slice(3) : "");
        get("postalCode").value = localStorage.getItem("pantry_flipp_postal") || "";
        showMessage("postalStatus", "Saved on this device.");
        renderItems();
    });
    get("deleteList").addEventListener("click", () => {
        if (!activeList() || !window.confirm(`Delete "${activeList().name}" and all items in it? Shopping history will be kept.`)) return;
        run(async () => {
            assertResult(await sb.from("pantry_lists").delete().eq("user_id", dataOwner()).eq("id", activeId));
            await loadLists(null);
        });
    });

    function addReviewItem(item, extra = false) {
        const defaults = {...window.pantryPricing.defaults(item.name || ""), ...item};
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
        const details = $("details", "review-details");
        details.open = true;
        details.append($("summary", "", "Review package, size and tax"));
        const grid = $("div", "review-fields");
        const addSelect = (label, field, options, value) => {
            const wrapper = $("label", "", label), input = $("select");
            input.dataset.field = field;
            options.forEach(([key, text]) => {
                const option = $("option", "", text); option.value = key; input.append(option);
            });
            input.value = value;
            wrapper.append(input); grid.append(wrapper);
        };
        const addNumber = (label, field, value, min, step) => {
            const wrapper = $("label", "", label), input = $("input");
            input.type = "number"; input.dataset.field = field; input.min = min;
            input.step = step; input.value = value ?? "";
            if (field !== "size_value") input.required = true;
            wrapper.append(input); grid.append(wrapper);
        };
        addSelect("Package", "package_type", [["each","Each"],["case","Case"],["carton","Carton"],["pack","Pack"],["can","Can"],["bottle","Bottle"],["box","Box"],["bag","Bag"],["other","Other"]], defaults.package_type || "each");
        addNumber("Items per package", "package_count", defaults.package_count || 1, "1", "1");
        addNumber("Size per item", "size_value", defaults.size_value, "0.001", "any");
        addSelect("Size unit", "size_unit", [["","None"],["mL","mL"],["L","L"],["g","g"],["kg","kg"],["oz","oz"],["lb","lb"]], defaults.size_unit || "");
        addSelect("Tax class", "tax_class", [["unknown","Unknown"],["exempt","Exempt"],["gst","GST only (verify for HST)"],["gst_pst","Standard taxable"],["gst_liquor","Liquor (verify)"]], defaults.tax_class || "unknown");
        addNumber("Deposit containers per package", "deposit_containers", defaults.deposit_containers ?? 0, "0", "1");
        details.append(grid);
        row.append(top, fields, details); get("reviewItems").append(row);
    }
    get("checkoutButton").addEventListener("click", () => {
        const checked = items.filter(item => item.checked);
        if (!checked.length) return;
        checkoutId = crypto.randomUUID(); checkoutListId = activeId;
        checkoutIds = checked.map(item => item.id); uploadedPath = null; pendingSave = null;
        get("reviewItems").replaceChildren();
        checked.forEach(item => addReviewItem(item));
        get("tripTotal").value = ""; get("tripTax").value = ""; get("tripDeposit").value = ""; get("receiptFile").value = "";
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
        suggestions.append($("p", "hint", "Match a line to a checked item or add it as an extra. Check all names and prices."));
        candidates.forEach(candidate => {
            const row = $("div", "ocr-suggestion"), label = $("label", "", `${candidate.name} · $${candidate.line_total}`);
            const select = $("select");
            select.setAttribute("aria-label", `Match ${candidate.name}`);
            const extra = $("option", "", "Add as extra"); extra.value = "extra"; select.append(extra);
            Array.from(get("reviewItems").children).filter(item => item.dataset.sourceId).forEach(item => {
                const option = $("option", "", `Match: ${item.querySelector(".row-top input").value}`);
                option.value = item.dataset.sourceId; select.append(option);
            });
            label.append(select);
            const button = $("button", "secondary", "Apply");
            button.type = "button";
            button.addEventListener("click", () => {
                if (select.value === "extra") addReviewItem(candidate, true);
                else {
                    const match = Array.from(get("reviewItems").children).find(item => item.dataset.sourceId === select.value);
                    if (!match) { showMessage("checkoutStatus", "That item is no longer available for matching.", true); return; }
                    match.querySelector('[data-field="Line total"]').value = candidate.line_total;
                }
                button.disabled = true; select.disabled = true;
            });
            row.append(label, button); suggestions.append(row);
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
            line_total: row.querySelector('[data-field="Line total"]').value || null,
            package_type: row.querySelector('[data-field="package_type"]').value,
            package_count: Number(row.querySelector('[data-field="package_count"]').value),
            size_value: row.querySelector('[data-field="size_value"]').value || null,
            size_unit: row.querySelector('[data-field="size_unit"]').value,
            tax_class: row.querySelector('[data-field="tax_class"]').value,
            deposit_containers: Number(row.querySelector('[data-field="deposit_containers"]').value)
        }));
    }
    function lockReview(locked) {
        get("checkoutForm").querySelectorAll("input, textarea, select, button:not(#saveTrip)").forEach(el => { el.disabled = locked; });
        get("saveTrip").textContent = locked ? "Retry saving trip" : "Save trip & clear checked items";
    }
    async function submitPending() {
        const result = await sb.rpc(Object.prototype.hasOwnProperty.call(pendingSave, "p_tax_paid") ? "pantry_finish_trip_v2" : "pantry_finish_trip", pendingSave);
        if (result.error) {
            // A database error response confirms the transaction did not commit.
            if (/^(P0001|22|23|42|PGRST)/.test(result.error.code || "")) {
                sessionStorage.removeItem(pendingKey());
                sessionStorage.removeItem(pendingScopeKey());
                pendingSave = null;
                lockReview(false);
            }
            throw new Error(result.error.message || "Unable to save trip. Retry safely.");
        }
        sessionStorage.removeItem(pendingKey());
        sessionStorage.removeItem(pendingScopeKey());
        pendingSave = null;
        lockReview(false);
        get("checkoutDialog").close();
        await loadLists(checkoutListId);
        await loadPriceMemory();
        await loadStock();
        await loadFrequent();
        showMessage("status", "Trip saved. Checked items were removed from the list and added to your pantry.");
        if (stock.some(entry => !entry.storage_location && Number(entry.quantity) > 0)) await openPutAway();
    }
    get("checkoutForm").addEventListener("submit", event => {
        event.preventDefault();
        run(async () => {
            if (pendingSave) { await submitPending(); return; }
            if (typeof sb.rpc !== "function") throw new Error("Checkout requires a modern browser with Supabase support.");
            const review = collectReview();
            if (review.some(item => !item.name || !Number.isFinite(item.quantity) || item.quantity <= 0 || !Number.isInteger(item.package_count) || item.package_count < 1 || !Number.isInteger(item.deposit_containers) || item.deposit_containers < 0 || (!!item.size_value !== !!item.size_unit) || (item.deposit_containers > 0 && !Number.isInteger(item.quantity)))) throw new Error("Check each item's quantity, package counts and size. Deposit-bearing quantities must be whole numbers.");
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
                p_total: get("tripTotal").value || null, p_receipt_path: uploadedPath, p_items: review,
                p_tax_paid: get("tripTax").value || null, p_deposit_paid: get("tripDeposit").value || null
            };
            // Persist the immutable request before sending, so a lost response can be retried safely.
            sessionStorage.setItem(pendingKey(), JSON.stringify(payload));
            sessionStorage.setItem(pendingScopeKey(), shared ? household.id : "personal");
            pendingSave = payload;
            lockReview(true);
            await submitPending();
        }, "checkoutStatus");
    });

    let months = [];
    const budgetKey = () => "pantry_budget_" + user.id;
    function renderSpending() {
        const budget = Number(get("budgetInput").value) || 0;
        const stats = get("spendingStats"), chart = get("spendingChart");
        stats.replaceChildren(); chart.replaceChildren();
        if (!months.length) return;
        const current = months[months.length - 1];
        const totals = months.reduce((sum, m) => ({total: sum.total + m.total, tax: sum.tax + m.tax, deposit: sum.deposit + m.deposit, trips: sum.trips + m.trips}), {total: 0, tax: 0, deposit: 0, trips: 0});
        for (const [label, value] of [["This month", money(current.total)], ["Avg / month", money(totals.total / months.length)], ["Tax paid", money(totals.tax)], ["Deposits paid", money(totals.deposit)]]) {
            const box = $("div", "", label); box.append($("strong", "", value)); stats.append(box);
        }
        const width = 600, height = 220, pad = 30;
        const max = Math.max(budget, ...months.map(m => m.total), 1);
        const slot = (width - pad * 2) / months.length, barWidth = Math.min(40, slot * 0.7);
        const svg = svgEl("svg", {viewBox: `0 0 ${width} ${height}`});
        months.forEach((m, index) => {
            const barHeight = m.total / max * (height - pad * 2), cx = pad + slot * index + slot / 2;
            const over = budget > 0 && m.total > budget;
            const bar = svgEl("rect", {x: cx - barWidth / 2, y: height - pad - barHeight, width: barWidth, height: barHeight, fill: over ? "#a53434" : "#176645", rx: 3});
            bar.append(svgEl("title", {}, `${m.label}: ${money(m.total)} over ${m.trips} trip(s)`));
            svg.append(bar, svgEl("text", {x: cx, y: height - 10, "font-size": 10, fill: "#687c70", "text-anchor": "middle"}, m.label));
        });
        if (budget > 0) {
            const by = height - pad - budget / max * (height - pad * 2);
            svg.append(svgEl("line", {x1: pad, x2: width - pad, y1: by, y2: by, stroke: "#e8ad42", "stroke-width": 2, "stroke-dasharray": "6 4"}));
        }
        chart.append(svg);
        get("spendingStatus").textContent = budget > 0
            ? (current.total > budget ? `Over budget by ${money(current.total - budget)} this month.` : `${money(budget - current.total)} left in this month's budget.`)
            : "";
    }
    get("closeSpending").addEventListener("click", () => get("spendingDialog").close());
    get("budgetInput").addEventListener("input", () => {
        localStorage.setItem(budgetKey(), get("budgetInput").value);
        renderSpending();
    });
    get("spendingButton").addEventListener("click", () => run(async () => {
        const trips = assertResult(await scopeQuery(sb.from("pantry_trips").select("total,tax_paid,deposit_paid,completed_at").eq("user_id", dataOwner()).not("total", "is", null).limit(5000))) || [];
        const byMonth = new Map();
        for (const trip of trips) {
            const when = new Date(trip.completed_at);
            const key = `${when.getFullYear()}-${String(when.getMonth() + 1).padStart(2, "0")}`;
            const m = byMonth.get(key) || {key, label: when.toLocaleDateString(undefined, {month: "short"}), total: 0, tax: 0, deposit: 0, trips: 0};
            m.total += Number(trip.total); m.tax += Number(trip.tax_paid || 0); m.deposit += Number(trip.deposit_paid || 0); m.trips++;
            byMonth.set(key, m);
        }
        const now = new Date();
        months = [];
        for (let i = 11; i >= 0; i--) {
            const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
            const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
            months.push(byMonth.get(key) || {key, label: d.toLocaleDateString(undefined, {month: "short"}), total: 0, tax: 0, deposit: 0, trips: 0});
        }
        get("budgetInput").value = localStorage.getItem(budgetKey()) || "";
        showMessage("spendingStatus", trips.length ? "" : "No trips with a total yet. Enter the total paid when you finish a trip.");
        get("spendingDialog").showModal();
        renderSpending();
    }));
    let recipes = [], mealPlanWeek = "", mealPlanData = {slots: {}}, mealPlanDirty = false, recipeDialogMode = "recipe";
    const mealDays = [
        ["mon", "Monday"], ["tue", "Tuesday"], ["wed", "Wednesday"], ["thu", "Thursday"],
        ["fri", "Friday"], ["sat", "Saturday"], ["sun", "Sunday"]
    ];
    const mealTypes = [["breakfast", "Breakfast"], ["lunch", "Lunch"], ["dinner", "Dinner"]];
    function dateKey(date) {
        return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    }
    function mondayOf(date) {
        const monday = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12);
        monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
        return dateKey(monday);
    }
    function mealPlanDate(offset) {
        const date = new Date(`${mealPlanWeek}T12:00:00`);
        date.setDate(date.getDate() + offset);
        return date;
    }
    function updateMealPlanActions() {
        get("addPlannedIngredients").disabled = !activeId || !navigator.onLine || offlineMode || mealPlanDirty
            || !Object.values(mealPlanData.slots || {}).some(slot => slot?.ingredients);
        get("saveMealPlan").disabled = !navigator.onLine || offlineMode || !mealPlanDirty;
    }
    function renderMealPlan() {
        const monday = mealPlanDate(0), sunday = mealPlanDate(6);
        const dateFormat = {month: "short", day: "numeric"};
        get("mealPlanWeek").textContent = `${monday.toLocaleDateString(undefined, dateFormat)} – ${sunday.toLocaleDateString(undefined, {...dateFormat, year: "numeric"})}`;
        const container = get("mealPlanDays");
        container.replaceChildren();
        for (let dayIndex = 0; dayIndex < mealDays.length; dayIndex++) {
            const [dayKey, dayName] = mealDays[dayIndex];
            const section = $("section", "meal-plan-day");
            const heading = $("h3", "", `${dayName}, ${mealPlanDate(dayIndex).toLocaleDateString(undefined, dateFormat)}`);
            section.append(heading);
            for (const [mealKey, mealName] of mealTypes) {
                const label = $("label", "meal-plan-slot");
                label.append(document.createTextNode(mealName));
                const select = $("select");
                select.dataset.planSlot = `${dayKey}_${mealKey}`;
                const empty = $("option", "", "Choose a recipe");
                empty.value = "";
                select.append(empty);
                for (const recipe of recipes) {
                    const expiring = recipeExpiryMatches(window.recipeQuantities.lines(recipe).join("\n"));
                    const label = expiring.length ? `${recipe.title} — use soon: ${expiring.map(entry => entry.name).join(", ")}` : recipe.title;
                    const option = $("option", "", label);
                    option.value = recipe.id;
                    select.append(option);
                }
                const savedSlot = mealPlanData.slots?.[select.dataset.planSlot];
                if (savedSlot?.recipe_id && !recipes.some(recipe => recipe.id === savedSlot.recipe_id)) {
                    const expiring = recipeExpiryMatches(savedSlot.ingredients);
                    const label = expiring.length ? `${savedSlot.title} (saved plan) — use soon: ${expiring.map(entry => entry.name).join(", ")}` : `${savedSlot.title} (saved plan)`;
                    const option = $("option", "", label);
                    option.value = savedSlot.recipe_id;
                    select.append(option);
                }
                select.value = savedSlot?.recipe_id || "";
                const servingsLabel = $("label", "meal-plan-portions", "Servings");
                const servingsInput = $("input");
                servingsInput.type = "number"; servingsInput.min = "0.01"; servingsInput.max = "1000"; servingsInput.step = "any";
                servingsInput.dataset.planServings = select.dataset.planSlot;
                const updateServings = () => {
                    const recipe = recipes.find(row => row.id === select.value);
                    servingsLabel.hidden = !recipe?.ingredient_rows?.length;
                    servingsInput.value = savedSlot?.recipe_id === select.value ? (savedSlot.servings || recipe?.servings || "") : (recipe?.servings || "");
                };
                updateServings();
                servingsInput.addEventListener("input", () => { mealPlanDirty = true; updateMealPlanActions(); });
                servingsLabel.append(servingsInput);
                const expiryHint = $("small", "meal-plan-expiry-hint");
                expiryHint.id = `expiry-hint-${select.dataset.planSlot}`;
                const updateExpiryHint = () => {
                    const recipe = recipes.find(row => row.id === select.value);
                    const ingredients = recipe ? window.recipeQuantities.lines(recipe).join("\n") : (savedSlot?.recipe_id === select.value ? savedSlot.ingredients : "");
                    const matches = recipeExpiryMatches(ingredients);
                    expiryHint.textContent = matches.length
                        ? "Use soon: " + matches.map(entry => `${entry.name} — ${expiryStatus(entry)}`).join("; ")
                        : "";
                    expiryHint.hidden = !matches.length;
                    if (matches.length) select.setAttribute("aria-describedby", expiryHint.id);
                    else select.removeAttribute("aria-describedby");
                };
                updateExpiryHint();
                select.addEventListener("change", () => {
                    mealPlanDirty = true;
                    showMessage("mealPlanStatus", "");
                    updateServings();
                    updateExpiryHint();
                    updateMealPlanActions();
                });
                label.append(select);
                label.append(expiryHint);
                section.append(label);
                section.append(servingsLabel);
            }
            container.append(section);
        }
        if (!recipes.length) showMessage("mealPlanStatus", "No food recipes found. Add recipes on the Food Recipes page first.");
        updateMealPlanActions();
    }
    async function loadMealPlan() {
        const result = await scopeQuery(sb.from("pantry_meal_plans").select("*")
            .eq("user_id", dataOwner()).eq("week_start", mealPlanWeek));
        const rows = assertResult(result) || [];
        mealPlanData = rows[0] || {slots: {}};
        mealPlanDirty = false;
        renderMealPlan();
    }
    async function openMealPlan() {
        if (!user) throw new Error("Sign in to use meal planning.");
        if (!navigator.onLine || offlineMode) throw new Error("Meal planning needs an internet connection.");
        mealPlanWeek = mondayOf(new Date());
        get("mealPlanDialog").showModal();
        showMessage("mealPlanStatus", "");
        recipes = assertResult(await sb.from("seshat_hub_recipes").select("*")
            .eq("user_id", user.id).eq("recipe_type", "food").order("title")) || [];
        await loadMealPlan();
    }
    async function changeMealWeek(amount) {
        if (mealPlanDirty && !confirm("Discard unsaved meal plan changes?")) return;
        const next = new Date(`${mealPlanWeek}T12:00:00`);
        next.setDate(next.getDate() + amount * 7);
        mealPlanWeek = dateKey(next);
        showMessage("mealPlanStatus", "");
        await loadMealPlan();
    }
    async function saveMealPlan() {
        const slots = {};
        for (const select of get("mealPlanDays").querySelectorAll("[data-plan-slot]")) {
            const recipe = recipes.find(row => row.id === select.value);
            const savedSlot = mealPlanData.slots?.[select.dataset.planSlot];
            const servings = recipe?.ingredient_rows?.length
                ? get("mealPlanDays").querySelector(`[data-plan-servings="${select.dataset.planSlot}"]`).valueAsNumber : null;
            if (recipe) slots[select.dataset.planSlot] = {
                recipe_id: recipe.id, title: recipe.title,
                ingredients: window.recipeQuantities.lines(recipe, servings ?? recipe.servings).join("\n"), servings
            };
            else if (savedSlot?.recipe_id === select.value) slots[select.dataset.planSlot] = savedSlot;
        }
        if (Object.keys(slots).length) {
            assertResult(await sb.from("pantry_meal_plans").upsert({
                user_id: dataOwner(), household_id: shared ? household.id : null,
                week_start: mealPlanWeek, slots, updated_at: new Date().toISOString()
            }, {onConflict: "user_id,household_id,week_start"}));
            mealPlanData = {slots};
        } else {
            const query = scopeQuery(sb.from("pantry_meal_plans").delete().eq("user_id", dataOwner()).eq("week_start", mealPlanWeek));
            assertResult(await query);
            mealPlanData = {slots: {}};
        }
        mealPlanDirty = false;
        renderMealPlan();
        await loadKitchenMeals();
        showMessage("mealPlanStatus", "Meal plan saved.");
    }
    function ingredientLines(text) {
        return String(text || "").split(/\r?\n/).map(line => line.replace(/^\s*(?:[-*•]|\[.?\])\s*/, "").trim()).filter(Boolean);
    }
    function recipeExpiryMatches(text) {
        const lines = ingredientLines(text).map(line => line.toLowerCase());
        const matches = new Map();
        for (const entry of stock) {
            const name = String(entry.name || "").trim();
            const status = expiryStatus(entry);
            if (!name || !status || !lines.some(line => line.includes(name.toLowerCase()))) continue;
            const key = name.toLowerCase();
            const previous = matches.get(key);
            if (!previous || entry.best_before < previous.best_before) matches.set(key, entry);
        }
        return [...matches.values()];
    }
    const haveAtHome = line => {
        const lower = line.toLowerCase();
        return stock.some(entry => Number(entry.quantity) > 0 && lower.includes(entry.name.trim().toLowerCase()));
    };
    function renderIngredientLines(lines) {
        const box = get("recipeIngredients");
        box.replaceChildren();
        for (const line of lines) {
            const label = $("label", "recipe-line");
            const box1 = $("input"); box1.type = "checkbox"; box1.value = line; box1.checked = !haveAtHome(line);
            label.append(box1, document.createTextNode(" " + line));
            if (!box1.checked) label.append($("small", "have-badge", "have at home"));
            box.append(label);
        }
        if (!box.childElementCount) box.append($("p", "muted", "This recipe has no ingredients listed."));
    }
    function renderRecipe() {
        const recipe = recipes.find(row => row.id === get("recipeSelect").value);
        get("addRecipeItems").disabled = false;
        if (!recipe) { renderIngredientLines([]); return; }
        try {
            renderIngredientLines(window.recipeQuantities.lines(recipe, recipe.ingredient_rows?.length ? get("recipeServings").valueAsNumber : recipe.servings));
            showMessage("recipeStatus", "");
        } catch (error) {
            get("recipeIngredients").replaceChildren();
            get("addRecipeItems").disabled = true;
            showMessage("recipeStatus", error.message, true);
        }
    }
    function resetRecipeServings() {
        const recipe = recipes.find(row => row.id === get("recipeSelect").value);
        get("recipeServingsLabel").hidden = !recipe?.ingredient_rows?.length;
        get("recipeServings").value = recipe?.servings || "";
    }
    get("closeRecipe").addEventListener("click", () => get("recipeDialog").close());
    get("recipeSelect").addEventListener("change", () => { resetRecipeServings(); renderRecipe(); });
    get("recipeServings").addEventListener("input", renderRecipe);
    function openRecipes(type) {
        return run(async () => {
            recipes = assertResult(await sb.from("seshat_hub_recipes").select("*").eq("user_id", user.id).eq("recipe_type", type).order("title")) || [];
            get("recipeSelect").replaceChildren(...recipes.map(recipe => { const option = $("option", "", recipe.title); option.value = recipe.id; return option; }));
            recipeDialogMode = "recipe";
            get("recipeSelectLabel").hidden = false;
            get("recipeHeading").textContent = `Add from ${type} recipe`;
            get("addRecipeItems").textContent = "Add selected to list";
            resetRecipeServings();
            renderRecipe();
            showMessage("recipeStatus", recipes.length ? "" : `No ${type} recipes found. Add one on the recipes page first.`);
            get("recipeDialog").showModal();
        });
    }
    get("openRecipe").addEventListener("click", () => openRecipes("food"));
    get("openHouseholdRecipe").addEventListener("click", () => openRecipes("household"));
    get("addRecipeItems").addEventListener("click", () => {
        const mode = recipeDialogMode;
        run(async () => {
            const lines = [...new Set([...get("recipeIngredients").querySelectorAll("input:checked")].map(input => input.value.slice(0, 200)))];
            if (!lines.length) throw new Error("Select at least one ingredient.");
            const existing = new Set(items.filter(item => mode === "plan" || !item.checked).map(item => item.name.trim().toLowerCase()));
            const fresh = lines.filter(line => !existing.has(line.toLowerCase()));
            if (fresh.length) assertResult(await sb.from("pantry_items").insert(fresh.map(name => ({user_id: dataOwner(), list_id: activeId, name, ...itemDefaults(name)}))));
            await loadItems();
            get("recipeDialog").close();
            if (mode === "plan") showMessage("mealPlanStatus", `Added ${fresh.length} ingredient${fresh.length === 1 ? "" : "s"} to ${activeList().name}.`);
            else showMessage("status", `Added ${fresh.length} ingredient${fresh.length === 1 ? "" : "s"} to ${activeList().name}.`);
        }, mode === "plan" ? "mealPlanStatus" : "recipeStatus");
    });
    get("mealPlanButton").addEventListener("click", () => run(openMealPlan, "mealPlanStatus"));
    get("closeMealPlan").addEventListener("click", () => {
        if (!mealPlanDirty || confirm("Discard unsaved meal plan changes?")) get("mealPlanDialog").close();
    });
    get("mealPlanDialog").addEventListener("cancel", event => {
        if (mealPlanDirty && !confirm("Discard unsaved meal plan changes?")) event.preventDefault();
    });
    get("previousMealWeek").addEventListener("click", () => run(() => changeMealWeek(-1), "mealPlanStatus"));
    get("nextMealWeek").addEventListener("click", () => run(() => changeMealWeek(1), "mealPlanStatus"));
    get("saveMealPlan").addEventListener("click", () => run(saveMealPlan, "mealPlanStatus"));
    get("addPlannedIngredients").addEventListener("click", () => {
        const lines = [...new Set(Object.values(mealPlanData.slots || {}).flatMap(slot => ingredientLines(slot?.ingredients)))];
        if (!activeId) {
            showMessage("mealPlanStatus", "Create or select a shopping list before adding planned ingredients.", true);
            return;
        }
        recipeDialogMode = "plan";
        get("recipeServingsLabel").hidden = true;
        get("addRecipeItems").disabled = false;
        showMessage("recipeStatus", "");
        get("recipeSelectLabel").hidden = true;
        get("recipeHeading").textContent = "Review planned ingredients";
        get("addRecipeItems").textContent = "Add selected to list";
        renderIngredientLines(lines);
        get("recipeDialog").showModal();
    });
    let priceRows = [];
    const svgEl = (tag, attrs, text) => {
        const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
        for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
        if (text !== undefined) el.textContent = text;
        return el;
    };
    function renderPrices() {
        const key = get("priceItem").value;
        const points = priceRows.filter(row => row.key === key);
        const stats = get("priceStats"), chart = get("priceChart");
        stats.replaceChildren(); chart.replaceChildren();
        if (!points.length) return;
        const values = points.map(point => point.price);
        const last = values[values.length - 1], avg = values.reduce((a, b) => a + b, 0) / values.length;
        for (const [label, value] of [["Last paid", money(last)], ["Average", money(avg)], ["Lowest", money(Math.min(...values))], ["Highest", money(Math.max(...values))]]) {
            const box = $("div", "", label); box.append($("strong", "", value)); stats.append(box);
        }
        const width = 600, height = 220, pad = 36;
        const min = Math.min(...values), max = Math.max(...values), span = max - min || 1;
        const t0 = points[0].time, tSpan = points[points.length - 1].time - t0 || 1;
        const x = point => points.length === 1 ? width / 2 : pad + (point.time - t0) / tSpan * (width - pad * 2);
        const y = point => height - pad - (point.price - min) / span * (height - pad * 2);
        const svg = svgEl("svg", {viewBox: `0 0 ${width} ${height}`});
        svg.append(svgEl("text", {x: 4, y: pad, "font-size": 11, fill: "#687c70"}, money(max)));
        svg.append(svgEl("text", {x: 4, y: height - pad, "font-size": 11, fill: "#687c70"}, money(min)));
        svg.append(svgEl("text", {x: pad, y: height - 8, "font-size": 11, fill: "#687c70"}, points[0].date));
        svg.append(svgEl("text", {x: width - pad, y: height - 8, "font-size": 11, fill: "#687c70", "text-anchor": "end"}, points[points.length - 1].date));
        svg.append(svgEl("polyline", {points: points.map(point => `${x(point)},${y(point)}`).join(" "), fill: "none", stroke: "#176645", "stroke-width": 2.5}));
        for (const point of points) {
            const dot = svgEl("circle", {cx: x(point), cy: y(point), r: 4, fill: "#176645"});
            dot.append(svgEl("title", {}, `${point.date}: ${money(point.price)}`));
            svg.append(dot);
        }
        chart.append(svg);
        if (points.length > 1) {
            const change = (last - values[0]) / values[0] * 100;
            get("pricesStatus").textContent = `${change >= 0 ? "Up" : "Down"} ${Math.abs(change).toFixed(0)}% since ${points[0].date}.`;
        } else get("pricesStatus").textContent = "Only one purchase recorded so far.";
    }
    get("closePrices").addEventListener("click", () => get("pricesDialog").close());
    get("priceItem").addEventListener("change", renderPrices);
    get("pricesButton").addEventListener("click", () => run(async () => {
        showMessage("pricesStatus", "Loading…");
        const query = sb.from("pantry_trip_items")
            .select(householdsReady ? "name,quantity,line_total,pantry_trips!inner(completed_at,household_id)" : "name,quantity,line_total,pantry_trips(completed_at)")
            .eq("user_id", dataOwner()).not("line_total", "is", null).limit(5000);
        const rows = assertResult(await scopeQuery(query, "pantry_trips.")) || [];
        priceRows = rows.filter(row => Number(row.quantity) > 0 && row.pantry_trips?.completed_at).map(row => {
            const when = new Date(row.pantry_trips.completed_at);
            return {key: row.name.trim().toLowerCase(), name: row.name.trim(), time: when.getTime(), date: when.toLocaleDateString(),
                price: Number(row.line_total) / Number(row.quantity)};
        }).sort((a, b) => a.time - b.time);
        const names = new Map(priceRows.map(row => [row.key, row.name]));
        get("priceItem").replaceChildren(...[...names].sort((a, b) => a[1].localeCompare(b[1])).map(([key, name]) => {
            const option = $("option", "", name); option.value = key; return option;
        }));
        showMessage("pricesStatus", names.size ? "" : "No priced purchases yet. Enter line totals when you finish a trip.");
        get("pricesDialog").showModal();
        renderPrices();
    }, "status"));
    get("historyButton").addEventListener("click", () => run(async () => {
        const dialog = get("historyDialog"), list = get("historyList");
        list.replaceChildren(); showMessage("historyStatus", "Loading…"); dialog.showModal();
        const trips = assertResult(await scopeQuery(sb.from("pantry_trips").select("*").eq("user_id", dataOwner()).order("completed_at", {ascending:false}))) || [];
        const itemQuery = sb.from("pantry_trip_items").select(householdsReady ? "*,pantry_trips!inner(household_id)" : "*").eq("user_id", dataOwner());
        const tripItems = assertResult(await scopeQuery(itemQuery, "pantry_trips.")) || [];
        showMessage("historyStatus", trips.length ? "" : "No trips saved yet.");
        for (const trip of trips) {
            const details = $("details", "history-trip"), summary = $("summary", "", `${trip.list_name} · ${new Date(trip.completed_at).toLocaleDateString()}${trip.total === null ? "" : ` · $${Number(trip.total).toFixed(2)}`}`);
            details.append(summary);
            const ul = $("ul");
            tripItems.filter(item => item.trip_id === trip.id).forEach(item => ul.append($("li", "", `${item.name} · ${item.quantity}${item.unit ? " " + item.unit : ""}${item.line_total === null ? "" : ` · $${Number(item.line_total).toFixed(2)}`}`)));
            details.append(ul);
            if (trip.tax_paid !== null && trip.tax_paid !== undefined) details.append($("p", "muted", `Tax paid: ${money(trip.tax_paid)}`));
            if (trip.deposit_paid !== null && trip.deposit_paid !== undefined) details.append($("p", "muted", `Deposits paid: ${money(trip.deposit_paid)}`));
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
        let result;
        try {
            result = await sb.auth.getUser();
            if (result.error && result.error.name !== "AuthSessionMissingError") throw new Error(result.error.message);
        } catch (error) {
            const session = await sb.auth.getSession();
            user = session.data?.session?.user;
            if (!user) throw error;
            setOfflineMode(true);
        }
        user ||= result.data?.user;
        if (!user) { get("signedOut").hidden = false; get("openDrawer").disabled = true; get("historyButton").disabled = true; get("pricesButton").disabled = true; get("spendingButton").disabled = true; get("regionButton").disabled = true; get("stockButton").disabled = true; get("householdButton").disabled = true; get("mealPlanButton").disabled = true; renderPage(); return; }
        await loadHousehold();
        const request = new URL(location.href);
        const linkedScope = request.searchParams.get("workspace") === "personal" ? "personal"
            : request.searchParams.get("workspace") === "household" ? request.searchParams.get("household") : null;
        const savedScope = sessionStorage.getItem(pendingKey()) ? sessionStorage.getItem(pendingScopeKey())
            : linkedScope || localStorage.getItem("pantry_workspace_" + user.id);
        if (linkedScope) {
            request.searchParams.delete("workspace");
            request.searchParams.delete("household");
            history.replaceState(null, "", request.pathname + request.search + request.hash);
        }
        if (savedScope && savedScope !== "personal") {
            if (household?.id === savedScope) shared = true;
            else if (sessionStorage.getItem(pendingKey())) throw new Error("The household for your pending checkout is no longer available. Contact its owner before retrying.");
        }
        if (linkedScope && !sessionStorage.getItem(pendingKey())) {
            localStorage.setItem("pantry_workspace_" + user.id, shared ? household.id : "personal");
        }
        region = localStorage.getItem("pantry_region_" + user.id) || "";
        get("regionSelect").value = window.pantryPricing.regions[region] ? region : "";
        if (!get("regionSelect").value) region = "";
        try { await loadDepositRates(); }
        catch (error) {
            if (!offlineMode && navigator.onLine) throw error;
            depositRates = [];
            setOfflineMode(true);
        }
        await loadLists();
        try { await loadPriceMemory(); }
        catch (error) {
            if (!offlineMode && navigator.onLine) throw error;
            priceMemory = [];
            setOfflineMode(true);
        }
        try { await loadStock(); }
        catch (error) {
            if (!offlineMode && navigator.onLine) throw error;
            stock = []; restockTargets = [];
            renderStock();
            setOfflineMode(true);
        }
        try { await loadFrequent(); }
        catch (error) {
            if (!offlineMode && navigator.onLine) throw error;
            frequent = [];
            renderSuggestions();
            setOfflineMode(true);
        }
        renderPage();
        renderOfflineStatus();
        if (navigator.onLine && (offlineMode || offlineQueue().length)) await syncOfflineQueue();
        let lastStockDate = new Date().toDateString();
        setInterval(() => {
            const today = new Date().toDateString();
            if (today !== lastStockDate && !busy && !document.querySelector("dialog[open]")
                && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || "")) {
                lastStockDate = today;
                renderStock();
                run(loadKitchenMeals, "kitchenStatus");
            }
        }, 60000);
        get("regionButton").textContent = region ? "📍 " + window.pantryPricing.regions[region].name : "📍 Set region";
        const saved = sessionStorage.getItem(pendingKey());
        if (saved) {
            pendingSave = JSON.parse(saved);
            checkoutListId = pendingSave.p_list_id;
            lockReview(true);
            get("checkoutDialog").showModal();
            showMessage("checkoutStatus", "A previous save may not have completed. Retry to safely finish it.", true);
        }
        setInterval(() => {
            if (!shared || busy || pendingSave || document.hidden || document.querySelector("dialog[open]")
                || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || "")) return;
            run(async () => {
                await loadHousehold();
                if (!household) {
                    await switchWorkspace(false);
                    showMessage("status", "You no longer have access to the household. Showing your personal pantry.", true);
                } else await refreshWorkspace();
            });
        }, 30000);
    });
})();
