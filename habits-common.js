(function (root) {
    'use strict';

    const defaults = [
        {category: 'cigarette', name: 'Cigarettes', unit: '', step: 1, goal: null, goal_direction: 'at_most'},
        {category: 'joint', name: 'Joints', unit: '', step: 1, goal: null, goal_direction: 'at_most'},
        {category: 'water', name: 'Water', unit: 'L', step: 0.25, goal: null, goal_direction: 'at_least'},
        {category: 'coffee', name: 'Coffee', unit: 'oz', step: 10, goal: null, goal_direction: 'at_most'}
    ];

    function dateKey(date) {
        return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0');
    }

    function dayStart(key) {
        const parts = key.split('-').map(Number);
        return new Date(parts[0], parts[1] - 1, parts[2]);
    }

    function shiftDay(key, days) {
        const date = dayStart(key);
        date.setDate(date.getDate() + days);
        return dateKey(date);
    }

    function definitions(rows) {
        const byCategory = new Map((rows || []).map(row => [row.category, row]));
        return defaults.map(item => Object.assign({}, item, byCategory.get(item.category) || {}))
            .concat((rows || []).filter(row => !defaults.some(item => item.category === row.category)));
    }

    function total(logs, category) {
        return logs.filter(row => row.category === category)
            .reduce((sum, row) => sum + Number(row.quantity), 0);
    }

    function format(value) {
        return String(Math.round((Number(value) + Number.EPSILON) * 1000) / 1000);
    }

    function goalStatus(definition, amount) {
        if (definition.goal === null || definition.goal === undefined) return null;
        const goal = Number(definition.goal);
        const met = definition.goal_direction === 'at_most' ? amount <= goal : amount >= goal;
        return {met, label: definition.goal_direction === 'at_most' ? 'Daily limit' : 'Daily goal', goal};
    }

    async function loadDefinitions(client, userId) {
        const result = await client.from('habit_definitions').select('*').eq('user_id', userId).order('name');
        if (result.error) throw result.error;
        return definitions(result.data);
    }

    async function loadLogs(client, userId, firstDay, lastDay) {
        let rows = [];
        const pageSize = 1000;
        for (let offset = 0; ; offset += pageSize) {
            const result = await client.from('habit_logs').select('id, category, quantity, logged_at')
                .eq('user_id', userId)
                .gte('logged_at', dayStart(firstDay).toISOString())
                .lt('logged_at', dayStart(shiftDay(lastDay, 1)).toISOString())
                .order('logged_at', {ascending: false}).order('id', {ascending: false})
                .range(offset, offset + pageSize - 1);
            if (result.error) throw result.error;
            rows = rows.concat(result.data || []);
            if (!result.data || result.data.length < pageSize) return rows;
        }
    }

    const api = {defaults, dateKey, dayStart, shiftDay, definitions, total, format, goalStatus, loadDefinitions, loadLogs};
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    root.SeshatHabits = api;
})(typeof window !== 'undefined' ? window : globalThis);
