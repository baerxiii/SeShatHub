(function () {
    'use strict';
    const H = window.SeshatHabits, S = window.SeshatSoda;
    const el = id => document.getElementById(id);
    const status = el('sodaStatus');
    if (!window.seshatHabitsClient) {
        status.textContent = 'Could not load the connection to Supabase.';
        return;
    }
    const client = window.seshatHabitsClient;
    let user, rows = [], limit = null, version = 0, busy = false, loaded = false, goalInitialized = false;
    const escape = value => String(value).replace(/[&<>"']/g, char => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[char]));
    const day = () => el('selectedDate').value;
    const number = value => H.format(value);
    const optional = input => input.value === '' ? null : Number(input.value);
    const metric = (label, value, detail) => '<div class="metric"><small>' + label + '</small><strong>' + escape(value) + '</strong><small>' + escape(detail) + '</small></div>';
    const timeValue = date => String(date.getHours()).padStart(2, '0') + ':' + String(date.getMinutes()).padStart(2, '0');

    function render() {
        const summary = S.summarize(rows, day());
        const unknown = count => count ? count + ' unknown' : 'All entries known';
        el('sodaSummary').innerHTML =
            metric('Selected day', number(summary.amount) + ' oz', number(summary.amount / 12) + ' servings') +
            metric('Sugar', number(summary.sugar) + ' g', unknown(summary.sugarUnknown)) +
            metric('Caffeine', number(summary.caffeine) + ' mg', unknown(summary.caffeineUnknown)) +
            metric('7-day average', number(summary.weeklyAverage) + ' oz/day', 'Includes days with no logs');
        if (limit == null) {
            el('sodaLimitProgress').innerHTML = '<p class="muted">Set a daily limit to see your progress.</p>';
        } else {
            const percent = limit === 0 ? (summary.amount > 0 ? 100 : 0) : Math.min(100, summary.amount / limit * 100);
            const label = number(summary.amount) + ' / ' + number(limit) + ' oz · ' + (summary.amount <= limit ? 'Within limit' : 'Over limit');
            el('sodaLimitProgress').innerHTML = '<p>' + escape(label) + '</p><div class="progress" role="progressbar" aria-label="Daily soda limit" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + Math.round(percent) + '"><span style="width:' + percent + '%"></span></div>';
        }
        const max = Math.max(1, ...summary.days.values());
        const bars = Array.from({length: 30}, (_, index) => {
            const key = H.shiftDay(day(), index - 29), value = summary.days.get(key) || 0;
            return '<span title="' + key + ': ' + number(value) + ' oz" style="height:' + Math.max(2, value / max * 100) + '%"></span>';
        }).join('');
        el('sodaInsights').innerHTML = '<h3>Last 30 days</h3><div class="bar-chart" aria-hidden="true">' + bars + '</div>' +
            '<p class="muted">Daily amounts, oldest to selected day. ' +
            (summary.favorite ? 'Most consumed: ' + escape(summary.favorite[0]) + ' (' + number(summary.favorite[1]) + ' oz). ' : 'No drinks logged in this period. ') +
            (summary.busiest ? 'Highest day: ' + escape(summary.busiest[0]) + ' (' + number(summary.busiest[1]) + ' oz). ' : '') +
            'Consecutive days logged: ' + summary.streak + (summary.streak === 30 ? ' (30-day maximum)' : '') + '.</p>';
        el('sodaHistory').innerHTML = summary.daily.length ? summary.daily.map(row =>
            '<form class="history-row" data-id="' + escape(row.id) + '">' +
            '<label>Drink <input name="drink" maxlength="80" required value="' + escape(row.drink_type) + '"></label>' +
            '<label>Amount (oz) <input name="amount" type="number" min="0.001" step="0.001" required value="' + escape(row.amount_oz) + '"></label>' +
            '<label>Sugar (g) <input name="sugar" type="number" min="0" step="0.001" placeholder="Unknown" value="' + escape(row.sugar_g == null ? '' : row.sugar_g) + '"></label>' +
            '<label>Caffeine (mg) <input name="caffeine" type="number" min="0" step="0.001" placeholder="Unknown" value="' + escape(row.caffeine_mg == null ? '' : row.caffeine_mg) + '"></label>' +
            '<label>Time <input name="time" type="time" required value="' + timeValue(new Date(row.logged_at)) + '"></label>' +
            '<button type="submit">Save</button><button type="button" class="secondary" data-delete>Remove</button></form>'
        ).join('') : '<p class="muted">No drinks logged for this day.</p>';
    }

    async function refresh() {
        const request = ++version, selected = day();
        if (!user || !selected) { loaded = false; return; }
        loaded = false;
        status.textContent = 'Loading drinks…';
        try {
            const [entries, settings] = await Promise.all([
                S.loadLogs(client, user.id, H.shiftDay(selected, -29), selected),
                client.from('soda_settings').select('daily_limit_oz').eq('user_id', user.id).maybeSingle()
            ]);
            if (settings.error) throw settings.error;
            if (request !== version) return;
            rows = entries;
            limit = settings.data ? settings.data.daily_limit_oz : null;
            if (!goalInitialized) { el('sodaGoal').value = limit == null ? '' : limit; goalInitialized = true; }
            loaded = true;
            render();
            status.textContent = '';
        } catch (error) {
            if (request !== version) return;
            loaded = false;
            ['sodaSummary', 'sodaLimitProgress', 'sodaInsights', 'sodaHistory'].forEach(id => el(id).replaceChildren());
            status.textContent = 'Could not load drinks: ' + (error.message || String(error)) + '. Apply the soda tracking migration and reload.';
        }
    }

    async function mutate(action) {
        if (busy || !user || !loaded) { if (!loaded) status.textContent = 'Drinks are not loaded. Refresh and check the migration.'; return; }
        busy = true;
        status.textContent = 'Saving…';
        try {
            const result = await action();
            if (result.error) throw result.error;
            await refresh();
        } catch (error) {
            status.textContent = 'Could not save drink changes: ' + (error.message || String(error));
        } finally { busy = false; }
    }

    function timestamp(value) {
        const date = H.dayStart(day()), [hours, minutes] = value.split(':').map(Number);
        date.setHours(hours, minutes, 0, 0);
        if (H.dateKey(date) !== day() || date.getHours() !== hours || date.getMinutes() !== minutes) {
            throw new Error('That local time does not exist on the selected day.');
        }
        return date.toISOString();
    }

    async function changed(query) {
        const result = await query.select();
        if (!result.error && (!result.data || !result.data.length)) throw new Error('The entry no longer exists or is not accessible.');
        return result;
    }

    el('sodaTime').value = timeValue(new Date());
    el('sodaType').addEventListener('change', () => {
        const custom = el('sodaType').value === 'custom';
        el('sodaCustomLabel').hidden = !custom;
        el('sodaCustom').required = custom;
    });
    document.querySelectorAll('[data-soda-amount]').forEach(button => button.addEventListener('click', () => { el('sodaAmount').value = button.dataset.sodaAmount; }));
    el('selectedDate').addEventListener('change', refresh);
    el('today').addEventListener('click', refresh);
    el('sodaForm').addEventListener('submit', event => {
        event.preventDefault();
        const drink = (el('sodaType').value === 'custom' ? el('sodaCustom').value : el('sodaType').value).trim();
        if (!drink) { status.textContent = 'Enter a drink type.'; return; }
        mutate(async () => {
            const result = await client.from('soda_logs').insert({
                user_id: user.id, drink_type: drink, amount_oz: Number(el('sodaAmount').value),
                sugar_g: optional(el('sodaSugar')), caffeine_mg: optional(el('sodaCaffeine')), logged_at: timestamp(el('sodaTime').value)
            });
            if (!result.error) {
                el('sodaSugar').value = '';
                el('sodaCaffeine').value = '';
                el('sodaTime').value = timeValue(new Date());
            }
            return result;
        });
    });
    el('sodaGoalForm').addEventListener('submit', event => {
        event.preventDefault();
        mutate(() => client.from('soda_settings').upsert({user_id: user.id, daily_limit_oz: optional(el('sodaGoal'))}, {onConflict: 'user_id'}));
    });
    el('sodaHistory').addEventListener('submit', event => {
        event.preventDefault();
        const form = event.target, fields = form.elements, drink = fields.drink.value.trim();
        if (!drink) { status.textContent = 'Enter a drink type.'; return; }
        mutate(() => changed(client.from('soda_logs').update({
            drink_type: drink, amount_oz: Number(fields.amount.value), sugar_g: optional(fields.sugar),
            caffeine_mg: optional(fields.caffeine), logged_at: timestamp(fields.time.value)
        }).eq('id', form.dataset.id).eq('user_id', user.id)));
    });
    el('sodaHistory').addEventListener('click', event => {
        if (!event.target.hasAttribute('data-delete')) return;
        const form = event.target.closest('form');
        if (window.confirm('Remove this drink?')) mutate(() => changed(client.from('soda_logs').delete().eq('id', form.dataset.id).eq('user_id', user.id)));
    });

    async function init() {
        try {
            const result = await client.auth.getUser();
            if (result.error) throw result.error;
            user = result.data.user;
            if (!user) { status.textContent = 'Sign in on the dashboard to track drinks.'; return; }
            await refresh();
            document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refresh(); });
        } catch (error) { status.textContent = 'Could not sign in: ' + (error.message || String(error)); }
    }
    init();
})();
