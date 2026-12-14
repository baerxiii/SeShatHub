const assert = require('node:assert/strict');
const test = require('node:test');
const soda = require('../soda-common.js');
const H = require('../habits-common.js');

test('summaries separate unknown nutrition from zero and use selected local days', () => {
    const row = (day, drink_type, amount_oz, sugar_g, caffeine_mg) => ({
        logged_at: H.dayStart(day).toISOString(), drink_type, amount_oz, sugar_g, caffeine_mg
    });
    const rows = [
        row('2026-03-09', 'Cola', 12, 39, null),
        row('2026-03-09', 'Diet cola', 20, 0, 40),
        row('2026-03-08', 'Cola', 16, null, null),
        row('2026-03-02', 'Cola', 12, 39, 34)
    ];
    const result = soda.summarize(rows, '2026-03-09');
    assert.equal(result.amount, 32);
    assert.equal(result.sugar, 39);
    assert.equal(result.sugarUnknown, 0);
    assert.equal(result.caffeine, 40);
    assert.equal(result.caffeineUnknown, 1);
    assert.equal(result.weeklyAverage, 48 / 7);
    assert.deepEqual(result.favorite, ['Cola', 40]);
    assert.deepEqual(result.busiest, ['2026-03-09', 32]);
    assert.equal(result.streak, 2);
    assert.equal(soda.summarize(rows, '2026-03-10').streak, 0);
});

test('soda loading pages through results and propagates errors', async () => {
    const requests = [];
    const client = {from(table) {
        assert.equal(table, 'soda_logs');
        const query = {
            select() { return this; }, eq() { return this; },
            gte(key, value) { requests.push([key, value]); return this; },
            lt(key, value) { requests.push([key, value]); return this; },
            order() { return this; },
            range(from) { return Promise.resolve({data: from ? [{id: 'last'}] : Array(1000).fill({id: 'first'})}); }
        };
        return query;
    }};
    assert.equal((await soda.loadLogs(client, 'u', '2026-03-08', '2026-03-09')).length, 1001);
    assert.deepEqual(requests[0], ['logged_at', H.dayStart('2026-03-08').toISOString()]);
    assert.deepEqual(requests[1], ['logged_at', H.dayStart('2026-03-10').toISOString()]);
    client.from = () => {
        const query = {select: () => query, eq: () => query, gte: () => query, lt: () => query, order: () => query,
            range: async () => ({error: {message: 'offline'}})};
        return query;
    };
    await assert.rejects(soda.loadLogs(client, 'u', '2026-03-08', '2026-03-09'), error => error.message === 'offline');
});
