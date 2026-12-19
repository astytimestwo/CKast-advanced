// Port 8080 taken (start-advanced.sh running in a terminal) must not crash
// the desktop app: the start fails cleanly and a retry works once it is free.
const assert = require('node:assert');
const net = require('node:net');
const test = require('node:test');
const { once } = require('node:events');

test('a busy port rejects the start without an uncaught error, and a retry succeeds', async (t) => {
    const blocker = net.createServer();
    blocker.listen(0, '127.0.0.1');
    await once(blocker, 'listening');
    const port = blocker.address().port;

    const uncaught = [];
    const onUncaught = (err) => uncaught.push(err);
    process.on('uncaughtException', onUncaught);
    t.after(() => process.off('uncaughtException', onUncaught));

    const { startNetworkServer, shutdown } = require('../server');
    t.after(() => shutdown('test'));

    await assert.rejects(startNetworkServer(port, '127.0.0.1'), { code: 'EADDRINUSE' });
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.deepEqual(uncaught, []);

    blocker.close();
    await once(blocker, 'close');
    const server = await startNetworkServer(port, '127.0.0.1');
    assert.equal(server.address().port, port);
    const hello = await fetch('http://127.0.0.1:' + port + '/ckast/hello').then((response) => response.json());
    assert.equal(hello.app, 'ckast');
});
