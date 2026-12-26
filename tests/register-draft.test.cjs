// Run with node --test tests/register-draft.test.cjs. No app, network or database.
// Adding records one after another in the company registers: a save starts a blank form, and a refusal must not.
// React replaces a form, and everything typed in it, when its key changes, so the key is what is checked.
// The real forms, key hook and server actions; the register behind them is in memory.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')

const ROOT = path.join(__dirname, '..')

function register() {
  const saved = [], loaded = new Map()
  let offline = false
  const platformClient = async (query, { data, ...input }) => {
    if (offline) return { success: false, error: 'offline' }
    if (/^\s*query/.test(query)) {
      const found = saved.filter(name => Object.values(input).includes(name)).length
      return { success: true, data: { costCodesCount: found, equipmentItemsCount: found, materialsCount: found, tradePartnersCount: found } }
    }
    if (!data?.company) return { success: true, data: {} }
    saved.push(data.code ?? data.equipmentNumber ?? data.sku ?? data.name)
    const record = { id: `record-${saved.length}` }
    return { success: true, data: { createCostCode: record, createEquipment: record, createMaterial: record, createTradePartner: record } }
  }
  const slots = []
  let index = 0, stale = false
  const slot = initial => slots[index++] ??= { value: initial }
  const jsx = (type, props, key) => ({ type, props, key })
  const ports = {
    react: {
      useState(initial) { const own = slot(initial); return [own.value, next => { own.value = next; stale = true }] },
      useActionState(run, initial) { const own = slot(initial); return [own.value, async form => { own.value = await run(own.value, form) }, false] },
    },
    'react/jsx-runtime': { jsx, jsxs: jsx }, 'next/link': {},
    'features/platform/components/kit': { pillClass: () => '' }, 'features/platform/components/OptionSelect': {},
    'features/platform/projects/use-refresh-on-success': { useRefreshOnSuccess() {} },
    'features/platform/lib/platform-client': { platformClient, refusal: (_response, fallback) => fallback },
  }
  function load(name) {
    if (loaded.has(name)) return loaded.get(name)
    const file = ['.ts', '.tsx'].map(extension => path.join(ROOT, name + extension)).find(fs.existsSync)
    assert.ok(file, `no source for ${name}`)
    const out = {}
    loaded.set(name, out)
    const { outputText } = ts.transpileModule(fs.readFileSync(file, 'utf8'), { fileName: file, compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } })
    Function('exports', 'require', outputText)(out, id => {
      const local = id.startsWith('@/') ? id.slice(2) : id.startsWith('.') ? path.posix.join(path.posix.dirname(name), id) : id
      return ports[local] ?? load(local)
    })
    return out
  }
  return {
    saved, offline(value) { offline = value },
    open(file, form, props) {
      const Form = load(`features/platform/${file}`)[form]
      const render = () => { let view; do { index = 0; stale = false; view = Form(props) } while (stale); return view }
      return {
        key: () => render().key,
        message: () => slots.find(own => own.value?.status).value.message,
        keepsText() { let kept = false; render().props.onReset({ preventDefault() { kept = true } }); return kept },
        async submit(values) { const data = new FormData(); for (const [name, value] of Object.entries({ ...props.values, companyId: props.companyId ?? '', ...values })) data.set(name, value); await render().props.action(data) },
      }
    },
  }
}

const forms = {
  'cost code': ['cost-codes/components/CostCodeForms', 'CostCodeForm', 'code', { name: 'Formwork' }],
  equipment: ['resources/components/CatalogForms', 'EquipmentForm', 'equipmentNumber', { name: 'Lift', ownershipType: 'owned' }],
  material: ['resources/components/CatalogForms', 'MaterialForm', 'sku', { name: 'Rebar', unit: 'lf' }],
  'trade partner': ['trade-partners/components/TradePartnerForm', 'TradePartnerForm', 'name', { partnerType: 'subcontractor' }],
}
for (const [name, [file, form, id, rest]] of Object.entries(forms)) {
  test(`${name}: a refusal after an earlier add keeps the draft, and the corrected record saves`, async () => {
    const desk = register(), add = desk.open(file, form, { companyId: 'company' })
    const first = add.key()
    await add.submit({ ...rest, [id]: 'A1' })
    const second = add.key()
    assert.notEqual(second, first, 'the next record starts blank')

    await add.submit({ ...rest, [id]: 'A1' })
    assert.match(add.message(), /already/)
    assert.equal(add.key(), second, 'a duplicate keeps the form')
    assert.equal(add.keepsText(), true)
    desk.offline(true)
    await add.submit({ ...rest, [id]: 'B2' })
    assert.match(add.message(), /not saved/)
    assert.equal(add.key(), second, 'a failed request keeps the form')
    desk.offline(false)

    await add.submit({ ...rest, [id]: 'B2' })
    assert.deepEqual(desk.saved, ['A1', 'B2'])
    assert.notEqual(add.key(), second, 'the record after that starts blank')
  })
  test(`${name}: editing keeps one form through saves and refusals`, async () => {
    const desk = register(), edit = desk.open(file, form, { values: { id: 'record-9', ...rest, [id]: 'A1' } })
    const key = edit.key()
    await edit.submit({})
    assert.equal(edit.message(), 'Saved')
    assert.equal(edit.key(), key)
    desk.offline(true)
    await edit.submit({})
    assert.equal(edit.message(), 'Changes not saved')
    assert.equal(edit.key(), key)
    assert.equal(edit.keepsText(), true)
  })
}
