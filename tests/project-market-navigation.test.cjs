// Run from repository root: node --test tests/project-market-navigation.test.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');
const fileName = 'features/storefront/screens/ProjectsPage.tsx';
const { outputText, diagnostics } = ts.transpileModule(require('node:fs').readFileSync(fileName, 'utf8'), {
  fileName, reportDiagnostics: true,
  compilerOptions: { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
});
assert.deepEqual(diagnostics, []);

async function gallery(markets, market) {
  const projects = markets.map((value, i) => ({ market: value, slug: `work-${i}` }));
  const modules = {
    'react/jsx-runtime': require('react/jsx-runtime'), '../components/PublicShell': { PublicShell: 'div' },
    '../components/ProjectCard': { ProjectCard: 'article' }, '../components/ui': { Pill: 'a', Track: 'div', Empty: 'aside' },
    '../data': { getPublicConstructionSite: async () => ({ projects }) },
  };
  const exports = {};
  Function('exports', 'require', outputText)(exports, key => modules[key]);
  const cards = [], links = [];
  function visit(node) {
    if (Array.isArray(node)) return node.forEach(visit);
    if (!node?.props) return;
    if (node.props.project) cards.push(node.props.project.slug);
    if (node.type === 'a') links.push([node.props.href, node.props.current]);
    visit(node.props.children);
  }
  visit(await exports.ProjectsPage({ searchParams: Promise.resolve({ market }) }));
  return { cards, links };
}

test('a single named market alongside unclassified projects is a useful filter', async () => {
  const view = await gallery(['Office', '', 'Office']);
  assert.deepEqual(view.links, [['/projects', true], ['/projects?market=Office', false]]);
  assert.deepEqual(view.cards, ['work-0', 'work-1', 'work-2']);
});
test('a bookmarked market still offers All after the last other named market disappears', async () => {
  const view = await gallery(['Office', '', 'Office'], 'Office');
  assert.deepEqual(view.cards, ['work-0', 'work-2']);
  assert.deepEqual(view.links, [['/projects', false], ['/projects?market=Office', true]]);
});
test('market links round trip reserved characters without dropping unnamed projects on reset', async () => {
  const markets = ['', 'Café & retail/1+2'];
  const { links } = await gallery(markets);
  assert.equal(links[1]?.[0], '/projects?market=Caf%C3%A9%20%26%20retail%2F1%2B2');
  const follow = href => gallery(markets, new URL(href, 'https://example.org').searchParams.get('market'));
  const selected = await follow(links[1][0]);
  assert.deepEqual(selected.cards, ['work-1']);
  assert.deepEqual((await follow(selected.links[0][0])).cards, ['work-0', 'work-1']);
});
test('no redundant navigation when every project belongs to the same market or none', async () => {
  for (const markets of [[], [''], ['', ''], ['Office'], ['Office', 'Office']]) {
    assert.deepEqual((await gallery(markets)).links, []);
  }
});
test('multiple named markets remain ordered and unique, with the first requested value active', async () => {
  const view = await gallery(['Retail', 'Office', 'Retail', ''], ['Office', 'Retail']);
  assert.deepEqual(view.cards, ['work-1']);
  assert.deepEqual(view.links, [['/projects', false], ['/projects?market=Retail', false], ['/projects?market=Office', true]]);
});
test('unknown market falls back to All without losing projects', async () => {
  const view = await gallery(['Retail', 'Office', ''], 'Removed');
  assert.equal(view.cards.length, 3); assert.deepEqual(view.links[0], ['/projects', true]);
});
