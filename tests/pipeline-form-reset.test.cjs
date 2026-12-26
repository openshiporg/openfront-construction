// Run with node --test tests/pipeline-form-reset.test.cjs. No app, network or database.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

function load(file, imports) {
  const js = ts.transpileModule(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), {
    fileName: file, compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const exports = {}
  vm.runInNewContext(js, { exports, BigInt, require(name) {
    assert.ok(Object.hasOwn(imports, name), name)
    return imports[name]
  } })
  return exports
}

const reset = load('features/lib/form-reset.ts', {})
const records = {
  PursuitForm: { pursuit: { id: 'p1', stage: 'estimating', probabilityBps: 4000, estimatedValueMinor: '125000000', targetBidDate: null, nextActionAt: null, notes: 'Old' }, stages: [] },
  LeadForm: { lead: { id: 'l1', status: 'new', organization: '', phone: '', nextActionAt: null, notes: 'Old' }, statuses: [] },
}

function resetPrevented(name, status) {
  const jsx = (type, props) => ({ type, props })
  const forms = load('features/platform/crm/components/RecordForms.tsx', {
    react: { useActionState: () => [{ status, message: '' }, () => {}, false] },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    '@/features/lib/form-reset': reset,
    '@/features/platform/components/kit': { pillClass: () => '' },
    '@/features/platform/components/OptionSelect': {},
    '@/features/platform/components/PlatformDateTime': {},
    '@/features/platform/projects/action-state': {},
    '../record-actions': {},
  })
  const form = forms[name](records[name])
  assert.equal(form.type, 'form')
  let prevented = false
  form.props.onReset?.({ preventDefault() { prevented = true } })
  return prevented
}

for (const name of Object.keys(records)) {
  test(`${name} keeps staff edits when a save is refused`, () => assert.equal(resetPrevented(name, 'error'), true))
  test(`${name} takes the saved values after a save`, () => assert.equal(resetPrevented(name, 'success'), false))
}
