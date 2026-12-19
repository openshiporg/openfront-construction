// Run with node --test tests/customer-payment-return-notice.test.cjs. No app imports or provider calls.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function load(file, imports = {}) {
  const source = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  const js = ts.transpileModule(source, { fileName: file, compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
  } }).outputText;
  const exports = {};
  vm.runInNewContext(js, { exports, require(name) {
    assert.ok(Object.hasOwn(imports, name), name);
    return imports[name];
  } });
  return exports;
}

const deposit = load('features/lib/deposit.ts');
const jsx = (type, props) => ({ type, props });
const form = () => assert.fail('payment form must not execute');
const guidance = 'If you’re unsure whether your payment went through, do not pay again. Check with the contractor.';
const processing = 'Your payment is still processing. Bank payments can take a few days to clear; this page will show it once received.';
const unknown = 'We could not confirm this payment. Reload to check again or contact the contractor.';
const cancel = { cancelled: '1' };
const both = { ...cancel, session_id: 'fixture' };
function nodes(node) {
  if (Array.isArray(node)) return node.flatMap(nodes);
  if (!node || typeof node !== 'object') return [];
  return [node, ...nodes(node.props.children)];
}

for (const [name, status, query, response, notice, payable] of [
  ['cancel flag alone is not a payment outcome', null, cancel, null, guidance, true],
  ['pending deposit with cancel flag', 'pending', cancel, null, guidance, true],
  ['settled deposit with cancel flag stays paid', 'settled', cancel, null, guidance, false],
  ['reversed deposit with cancel flag stays unavailable', 'reversed', cancel, null, guidance, false],
  ['arbitrary nonempty flag is not evidence', null, { cancelled: 'false' }, null, guidance, true],
  ['ordinary visit', null, {}, null, null, true],
  ['empty flag', null, { cancelled: '' }, null, null, true],
  ['settled without flag', 'settled', {}, null, null, false],
  ['pending session overrides flag', 'pending', both, 'pending', processing, true],
  ['failed lookup overrides flag', 'pending', both, null, unknown, true],
  ['settled session overrides flag', 'pending', both, 'settled', null, false],
]) {
  test(name, async () => {
    const calls = [];
    const page = load('app/account/requests/[id]/payment/page.tsx', {
      'react/jsx-runtime': { jsx, jsxs: jsx },
      'next/navigation': { notFound: assert.fail, redirect: url => { throw new Error(url); } },
      'lucide-react': { ArrowLeft: 'arrow' },
      '@/features/lib/deposit': deposit,
      '@/features/storefront/data': { getPublicConstructionSite: async () => ({}) },
      '@/features/storefront/account/data': {
        getCustomerUser: async () => ({ id: 'customer' }),
        getCustomerRequest: async id => ({ id, status: 'payment_pending', depositStatus: status,
          currencyCode: 'USD', acceptedSnapshot: { totalMinor: '1000', depositMinor: '200' } }),
      },
      '@/features/storefront/components/PublicShell': { PublicShell: 'shell' },
      '@/features/storefront/components/ui': { Track: 'track', Pill: 'pill' },
      '@/features/storefront/account/PaymentStartForm': { PaymentStartForm: form },
      '@/features/dashboard/lib/keystoneClient': { keystoneClient: async (operation, args) => {
        assert.match(operation, /mutation ReconcilePayment/);
        calls.push([args.requestId, args.sessionId]);
        return response ? { success: true, data: { reconcileCustomerPayment: { status: response } } } : { success: false };
      } },
    }).default;
    const result = page({ params: Promise.resolve({ id: 'request' }), searchParams: Promise.resolve(query) });
    if (response === 'settled') {
      await assert.rejects(result, { message: '/account/requests/request?paid=1' });
    } else {
      const tree = nodes(await result);
      assert.deepEqual(tree.filter(n => n.type === form).map(n => [n.props.requestId, n.props.label]),
        payable ? [['request', 'Pay deposit']] : []);
      assert.equal(tree.find(n => n.type === 'h1').props.children, status === 'settled' ? 'Deposit paid' : 'Pay deposit');
      assert.deepEqual(tree.filter(n => n.props.role === 'status').map(n => n.props.children), notice ? [notice] : []);
    }
    assert.deepEqual(calls, query.session_id ? [['request', 'fixture']] : []);
  });
}
