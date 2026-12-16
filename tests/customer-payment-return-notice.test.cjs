// Offline notice-only regression. No payment form, action, provider or server is invoked.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function load(file, imports = {}) {
  const source = fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8');
  const js = ts.transpileModule(source, { fileName: file, compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
  } }).outputText;
  const out = {};
  vm.runInNewContext(js, { exports: out, require(name) {
    assert.ok(Object.hasOwn(imports, name), name);
    return imports[name];
  } });
  return out;
}

function nodes(node) {
  if (Array.isArray(node)) return node.flatMap(nodes);
  if (!node || typeof node !== 'object') return [];
  return [node, ...nodes(node.props.children)];
}

const deposit = load('features/lib/deposit.ts');
const jsx = (type, props) => ({ type, props });
const form = () => assert.fail('no payment submission');
const cancel = { cancelled: '1' };
const guidance = 'If you’re unsure whether your payment went through, do not pay again. Check with the contractor.';
const processing = 'Your payment is still processing. Bank payments can take a few days to clear; this page will show it once received.';
for (const [label, status, query, expected, showForm] of [
  ['settled with return flag', 'settled', cancel, guidance, false],
  ['pending with return flag', 'pending', cancel, guidance, true],
  ['return flag alone', null, cancel, guidance, true],
  ['absent query', null, {}, null, true],
  ['pending without query', 'pending', {}, null, true],
  ['settled without query', 'settled', {}, null, false],
  ['pending reconciliation overrides flag', 'pending', { ...cancel, session_id: 'fixture' }, processing, true],
]) {
  test(label, async () => {
    let reconciliations = 0;
    const page = load('app/account/requests/[id]/payment/page.tsx', {
      'react/jsx-runtime': { jsx, jsxs: jsx },
      'next/navigation': { redirect: assert.fail, notFound: assert.fail },
      'lucide-react': { ArrowLeft: 'arrow' },
      '@/features/lib/deposit': deposit,
      '@/features/storefront/data': { getPublicConstructionSite: async () => ({}) },
      '@/features/storefront/account/data': {
        getCustomerUser: async () => ({ id: 'fixture-user' }),
        getCustomerRequest: async id => ({ id, status: 'payment_pending', depositStatus: status,
          quoteMinor: '1000', currencyCode: 'USD', acceptedSnapshot: { totalMinor: '1000', depositMinor: '200' } }),
      },
      '@/features/storefront/components/PublicShell': { PublicShell: 'shell' },
      '@/features/storefront/components/ui': { Track: 'track', Pill: 'pill' },
      '@/features/storefront/account/PaymentStartForm': { PaymentStartForm: form },
      '@/features/dashboard/lib/keystoneClient': { keystoneClient: async (operation, args) => {
        reconciliations++;
        assert.match(operation, /reconcileCustomerPayment/);
        assert.equal(args.sessionId, 'fixture');
        return { success: true, data: { reconcileCustomerPayment: { status: 'pending' } } };
      } },
    }).default;
    const tree = nodes(await page({ params: Promise.resolve({ id: 'fixture-request' }), searchParams: Promise.resolve(query) }));
    assert.equal(reconciliations, query.session_id ? 1 : 0);
    assert.deepEqual(tree.filter(n => n.type === form).map(n => [n.props.requestId, n.props.label]),
      showForm ? [['fixture-request', 'Pay deposit']] : []);
    assert.deepEqual(tree.filter(n => n.props.role === 'status').map(n => n.props.children), expected ? [expected] : []);
  });
}
