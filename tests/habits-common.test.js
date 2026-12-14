const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');
const habits = require('../habits-common.js');

test('local dates advance across DST and year boundaries', () => {
    assert.equal(habits.shiftDay('2026-03-08', 1), '2026-03-09');
    assert.equal(habits.shiftDay('2026-12-31', 1), '2027-01-01');
    assert.equal(habits.dateKey(habits.dayStart('2026-03-08')), '2026-03-08');
});

test('definitions preserve built-ins, and goals use quantities and direction', () => {
    const definitions = habits.definitions([
        {category: 'water', name: 'Water', unit: 'L', step: 0.25, goal: 2, goal_direction: 'at_least'},
        {category: 'custom_a', name: 'Reading', unit: 'min', step: 5, goal: 20, goal_direction: 'at_most'}
    ]);
    assert.equal(definitions.length, 5);
    const logs = [{category: 'water', quantity: '0.5'}, {category: 'water', quantity: 1.5}];
    assert.equal(habits.total(logs, 'water'), 2);
    assert.equal(habits.goalStatus(definitions[2], 2).met, true);
    assert.equal(habits.goalStatus(definitions[4], 20).met, true);
    assert.equal(habits.goalStatus(definitions[4], 21).met, false);
    assert.equal(habits.goalStatus(definitions[0], 0), null);
});

test('log queries use local inclusive days, paginate, and surface errors', async () => {
    const requests = [];
    const client = {from() {
        const request = {};
        requests.push(request);
        const query = {
            select() { return this; }, eq() { return this; },
            gte(key, value) { request.start = value; return this; },
            lt(key, value) { request.end = value; return this; },
            order() { return this; },
            range(from, to) {
                request.from = from; request.to = to;
                return Promise.resolve({data: from ? [{id: 'last'}] : Array(1000).fill({id: 'first'}), error: null});
            }
        };
        return query;
    }};
    const logs = await habits.loadLogs(client, 'user', '2026-03-08', '2026-03-09');
    assert.equal(logs.length, 1001);
    assert.equal(requests[0].start, habits.dayStart('2026-03-08').toISOString());
    assert.equal(requests[0].end, habits.dayStart('2026-03-10').toISOString());
    assert.equal(requests[1].from, 1000);
    client.from = () => {
        const query = {select: () => query, eq: () => query, gte: () => query, lt: () => query, order: () => query,
            range: async () => ({error: {message: 'offline'}})};
        return query;
    };
    await assert.rejects(habits.loadLogs(client, 'user', '2026-03-08', '2026-03-08'), error => error.message === 'offline');
});

test('legacy client supports bounded, ordered habit pages', async () => {
    let url;
    const context = {
        window: {}, navigator: {userAgent: 'iPhone OS 12_0'},
        localStorage: {getItem: () => null},
        fetch: async request => {
            url = new URL(request);
            return {ok: true, status: 200, headers: {get: () => null}, text: async () => '[]'};
        }
    };
    vm.runInNewContext(fs.readFileSync(require.resolve('../seshat-core.js'), 'utf8'), context);
    await context.window.seshat.supabase.from('habit_logs').select('id').eq('user_id', 'user')
        .gte('logged_at', 'start').lt('logged_at', 'end')
        .order('logged_at', {ascending: false}).order('id', {ascending: false}).range(1000, 1999);
    assert.equal(url.searchParams.get('logged_at'), 'gte.start');
    assert.deepEqual(url.searchParams.getAll('logged_at'), ['gte.start', 'lt.end']);
    assert.equal(url.searchParams.get('order'), 'logged_at.desc,id.desc');
    assert.equal(url.searchParams.get('offset'), '1000');
    assert.equal(url.searchParams.get('limit'), '1000');
});
