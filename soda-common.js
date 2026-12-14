(function (root) {
    'use strict';
    const H = root.SeshatHabits || (typeof require === 'function' && require('./habits-common.js'));

    function summarize(rows, day) {
        const daily = rows.filter(row => H.dateKey(new Date(row.logged_at)) === day);
        const weekStart = H.shiftDay(day, -6);
        const weekly = rows.filter(row => H.dateKey(new Date(row.logged_at)) >= weekStart);
        const sum = (items, field) => items.reduce((total, row) => total + Number(row[field] || 0), 0);
        const types = new Map(), days = new Map();
        rows.forEach(row => {
            types.set(row.drink_type, (types.get(row.drink_type) || 0) + Number(row.amount_oz));
            const date = H.dateKey(new Date(row.logged_at));
            days.set(date, (days.get(date) || 0) + Number(row.amount_oz));
        });
        const largest = map => [...map.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
        let streak = 0;
        while (streak < 30 && days.has(H.shiftDay(day, -streak))) streak++;
        return {
            daily, amount: sum(daily, 'amount_oz'), sugar: sum(daily, 'sugar_g'),
            caffeine: sum(daily, 'caffeine_mg'),
            sugarUnknown: daily.filter(row => row.sugar_g == null).length,
            caffeineUnknown: daily.filter(row => row.caffeine_mg == null).length,
            weeklyAverage: sum(weekly, 'amount_oz') / 7,
            favorite: largest(types), busiest: largest(days), days, streak
        };
    }

    async function loadLogs(client, userId, firstDay, lastDay) {
        let rows = [];
        for (let offset = 0; ; offset += 1000) {
            const result = await client.from('soda_logs').select('id, drink_type, amount_oz, sugar_g, caffeine_mg, logged_at')
                .eq('user_id', userId).gte('logged_at', H.dayStart(firstDay).toISOString())
                .lt('logged_at', H.dayStart(H.shiftDay(lastDay, 1)).toISOString())
                .order('logged_at', {ascending: false}).order('id', {ascending: false}).range(offset, offset + 999);
            if (result.error) throw result.error;
            rows = rows.concat(result.data || []);
            if (!result.data || result.data.length < 1000) return rows;
        }
    }

    const api = {summarize, loadLogs};
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    root.SeshatSoda = api;
})(typeof window !== 'undefined' ? window : globalThis);
