const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

function mount(kind = 'estimate_request') {
  const slots = []
  let index = 0
  const action = () => {}
  const jsx = (type, props) => ({ type, props })
  const imports = {
    react: {
      useActionState: () => [{ status: 'idle' }, action, false],
      useState(initial) {
        const i = index++
        if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial
        return [slots[i], value => { slots[i] = value }]
      },
    },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'next/link': {}, 'lucide-react': {}, '../actions': {}, '../types': {},
    '@/features/forms/components/FormSelect': {}, '@/features/lib/form-reset': { keepUnlessSaved: () => {} },
    '@/features/platform/components/PlatformDateTime': { PlatformDateInput: 'date' },
  }
  const exports = {}
  const js = ts.transpileModule(fs.readFileSync('features/storefront/components/PublicIntakeForm.tsx', 'utf8'), {
    fileName: 'PublicIntakeForm.tsx', compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  vm.runInNewContext(js, { exports, crypto: { randomUUID: () => 'key-123456' }, require(name) {
    assert.ok(Object.hasOwn(imports, name), name)
    return imports[name]
  } })
  return () => {
    index = 0
    const form = exports.PublicIntakeForm({ kind, mode: 'project', sourcePath: '/estimate' })
    const nodes = []
    function walk(node) {
      if (Array.isArray(node)) return node.forEach(walk)
      if (!node?.props) return
      nodes.push(node)
      walk(node.props.children)
    }
    walk(form)
    assert.equal(form.props.action, action)
    const field = name => nodes.find(n => n.props.name === name).props
    assert.equal(field('idempotencyKey').value, 'key-123456')
    return { start: field('desiredStart'), end: field('desiredCompletion'), button: nodes.find(n => n.type === 'button' && n.props.type === 'submit').props, alert: nodes.find(n => n.props.role === 'alert')?.props }
  }
}

test('empty estimate dates remain optional', () => {
  const view = mount()()
  assert.ok(!view.start.required && !view.end.required && !view.button.disabled && !view.alert)
})
test('start sets the inclusive calendar floor; clearing removes it', () => {
  const view = mount()
  view().start.onChange('2028-02-29')
  assert.equal(view().end.min, '2028-02-29')
  assert.equal(view().button.disabled, false)
  view().start.onChange('')
  assert.ok(!view().end.min)
})
for (const [label, start, end] of [['same day','2028-02-29','2028-02-29'], ['year boundary','2027-12-31','2028-01-01'], ['completion alone','','2028-01-01']]) {
  test(label + ' remains submittable', () => {
    const view = mount()
    view().end.onChange(end)
    view().start.onChange(start)
    assert.equal(view().button.disabled, false)
    assert.ok(!view().alert)
  })
}
for (const field of ['start', 'end']) {
  test('moving start beyond completion blocks submission until correcting ' + field, () => {
    const view = mount()
    view().end.onChange('2027-12-31')
    view().start.onChange('2028-01-01')
    const bad = view()
    assert.equal(bad.button.disabled, true)
    assert.equal(bad.end.value, '2027-12-31')
    assert.equal(bad.end['aria-invalid'], true)
    assert.equal(bad.end['aria-describedby'], bad.alert.id)
    assert.match(bad.alert.children, /completion.*start/i)
    view()[field].onChange(field === 'start' ? '2027-12-31' : '')
    assert.equal(view().button.disabled, false)
    assert.ok(!view().alert)
  })
}
test('RFP date inputs remain uncontrolled', () => {
  const view = mount('rfp_invitation')()
  assert.equal(view.end.min, undefined)
  assert.equal(view.start.value, undefined)
  assert.equal(view.end.value, undefined)
})
