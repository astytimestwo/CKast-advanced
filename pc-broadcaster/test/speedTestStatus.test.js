const assert = require('node:assert');
const test = require('node:test');

const { createSpeedTestStatus } = require('../lib/speedTest');
const { resolveMaxMbps } = require('../lib/laptopLibrary');

test('the speed test reads idle, testing with one then four connections, and the result', () => {
    let time = 0;
    const status = createSpeedTestStatus(() => time);
    assert.deepEqual(status.getStatus(), { testing: false, connections: 0, multiConnection: false, startedAt: null, from: '', result: null });

    status.pageOpened('192.168.1.40');
    time = 1000;
    status.dataStarted();
    let now = status.getStatus();
    assert.equal(now.testing, true);
    assert.equal(now.multiConnection, false);
    assert.equal(now.from, '192.168.1.40');
    status.dataEnded();
    for (let i = 0; i < 4; i++) status.dataStarted();
    assert.equal(status.getStatus().multiConnection, true);
    assert.equal(status.getStatus().connections, 4);
    for (let i = 0; i < 4; i++) status.dataEnded();

    time = 26000;
    status.resultReceived(31.4, 48.2, '192.168.1.40');
    now = status.getStatus();
    assert.equal(now.testing, false);
    assert.deepEqual(now.result, { singleMbps: 31.4, multiMbps: 48.2, at: 26000, from: '192.168.1.40' });
});

test('a page that was opened but never finished stops counting as a test', () => {
    let time = 0;
    const status = createSpeedTestStatus(() => time);
    status.pageOpened('192.168.1.40');
    assert.equal(status.getStatus().testing, true);
    time = 91000;
    assert.equal(status.getStatus().testing, false);
});

test('the streaming cap is the option, then CKAST_MAX_MBPS, then 25 Mbps', () => {
    assert.equal(resolveMaxMbps({ maxMbps: 40 }, { CKAST_MAX_MBPS: '30' }), 40);
    assert.equal(resolveMaxMbps({}, { CKAST_MAX_MBPS: '30' }), 30);
    assert.equal(resolveMaxMbps({}, { CKAST_MAX_MBPS: 'fast' }), 25);
    assert.equal(resolveMaxMbps({}, {}), 25);
});
