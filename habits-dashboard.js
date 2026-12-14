(function () {
    'use strict';
    const H = window.SeshatHabits;
    let version = 0;
    function set(id, text) { document.getElementById(id).textContent = text; }
    function amount(definition, value) {
        return H.format(value) + (definition.unit ? ' ' + definition.unit : '');
    }

    window.loadHabitInsights = async function (client, userId) {
        const request = ++version;
        const today = H.dateKey(new Date());
        try {
            const [definitions, logs] = await Promise.all([
                H.loadDefinitions(client, userId),
                H.loadLogs(client, userId, H.shiftDay(today, -6), today)
            ]);
            if (request !== version) return;
            const todayLogs = logs.filter(log => H.dateKey(new Date(log.logged_at)) === today);
            const goals = definitions.filter(definition => !definition.archived && definition.goal != null);
            const met = goals.filter(definition => H.goalStatus(definition, H.total(todayLogs, definition.category)).met).length;
            set('habitGoals', goals.length ? met + ' / ' + goals.length : 'No goals');
            set('habitGoalsDetail', goals.length ? 'Met or within limit today' : 'Set daily goals in Habits');

            const latest = logs[0];
            if (latest) {
                const definition = definitions.find(item => item.category === latest.category) || {name: latest.category, unit: ''};
                set('habitLatest', definition.name);
                set('habitLatestDetail', amount(definition, latest.quantity) + ' · ' + new Date(latest.logged_at).toLocaleString());
            } else {
                set('habitLatest', 'No entries');
                set('habitLatestDetail', 'Last 7 days');
            }

            const water = definitions.find(item => item.category === 'water');
            const lastWeek = H.total(logs, 'water');
            set('habitWeek', amount(water, lastWeek));
            set('habitWeekDetail', water.name + ' · last 7 days (' + amount(water, lastWeek / 7) + '/day avg)');
        } catch (error) {
            if (request !== version) return;
            console.error('Habit insights error:', error);
            ['habitGoals', 'habitLatest', 'habitWeek'].forEach(id => set(id, 'Unavailable'));
            ['habitGoalsDetail', 'habitLatestDetail', 'habitWeekDetail'].forEach(id => set(id, 'Unable to load habit insights'));
        }
    };
})();
