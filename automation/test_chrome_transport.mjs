import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';

const source = await fs.readFile(new URL('./chrome_bridge.mjs', import.meta.url), 'utf8');
const start = source.indexOf('function cdpRequest(');
const end = source.indexOf('\nasync function browserHealth()', start);
assert.ok(start >= 0 && end > start);
const declaration = source.slice(start, end);

for (const mode of ['success', 'closed', 'silent', 'not-open', 'error']) {
  class Socket extends EventTarget {
    constructor() {
      super();
      queueMicrotask(() => {
        if (mode !== 'not-open') this.dispatchEvent(new Event('open'));
      });
    }
    send() {
      queueMicrotask(() => {
        if (mode === 'closed') this.dispatchEvent(new Event('close'));
        if (mode === 'error') this.dispatchEvent(new Event('error'));
        if (mode === 'success') {
          const event = new Event('message');
          event.data = JSON.stringify({ id: 1, result: { result: { value: 'complete' } } });
          this.dispatchEvent(event);
        }
      });
    }
    close() { this.dispatchEvent(new Event('close')); }
  }
  const request = vm.runInNewContext(`${declaration}; cdpRequest`, { WebSocket: Socket, setTimeout, clearTimeout, logStage() {} });
  const result = request({ webSocketDebuggerUrl: 'ws://fixture' }, 'Runtime.evaluate', {}, 20);
  if (mode === 'success') assert.equal((await result).result.value, 'complete');
  else await assert.rejects(result, mode === 'closed' ? /closed before response/ : mode === 'silent' ? /timed out.*response/ : mode === 'not-open' ? /timed out.*connect/ : /connection failed/);
}
console.log('PASS: response, early close, connect timeout, response timeout, socket error');

const healthStart = source.indexOf('async function browserHealth()');
const healthEnd = source.indexOf('\nasync function tabsPayload()', healthStart);
assert.ok(healthStart >= 0 && healthEnd > healthStart);
for (const mode of ['healthy', 'timeout', 'loading', 'empty']) {
  const health = vm.runInNewContext(`${source.slice(healthStart, healthEnd)}; browserHealth`, {
    URL,
    cdpTargets: async () => mode === 'empty' ? [] : [
      { url: 'https://www.realnetpro.com/main.php' },
      { url: 'https://rent.e-bukken.app/fixture/bukken' },
      { url: 'http://127.0.0.1:8765/index.html' },
    ],
    cdpRequest: async (target, method, params, timeout) => {
      assert.equal(method, 'Runtime.evaluate');
      assert.equal(params.expression, 'document.readyState');
      assert.equal(params.awaitPromise, false);
      assert.equal(timeout, 3000);
      if (mode === 'timeout') throw new Error('fixture timeout');
      return { result: { value: mode === 'loading' ? 'loading' : 'complete' } };
    },
  });
  const result = await health();
  assert.equal(result.ok, mode === 'healthy');
  assert.equal(result.checks.length, mode === 'empty' ? 0 : 2);
  assert.ok(!JSON.stringify(result).includes('/fixture/bukken'), 'No full URLs in health output');
}
console.log('PASS: healthy service tabs, unresponsive tabs, loading tabs, missing tabs; no system-tab evaluation');
