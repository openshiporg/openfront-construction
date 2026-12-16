// Offline: actual deposit mutation, synthetic snapshots only. No adapters loaded.
const assert = require('node:assert/strict')
const test = require('node:test')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')
function load(file, imports = {}) {
  const source = fs.readFileSync(`${__dirname}/../features/keystone/${file}.ts`, 'utf8')
  const result = ts.transpileModule(source, { reportDiagnostics: true, compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
  } })
  assert.equal(result.diagnostics.length, 0)
  const exports = {}
  vm.runInNewContext(result.outputText, { exports, require(name) {
    assert.ok(Object.hasOwn(imports, name), name)
    return imports[name]
  } })
  return exports
}
const rules = load('domain/payment-settlement')
const key = rules.requestPaymentKey('request', 'actor')
const api = load('mutations/payments', {
  'node:crypto': require('node:crypto'), '../access': {}, '../domain/payment-settlement': rules,
  './workflows': {}, './request-booking': {}, '../lib/deposit-email': {},
  '../utils/paymentProviderConfig': { isPaymentProviderConfigured: () => true },
  '../utils/paymentProviderAdapter': { getPaymentStatus: (provider, ref) => provider.observe(ref) },
})
function fixture(change) {
  const f = {
    request: { id: 'request', status: 'payment_pending', version: 3, customer: { id: 'actor' }, company: { id: 'company' },
      currencyCode: 'USD', quoteMinor: '1000', acceptedSnapshot: { totalMinor: '1000', depositMinor: '200', currencyCode: 'USD', terms: 'original' } },
    row: { id: 'receipt', status: 'pending', direction: 'receipt', reference: 'session', providerPaymentId: 'session',
      idempotencyKey: key, paymentProviderId: 'route', companyId: 'company', projectId: 'project', amountMinor: 200n, currencyCode: 'USD' },
    route: { id: 'route', code: 'pp_stripe', company: { id: 'company' }, getPaymentStatusFunction: 'stripe' },
    raw: { status: 'open', amount: 200, currency: 'usd', data: { id: 'session', status: 'open', url: 'inert', amount_total: 200, currency: 'usd',
      metadata: { requestId: 'request', projectId: 'project', paymentId: 'receipt', progressClaimId: '' } } },
    reads: 0, observations: 0,
  }
  const ctx = {
    session: { itemId: 'actor', authType: 'session' }, sudo: () => ctx,
    query: {
      ServiceRequest: { findOne: () => structuredClone(f.request) },
      Company: { findOne: () => ({ projects: [{ id: 'project' }] }) },
      PaymentProvider: { findMany: () => [{ ...structuredClone(f.route), observe(ref) {
        assert.equal(ref, 'session'); f.observations++; change(f); return f.raw
      } }] },
    },
    prisma: { payment: { findUnique({ where }) {
      assert.equal(where.idempotencyKey, key); f.reads++; return structuredClone(f.row)
    } } },
  }
  f.start = () => api.createCustomerPayment(null, { requestId: 'request' }, ctx)
  return f
}
for (const [name, mutate] of Object.entries({
  'removed receipt': f => { f.row = null },
  'replacement receipt': f => { f.row.id = 'new' },
  'retired key': f => { f.row.idempotencyKey = 'retired' },
  'settled receipt': f => { f.row.status = 'settled' },
  'reference changed': f => { f.row.reference = 'new' },
  'route changed': f => { f.route.id = 'new' },
  'adapter changed': f => { f.route.getPaymentStatusFunction = 'other' },
  'receipt amount removed': f => { delete f.row.amountMinor },
  'receipt currency': f => { f.row.currencyCode = 'CAD' },
  'receipt amount': f => { f.row.amountMinor = 201n },
  'receipt company': f => { f.row.companyId = 'other' },
  'receipt direction': f => { f.row.direction = 'disbursement' },
  'session link': f => { f.row.providerPaymentId = 'other' },
  'missing request': f => { f.request = null },
  'cancelled request': f => { f.request.status = 'cancelled' },
  'request owner': f => { f.request.customer.id = 'other' },
  'request company': f => { f.request.company.id = 'other' },
  'request version': f => { f.request.version++ },
  'same amount changed terms': f => { f.request.acceptedSnapshot.terms = 'changed' },
  'request currency': f => { f.request.currencyCode = 'CAD' },
  'observed amount': f => { f.raw.amount++ },
  'observed currency': f => { f.raw.currency = 'CAD' },
  'session amount': f => { f.raw.data.amount_total++ },
  'session currency': f => { f.raw.data.currency = 'CAD' },
  'session identity': f => { f.raw.data.id = 'other' },
  'session expired': f => { f.raw.data.status = 'expired' },
  'session paid': f => { f.raw.data.payment_status = 'paid' },
  ...Object.fromEntries(['requestId', 'projectId', 'paymentId', 'progressClaimId'].map(field =>
    ['metadata ' + field, f => { f.raw.data.metadata[field] = 'other' }])),
})) test('hold open checkout: ' + name, async () => {
  const f = fixture(mutate)
  await assert.rejects(f.start(), /Deposit status requires review/)
  assert.equal(f.observations, 1)
})
for (const name of ['matching', 'legacy', 'first project reordered']) test('resume: ' + name, async () => {
  const f = fixture(() => {})
  if (name === 'legacy') {
    f.row = { id: 'receipt', status: 'pending', reference: 'session', idempotencyKey: key }
    delete f.raw.data.metadata
    delete f.request.acceptedSnapshot.depositMinor
    f.raw.amount = f.raw.data.amount_total = 1000
  }
  if (name === 'first project reordered') f.row.projectId = f.raw.data.metadata.projectId = 'original-project'
  const result = await f.start()
  assert.equal(result.url, 'inert'); assert.equal(result.paymentId, 'receipt'); assert.equal(f.observations, 1)
})
test('snapshot property order alone is not a change of terms', async () => {
  const f = fixture(({ request }) => {
    request.acceptedSnapshot = Object.fromEntries(Object.entries(request.acceptedSnapshot).reverse())
  })
  assert.equal((await f.start()).url, 'inert')
})
test('processing remains non-payable', async () => {
  const f = fixture(() => {})
  f.raw.status = 'complete'
  await assert.rejects(f.start(), /processing/)
  assert.equal(f.reads, 1)
})
