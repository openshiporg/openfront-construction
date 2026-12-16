// Offline: exercise the storefront action and the real client error boundary.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function load(file, imports = {}) {
  const text = fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8');
  const js = ts.transpileModule(text, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
  } }).outputText;
  const out = {};
  vm.runInNewContext(js, { exports: out, File, console: { error() {} }, require(name) {
    assert.ok(Object.hasOwn(imports, name), name);
    return imports[name];
  } });
  return out;
}

const warning = 'We couldn’t confirm your payment status. Do not pay again. Check with the contractor.';
for (const scenario of ['failed response', 'transport interrupted', 'success']) {
  test('customer deposit: ' + scenario, async () => {
    const calls = [], redirects = [];
    const url = 'https://checkout.invalid/fixture';
    const diagnostic = 'fixture diagnostic: try again';
    const record = (query, variables) => calls.push([query, variables.requestId]);
    const client = load('features/dashboard/lib/keystoneClient.ts', {
      './security': load('features/dashboard/lib/security.ts'),
      '@/features/dashboard/lib/cookies': { getAuthHeaders: async () => ({}) },
      '@/features/dashboard/lib/getBaseUrl': { getServerGraphQLTarget: async () => ({ endpoint: 'fixture' }) },
      'graphql-request': { GraphQLClient: class {
        async request(query, variables) {
          record(query, variables);
          if (scenario === 'transport interrupted') throw new Error(diagnostic);
          return { createCustomerPayment: { url, paymentId: 'fixture' } };
        }
      } },
    });
    const redirectSignal = new Error('redirect');
    const action = load('features/storefront/account/actions.ts', {
      'next/navigation': { redirect(target) { redirects.push(target); throw redirectSignal; } },
      'next/cache': {}, '@/features/dashboard/actions/auth': {}, '@/features/dashboard/lib/cookies': {},
      '@/features/platform/projects/money': {}, './continuation': {},
      '@/features/dashboard/lib/keystoneClient': scenario === 'failed response' ? {
        async keystoneClient(query, variables) {
          record(query, variables);
          return { success: false, error: diagnostic, errors: [{ message: diagnostic }] };
        },
      } : client,
    });
    const data = new FormData();
    data.set('requestId', 'fixture-request');
    const result = action.customerPaymentAction({ message: '' }, data);
    if (scenario === 'success') {
      await assert.rejects(result, e => e === redirectSignal);
      assert.deepEqual(redirects, [url]);
    } else {
      const state = await result;
      assert.deepEqual(Object.keys(state), ['message']);
      assert.equal(state.message, warning);
      assert.deepEqual(redirects, []);
    }
    assert.equal(calls.length, 1);
    assert.match(calls[0][0], /createCustomerPayment\(requestId: \$requestId\)/);
    assert.equal(calls[0][1], 'fixture-request');
  });
}
