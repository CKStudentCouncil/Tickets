// The build plugin that puts staff-only chunks under assets/admin/<rank>/
// (cloudflare/staffChunks.js).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import {
  barrelExports,
  chunkRank,
  moduleRanks,
  namesImported,
  pageRanks,
  rankOfFile,
  rankViolations,
  routeRank,
  staffFileName
} from '../cloudflare/staffChunks.js'
import routes from '../src/router/routes.js'

const SRC = '/app/src'
const page = (name) => path.join(SRC, 'pages', `${name}.vue`)

test('routes rank as the router guard checks them', () => {
  assert.equal(routeRank({}), 0)
  assert.equal(routeRank({ isAdminSection: true }), 1)
  assert.equal(routeRank({ isAdminSection: true, requiresAdmin: true }), 2)
  assert.equal(routeRank({ isAdminSection: true, requiresSuperAdmin: true }), 3)
})

test('the real routes give the staff pages their ranks, and shared pages stay public', () => {
  const ranks = pageRanks(routes, SRC)
  assert.equal(ranks.get(page('HomePage')), 0)
  assert.equal(ranks.get(page('AdminPage')), 1)
  assert.equal(ranks.get(page('ScanPage')), 1)
  assert.equal(ranks.get(page('SellerAdminPage')), 2)
  assert.equal(ranks.get(page('ManagementPage')), 3)
  assert.equal(ranks.get(page('AnalyticsPage')), 3)
  assert.equal(ranks.get(page('OrderDetailPage')), 0)
  assert.equal(ranks.get(page('AdminOrderDetailPage')), 1)
  assert.equal(ranks.get(path.join(SRC, 'layouts', 'MainLayout.vue')), 0)
})

// a small module graph: entry → router (lazy pages) → shared modules
function graph(edges) {
  return (id) => edges[id] && { importedIds: edges[id].imports || [], dynamicallyImportedIds: edges[id].lazy || [] }
}

test('a module takes the lowest rank of any way to reach it', () => {
  const pages = new Map([
    ['home', 0],
    ['admin', 1],
    ['super', 3]
  ])
  const info = graph({
    entry: { imports: ['router'] },
    router: { lazy: ['home', 'admin', 'super'] },
    home: { imports: ['shared'] },
    admin: { imports: ['shared', 'staffOnly', 'excel'] },
    super: { imports: ['staffOnly', 'superOnly'], lazy: ['excel'] },
    excel: {}
  })
  const ranks = moduleRanks(['entry'], info, pages)
  assert.equal(ranks.get('home'), 0)
  assert.equal(ranks.get('shared'), 0)
  assert.equal(ranks.get('admin'), 1)
  assert.equal(ranks.get('staffOnly'), 1)
  assert.equal(ranks.get('excel'), 1)
  assert.equal(ranks.get('super'), 3)
  assert.equal(ranks.get('superOnly'), 3)
})

test('imports through a barrel reach only the names imported', () => {
  const pages = new Map([['admin', 1]])
  const info = graph({
    entry: { imports: ['layout'], lazy: ['admin'] },
    layout: { imports: ['icons'] },
    admin: { imports: ['icons'] },
    icons: { imports: ['menu', 'chart'] }
  })
  const narrowed = new Map([
    ['layout', new Map([['icons', ['menu']]])],
    ['admin', new Map([['icons', ['menu', 'chart']]])]
  ])
  const ranks = moduleRanks(['entry'], info, pages, { narrowed })
  assert.equal(ranks.get('menu'), 0)
  assert.equal(ranks.get('chart'), 1)
  // without narrowing, the barrel makes every icon public
  assert.equal(moduleRanks(['entry'], info, pages).get('chart'), 0)
})

test('a barrel is a file of re-exports only', () => {
  const lucide = `/** @license */
import * as index from './icons/index.js';
export { index as icons };
export { default as Menu, default as MenuIcon, default as LucideMenu } from './icons/menu.js';
export { default as ChartBar } from './icons/chart-bar.js';
export { default as createLucideIcon } from './createLucideIcon.js';`
  const exports = barrelExports(lucide)
  assert.equal(exports.get('Menu'), './icons/menu.js')
  assert.equal(exports.get('LucideMenu'), './icons/menu.js')
  assert.equal(exports.get('ChartBar'), './icons/chart-bar.js')
  assert.equal(exports.get('icons'), './icons/index.js')

  assert.equal(barrelExports(`export { a } from './a.js'; console.log('side effect')`), null)
  assert.equal(barrelExports(`export * from './a.js'`), null)
  assert.equal(barrelExports(`const x = 1; export { x }`), null)
  assert.equal(barrelExports(''), null)
  assert.equal(barrelExports(null), null)
})

