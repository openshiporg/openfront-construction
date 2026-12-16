// In-memory snapshots and serialized transaction callbacks; no provider or DB.
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

// Reuse the pinned test's inert adapter and actual mutation loader.
const base = fs.readFileSync(path.join(__dirname, 'deposit-dispatch-ownership.test.cjs'), 'utf8')
  .split("test('only the inserter")[0]
  .replace('fixture(initial = null)', 'fixture(ports)')
  .replace('let row = initial', 'let row = null')
  .replace('async createPayment(_, args)', 'getPaymentStatus: ports.observe, async createPayment(_, args)')
  .replace('return { start:', 'ctx.prisma.payment = ports.payment; ctx.transaction = ports.transaction; release.resolve(); return { start:');
const { fixture, key, stop } = Function('require', '__dirname', base + '\nreturn { fixture, key, stop };')(require, __dirname);
const old = { id: 'old', status: 'failed', idempotencyKey: key, reference: 'session', providerPaymentId: 'session',
  amountMinor: 200n, currencyCode: 'USD', paymentProviderId: 'route', companyId: 'company', projectId: 'project' };
const retired = id => key + ':retired:' + id;
const successor = id => key + ':after:' + id;
function gate() {
  const hit = Promise.withResolvers(), go = Promise.withResolvers();
  return { hit: hit.promise, done: go.promise, release: go.resolve, pause() { hit.resolve(); return go.promise; } };
}
function setup({ status = 'failed', pause = () => {}, observe = assert.fail, fault } = {}) {
  let rows = [{ ...old, status }], tail = Promise.resolve();
  const current = () => rows.find(row => row.idempotencyKey === key);
  function payment(get) {
    return {
      async findUnique({ where }) {
        assert.equal(where.idempotencyKey, key);
        const snapshot = structuredClone(get().find(r => r.idempotencyKey === key) || null);
        await pause('read', snapshot);
        return snapshot;
      },
      async updateMany({ where, data }) {
        const matches = get().filter(r => Object.entries(where).every(([k,v]) => r[k] === v));
        matches.forEach(r => Object.assign(r, data));
        if (matches.length) await pause(data.idempotencyKey ? 'retire' : 'fail', matches[0]);
        return { count: matches.length };
      },
      async create({ data }) {
        assert.equal(data.idempotencyKey, key);
        if (fault === 'insert') throw Error('insert failed');
        if (get().some(r => r.idempotencyKey === key)) throw Error('unique');
        const next = { ...data, id: 'new' + get().length, providerPaymentId: null };
        get().push(next);
        return structuredClone(next);
      },
    };
  }
  async function transaction(fn) {
    const prev = tail, done = Promise.withResolvers();
    tail = done.promise;
    await prev;
    try {
      const draft = structuredClone(rows);
      const tx = { sudo: () => tx, prisma: { payment: payment(() => draft) } };
      const result = await fn(tx);
      await pause('beforeCommit', result);
      rows = draft;
      if (fault === 'ack') throw Error('commit uncertain');
      return result;
    } finally { done.resolve(); }
  }
  const f = fixture({ payment: payment(() => rows), transaction, observe });
  const start = () => f.start().catch(e => {
    if (e === stop) return 'boundary';
    if (/Deposit status requires review/.test(e.message)) return 'held';
    throw e;
  });
  return { start, current, rows: () => rows, sends: f.sends };
}

test('stale failed reader cannot spend the same successor key for two generations', async () => {
  const read = gate(), gap = gate(); let reads = 0;
  const f = setup({ pause(op, row) {
    if (op === 'read' && ++reads === 1) return read.pause();
    if (op === 'retire' && row.id === 'new1') return gap.pause();
  } });
  const stale = f.start(); await read.hit;
  assert.equal(await f.start(), 'boundary');
  f.current().status = 'failed'; // Separate fixture event, not an inferred result of dispatch.
  const next = f.start(); await gap.hit;
  const active = f.current()?.id;
  read.release(); gap.release();
  assert.deepEqual(await Promise.all([stale, next]), ['held', 'boundary']);
  assert.equal(active, 'new1');
  assert.deepEqual(f.sends, [['new1', successor('old')], ['new2', successor('new1')]]);
  assert.deepEqual(f.rows()[0], { ...old, idempotencyKey: retired('old') });
  assert.equal(f.rows()[1].idempotencyKey, retired('new1'));
  assert.equal(f.current().id, 'new2');
});
for (const status of ['failed', 'voided', 'pending']) {
  test(status + ': no committed vacancy or dispatch before commit', async () => {
    const gap = gate(), observed = gate(), commit = gate(); let waiting = false;
    const f = setup({ status, observe: () => ({ status: 'expired' }), pause(op) {
      if (op === 'retire') { waiting = true; return gap.pause(); }
      if (op === 'read' && waiting) observed.release();
      if (op === 'beforeCommit') return commit.pause();
    } });
    const first = f.start(); await gap.hit;
    assert.equal(f.current()?.id, 'old');
    const second = f.start(); await observed.done;
    gap.release(); await commit.hit;
    assert.equal(f.current().id, 'old'); assert.deepEqual(f.sends, []);
    commit.release();
    assert.deepEqual(await Promise.all([first, second]), ['boundary', 'held']);
    assert.deepEqual(f.sends, [['new1', successor('old')]]);
    assert.equal(f.rows().length, 2);
    assert.equal(f.rows()[0].reference, old.reference);
    assert.equal(f.rows()[0].idempotencyKey, retired('old'));
    assert.equal(f.current().reference, 'awaiting-provider');
  });
}
test('late expiry observation cannot retire an independently failed successor', async () => {
  const g = gate(); let count = 0;
  const f = setup({ status: 'pending', observe: async () => {
    if (++count === 1) await g.pause();
    return { status: 'expired' };
  } });
  const stale = f.start(); await g.hit;
  assert.equal(await f.start(), 'boundary');
  f.current().status = 'failed'; g.release();
  assert.equal(await stale, 'held');
  assert.equal(f.current().id, 'new1'); assert.equal(f.sends.length, 1);
});
test('replacement insert failure rolls back the rename', async () => {
  const f = setup({ fault: 'insert' });
  await assert.rejects(f.start(), /insert failed/);
  assert.deepEqual(f.rows(), [old]); assert.deepEqual(f.sends, []);
});
test('lost commit acknowledgement never grants dispatch or retry on the placeholder', async () => {
  const f = setup({ fault: 'ack' });
  await assert.rejects(f.start(), /commit uncertain/);
  assert.equal(f.current().reference, 'awaiting-provider');
  assert.equal(await f.start(), 'held'); assert.deepEqual(f.sends, []);
});
