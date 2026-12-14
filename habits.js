(function () {
    'use strict';
    const H = window.SeshatHabits;
    const el = id => document.getElementById(id);
    const status = el('status');
    if (!window.supabase || !window.supabase.createClient) {
        status.textContent = 'Could not load the connection to Supabase. Check your connection and reload.';
        return;
    }
    const client = window.supabase.createClient('https://uzbbwvihkfzdbnowhglc.supabase.co', 'sb_publishable_a6YEwdDOpkZ6BI8pHXVPnQ_WlFMlHmf');
    window.seshatHabitsClient = client;
    let user;
    let definitions = [];
    let logs = [];
    let editing = null;
    let loadVersion = 0;
    let busy = false;

    function escapeHTML(value) {
        return String(value).replace(/[&<>"']/g, char => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[char]));
    }

    function message(text) { status.textContent = text; }
    function selectedDay() { return el('selectedDate').value; }
    function dayLogs(day) { return logs.filter(log => H.dateKey(new Date(log.logged_at)) === day); }
    function description(definition, amount) {
        return H.format(amount) + (definition.unit ? ' ' + definition.unit : '');
    }
    function byCategory(category) {
        return definitions.find(item => item.category === category) || {category, name: category, unit: ''};
    }

    function render() {
        const day = selectedDay();
        const todayLogs = dayLogs(day);
        el('habitCards').innerHTML = definitions.filter(definition => !definition.archived).map(definition => {
            const amount = H.total(todayLogs, definition.category);
            const goal = H.goalStatus(definition, amount);
            const buttons = Array.from(new Set(definition.category === 'water' ? [Number(definition.step), 0.5]
                : definition.category === 'coffee' ? [Number(definition.step), 14, 20] : [Number(definition.step)]));
            return '<article class="card"><h3>' + escapeHTML(definition.name) + '</h3>' +
                '<div class="count">' + escapeHTML(description(definition, amount)) + '</div>' +
                '<p class="muted">' + (goal ? escapeHTML(goal.label + ': ' + description(definition, goal.goal) +
                    (goal.met ? (definition.goal_direction === 'at_most' ? ' · Within limit' : ' · Met') : ' · Not met')) : 'No daily goal set') + '</p>' +
                '<div class="actions">' + buttons.map(value => '<button type="button" data-action="add" data-category="' +
                    escapeHTML(definition.category) + '" data-amount="' + value + '">+' + escapeHTML(description(definition, value)) + '</button>').join('') +
                '<button type="button" class="secondary" data-action="configure" data-category="' + escapeHTML(definition.category) + '">Edit habit</button>' +
                (definition.category.startsWith('custom_') ? '<button type="button" class="secondary" data-action="archive" data-category="' + escapeHTML(definition.category) + '">Archive</button>' : '') + '</div>' +
                '<form class="row custom-amount" data-category="' + escapeHTML(definition.category) + '" style="margin-top:12px">' +
                '<label>Custom amount <input type="number" min="0.001" step="0.001" required value="' + escapeHTML(definition.step) + '"></label>' +
                '<button type="submit">Log</button></form><p class="muted">Last 7 days, ending on selected day</p><div class="trend">' +
                Array.from({length: 7}, (_, index) => {
                    const key = H.shiftDay(day, index - 6);
                    return '<div title="' + key + '"><span>' + escapeHTML(H.dayStart(key).toLocaleDateString(undefined, {weekday: 'short'})) +
                        '</span><strong>' + escapeHTML(H.format(H.total(dayLogs(key), definition.category))) + '</strong></div>';
                }).join('') + '</div></article>';
        }).join('');
        const archived = definitions.filter(definition => definition.archived);
        el('archivedHabits').innerHTML = archived.length ? '<details class="panel"><summary>Archived habits (' + archived.length + ')</summary>' +
            archived.map(definition => '<div class="history-row"><span>' + escapeHTML(definition.name) +
                '</span><button type="button" class="secondary" data-category="' + escapeHTML(definition.category) + '">Restore</button></div>').join('') + '</details>' : '';

        el('history').innerHTML = todayLogs.length ? todayLogs.map(log => {
            const definition = byCategory(log.category);
            return '<form class="history-row" data-id="' + escapeHTML(log.id) + '">' +
                '<div><strong>' + escapeHTML(definition.name) + '</strong><br><span class="muted">' +
                escapeHTML(new Date(log.logged_at).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'})) + '</span></div>' +
                '<div class="actions"><label>Amount' + (definition.unit ? ' (' + escapeHTML(definition.unit) + ')' : '') +
                '<input type="number" min="0.001" step="0.001" required value="' + escapeHTML(log.quantity) + '"></label>' +
                '<button type="submit">Save</button><button type="button" class="secondary" data-action="delete">Remove</button></div></form>';
        }).join('') : '<p class="muted">No entries for this day yet.</p>';
    }

    async function refresh() {
        const version = ++loadVersion;
        const day = selectedDay();
        if (!day) { message('Choose a day to view your habits.'); return; }
        if (!user) return;
        message('Loading habits…');
        try {
            const result = await Promise.all([
                H.loadDefinitions(client, user.id),
                H.loadLogs(client, user.id, H.shiftDay(day, -6), day)
            ]);
            if (version !== loadVersion) return;
            definitions = result[0];
            logs = result[1];
            render();
            message('');
        } catch (error) {
            if (version !== loadVersion) return;
            el('habitCards').replaceChildren();
            el('archivedHabits').replaceChildren();
            el('history').replaceChildren();
            message('Could not load habits: ' + (error.message || String(error)) + '. Check that the habits migration has been applied.');
        }
    }

    async function mutate(action) {
        if (busy || !user) return;
        busy = true;
        document.querySelectorAll('button').forEach(button => { button.disabled = true; });
        message('Saving…');
        try {
            const result = await action();
            if (result.error) throw result.error;
            await refresh();
        } catch (error) {
            message('Could not save changes: ' + (error.message || String(error)));
        } finally {
            busy = false;
            document.querySelectorAll('button').forEach(button => { button.disabled = false; });
        }
    }

    async function requireChanged(query) {
        const result = await query.select();
        if (!result.error && (!result.data || !result.data.length)) {
            throw new Error('The entry no longer exists or is not accessible. Refresh and try again.');
        }
        return result;
    }

    function log(category, amount) {
        if (!Number.isFinite(amount) || amount <= 0) {
            message('Enter an amount greater than zero.');
            return;
        }
        const day = selectedDay();
        if (!day) { message('Choose a day before logging an entry.'); return; }
        const timestamp = day === H.dateKey(new Date()) ? new Date() : H.dayStart(day);
        if (day !== H.dateKey(new Date())) timestamp.setHours(12);
        return mutate(() => client.from('habit_logs').insert({
            user_id: user.id, category, quantity: amount, logged_at: timestamp.toISOString()
        }));
    }

    function resetForm() {
        editing = null;
        el('habitForm').reset();
        el('habitStep').value = '1';
        el('form-heading').textContent = 'Add a habit';
        el('cancelEdit').hidden = true;
        el('habitName').readOnly = false;
        el('habitUnit').readOnly = false;
    }

    el('selectedDate').value = H.dateKey(new Date());
    function changeDay() {
        el('habitCards').replaceChildren();
        el('history').replaceChildren();
        refresh();
    }
    el('selectedDate').addEventListener('change', changeDay);
    el('today').addEventListener('click', () => { el('selectedDate').value = H.dateKey(new Date()); changeDay(); });
    el('cancelEdit').addEventListener('click', resetForm);
    el('habitCards').addEventListener('click', event => {
        const button = event.target.closest('button[data-action]');
        if (!button) return;
        const definition = byCategory(button.dataset.category);
        if (button.dataset.action === 'add') log(definition.category, Number(button.dataset.amount));
        if (button.dataset.action === 'archive' && window.confirm('Archive this habit? Its history will be kept.')) {
            mutate(() => requireChanged(client.from('habit_definitions').update({archived: true})
                .eq('user_id', user.id).eq('category', definition.category)));
            if (editing === definition.category) resetForm();
        }
        if (button.dataset.action === 'configure') {
            editing = definition.category;
            el('habitName').value = definition.name;
            el('habitUnit').value = definition.unit;
            el('habitStep').value = definition.step;
            el('habitGoal').value = definition.goal == null ? '' : definition.goal;
            el('habitDirection').value = definition.goal_direction;
            const builtin = H.defaults.some(item => item.category === definition.category);
            el('habitName').readOnly = builtin;
            el('habitUnit').readOnly = true;
            el('form-heading').textContent = 'Edit habit';
            el('cancelEdit').hidden = false;
            el('habitName').focus();
        }
    });
    el('archivedHabits').addEventListener('click', event => {
        const button = event.target.closest('button[data-category]');
        if (button) mutate(() => requireChanged(client.from('habit_definitions').update({archived: false})
            .eq('user_id', user.id).eq('category', button.dataset.category)));
    });
    el('habitCards').addEventListener('submit', event => {
        event.preventDefault();
        log(event.target.dataset.category, Number(event.target.querySelector('input').value));
    });
    el('habitForm').addEventListener('submit', async event => {
        event.preventDefault();
        if (!user || busy) return;
        const name = el('habitName').value.trim();
        if (!name) { message('Enter a habit name.'); return; }
        const category = editing || 'custom_' + Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
        const goal = el('habitGoal').value;
        const definition = {
            user_id: user.id, category, name, unit: el('habitUnit').value.trim(),
            step: Number(el('habitStep').value), goal: goal === '' ? null : Number(goal),
            goal_direction: el('habitDirection').value
        };
        await mutate(async () => {
            const result = await client.from('habit_definitions').upsert(definition, {onConflict: 'user_id,category'});
            if (!result.error) resetForm();
            return result;
        });
    });
    el('history').addEventListener('submit', event => {
        event.preventDefault();
        const form = event.target;
        const quantity = Number(form.querySelector('input').value);
        if (!Number.isFinite(quantity) || quantity <= 0) { message('Enter an amount greater than zero.'); return; }
        mutate(() => requireChanged(client.from('habit_logs').update({quantity}).eq('id', form.dataset.id).eq('user_id', user.id)));
    });
    el('history').addEventListener('click', event => {
        if (event.target.dataset.action !== 'delete') return;
        const form = event.target.closest('form');
        if (window.confirm('Remove this entry?')) {
            mutate(() => requireChanged(client.from('habit_logs').delete().eq('id', form.dataset.id).eq('user_id', user.id)));
        }
    });

    async function init() {
        try {
            const result = await client.auth.getUser();
            if (result.error) throw result.error;
            user = result.data.user;
            if (!user) { message('Sign in on the dashboard to use habits.'); return; }
            await refresh();
            client.channel('habit-page-' + user.id)
                .on('postgres_changes', {event: '*', schema: 'public', table: 'habit_logs', filter: 'user_id=eq.' + user.id}, refresh)
                .on('postgres_changes', {event: '*', schema: 'public', table: 'habit_definitions', filter: 'user_id=eq.' + user.id}, refresh)
                .subscribe();
        } catch (error) {
            message('Could not sign in: ' + (error.message || String(error)));
        }
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible' && user) refresh();
        });
    }
    init();
})();