test('names imported from a module, or null when it may be anything', () => {
  const code = `import { Menu, ChartBar as Chart } from "lucide-vue-next";
import {
  Search,
  type IconProps
} from 'lucide-vue-next'
import { ref } from 'vue'`
  assert.deepEqual([...namesImported(code, 'lucide-vue-next')].sort(), ['ChartBar', 'IconProps', 'Menu', 'Search'])
  assert.deepEqual([...namesImported(`export { Menu } from 'lucide-vue-next'`, 'lucide-vue-next')], ['Menu'])
  assert.equal(namesImported(`import * as icons from 'lucide-vue-next'`, 'lucide-vue-next'), null)
  assert.equal(namesImported(`import Lucide from 'lucide-vue-next'`, 'lucide-vue-next'), null)
  assert.equal(namesImported(`import Lucide, { Menu } from 'lucide-vue-next'`, 'lucide-vue-next'), null)
  assert.equal(namesImported(`export * from 'lucide-vue-next'`, 'lucide-vue-next'), null)
  assert.equal(namesImported(`import { default as X } from 'lucide-vue-next'`, 'lucide-vue-next'), null)
  assert.equal(namesImported(`import { ref } from 'vue'`, 'lucide-vue-next'), null)
  assert.deepEqual([...namesImported(`import 'lucide-vue-next'`, 'lucide-vue-next')], [])
})

test('a chunk takes the lowest rank of its modules, and is public if any is unknown', () => {
  const ranks = new Map([
    ['a', 1],
    ['b', 3],
    ['c', 0]
  ])
  assert.equal(chunkRank(['a', 'b'], ranks), 1)
  assert.equal(chunkRank(['b'], ranks), 3)
  assert.equal(chunkRank(['b', 'c'], ranks), 0)
  assert.equal(chunkRank(['b', 'unknown'], ranks), 0)
  assert.equal(chunkRank([], ranks), 0)
})

test('staff chunks go under admin/<rank>/', () => {
  assert.equal(staffFileName('assets/AdminPage-x.js', 0), 'assets/AdminPage-x.js')
  assert.equal(staffFileName('assets/AdminPage-x.js', 1), 'assets/admin/1/AdminPage-x.js')
  assert.equal(staffFileName('Page.js', 3), 'admin/3/Page.js')
  assert.equal(rankOfFile('assets/admin/2/X.js'), 2)
  assert.equal(rankOfFile('assets/X.js'), 0)
})

test('the build refuses chunks that would load code ranked above them', () => {
  const pages = new Map([
    ['/p/Admin.vue', 1],
    ['/p/Super.vue', 3]
  ])
  const ok = [
    { fileName: 'assets/index.js', imports: ['assets/vue.js'], dynamicImports: ['assets/admin/1/Admin.js'] },
    { fileName: 'assets/admin/1/Admin.js', facadeModuleId: '/p/Admin.vue', imports: ['assets/vue.js', 'assets/admin/1/rows.js'], dynamicImports: ['assets/admin/3/Super.js', 'assets/admin/1/excel.js'] },
    { fileName: 'assets/admin/1/rows.js', imports: [] },
    { fileName: 'assets/admin/1/excel.js', imports: [] },
    { fileName: 'assets/admin/3/Super.js', facadeModuleId: '/p/Super.vue', imports: ['assets/admin/1/rows.js'] },
    { fileName: 'assets/vue.js', imports: [] }
  ]
  assert.deepEqual(rankViolations(ok, pages), [])

  const bad = [
    { fileName: 'assets/index.js', imports: ['assets/admin/1/rows.js'], dynamicImports: ['assets/admin/1/excel.js'] },
    { fileName: 'assets/admin/1/rows.js', imports: [] },
    { fileName: 'assets/admin/1/excel.js', imports: [] }
  ]
  assert.equal(rankViolations(bad, pages).length, 2)
})
