// Offline. Exercise the deposit mutation with synthetic snapshots and stop before dispatch.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

function load(file, imports = {}) {
  const source = fs.readFileSync(path.resolve(__dirname, '../features/keystone', file), 'utf8');
  const out = {};
  const js = ts.transpileModule(source, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
  } }).outputText;
  vm.runInNewContext(js, { exports: out, require(name) {
    assert.ok(Object.hasOwn(imports, name), name);
    return imports[name];
  } });
  return out;
}

const rules = load('domain/payment-settlement.ts');
const key = rules.requestPaymentKey('request', 'actor');
const stop = new Error('dispatch boundary');
const review = /Deposit status requires review/;

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function fixture(initial = null) {
  let row = initial;
  const sends = [];
  const provider = { id: 'route', company: { id: 'company' }, code: 'pp_stripe' };
  const entered = deferred();
  const release = deferred();
  const mutation = load('mutations/payments.ts', {
    'node:crypto': require('node:crypto'), '../access': {}, '../domain/payment-settlement': rules,
    './workflows': {}, './request-booking': {}, '../lib/deposit-email': {},
    '../utils/paymentProviderConfig': { isPaymentProviderConfigured: () => true },
    '../utils/paymentProviderAdapter': {
      async createPayment(_, args) {
        sends.push([args.order.paymentId, args.idempotencyKey]);
        if (sends.length === 1) { entered.resolve(); await release.promise; }
        throw stop;
      },
    },
  });
  const ctx = {
    session: { itemId: 'actor', authType: 'session' }, sudo: () => ctx,
    query: {
      ServiceRequest: { findOne: () => ({ id: 'request', status: 'payment_pending', customer: { id: 'actor' },
        company: provider.company, currencyCode: 'USD', quoteMinor: '1000', acceptedSnapshot: { totalMinor: '1000', depositMinor: '200' } }) },
      Company: { findOne: () => ({ projects: [{ id: 'project' }] }) },
      PaymentProvider: { findMany: () => [provider] },
    },
    prisma: { payment: {
      findUnique: ({ where }) => { assert.equal(where.idempotencyKey, key); return structuredClone(row); },
      create: ({ data }) => {
        assert.equal(row, null);
        assert.equal(data.reference, 'awaiting-provider');
        row = { ...data, id: 'receipt', providerPaymentId: null };
        return structuredClone(row);
      },
    } },
  };
  return { start: () => mutation.createCustomerPayment(null, { requestId: 'request' }, ctx), sends, entered, release };
}

test('only the inserter reaches dispatch while its placeholder is visible', { timeout: 2000 }, async () => {
  const f = fixture();
  const first = assert.rejects(f.start(), error => error === stop);
  try {
    await f.entered.promise;
    await assert.rejects(f.start(), review);
  } finally {
    f.release.resolve();
    await first;
  }
  assert.deepEqual(f.sends, [['receipt', key]]);
});

test('a stranded placeholder does not grant resend authority', async () => {
  const f = fixture({ id: 'receipt', status: 'pending', reference: 'awaiting-provider', idempotencyKey: key });
  f.release.resolve();
  await assert.rejects(f.start(), review);
  assert.deepEqual(f.sends, []);
});
