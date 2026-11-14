// Vite plugin: gives the chunks of our own code that only staff pages use
// paths under assets/admin/<rank>/, and moves them out of the static files
// into the Cloudflare Pages worker that serves them to staff only
// (cloudflare/_worker.js, cloudflare/README.md).
//
// A page's rank comes from its routes in src/router/routes.js, as the router
// guard reads them (src/router/index.js): 0 for a public page, 1 for the
// /admin section (友校幹部 and above), 2 with requiresAdmin, 3 with
// requiresSuperAdmin. A page on several routes takes the lowest. A module's
// rank is the lowest rank of any way to reach it from the app's entry, where
// a lazy route import of a page raises it to that page's rank; a chunk's rank
// is the lowest of its modules'. A chunk of only third-party packages stays
// public: anyone can read those, and Pages caches them.
//
// Imports through a barrel (a file of re-exports only, such as lucide's
// index of every icon) count only the names imported, so an icon one staff
// page uses isn't public because the barrel lists it.
//
// A module that public code imports lazily for staff only (the layout's scan
// desk, say) is listed in `lazyModules` with its rank, and counts like a
// staff page there.
//
// The build fails if a chunk would load one ranked above it, other than a
// lazy route page or one of `lazyModules`: a public page could not load its
// own code.
import { copyFile, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

export const STAFF_DIR = 'admin'
const TOP_RANK = 3

// rank the router guard asks for on a route with this (merged) meta
export function routeRank(meta = {}) {
  if (meta.requiresSuperAdmin) return 3
  if (meta.requiresAdmin) return 2
  if (meta.isAdminSection) return 1
  return 0
}

// The module a lazy route component imports: `() => import('pages/X.vue')`
function lazyImportOf(component) {
  if (typeof component !== 'function') return null
  return /import\(\s*['"]([^'"]+)['"]\s*\)/.exec(component.toString())?.[1] || null
}

// Map of absolute page path → rank, for every lazily imported route component
export function pageRanks(routes, srcDir) {
  const ranks = new Map()
  const visit = (list, parentMeta) => {
    for (const route of list || []) {
      const meta = { ...parentMeta, ...(route.meta || {}) }
      for (const component of [route.component, ...Object.values(route.components || {})]) {
        const spec = lazyImportOf(component)
        if (!spec) continue
        const file = path.resolve(srcDir, spec)
        ranks.set(file, Math.min(ranks.get(file) ?? Infinity, routeRank(meta)))
      }
      visit(route.children, meta)
    }
  }
  visit(routes, {})
  return ranks
}

const COMMENTS = /\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm
const NAME = /^[\w$]+$/

// A barrel's exports as Map of name → specifier, or null if `code` does
// anything but re-export. A namespace re-export (`import * as x; export { x }`)
// maps its name to the specifier like any other.
export function barrelExports(code) {
  if (typeof code !== 'string') return null
  const exports = new Map()
  const namespaces = new Map()
  const statement = /(?:import\s*\*\s*as\s+([\w$]+)\s+from\s*["']([^"']+)["']|export\s*\{([^}]*)\}(?:\s*from\s*["']([^"']+)["'])?)\s*;?/gy
  const text = code.replace(COMMENTS, '').trim()
  let at = 0
  while (at < text.length) {
    statement.lastIndex = at
    const match = statement.exec(text)
    if (!match) return null
    at = statement.lastIndex
    while (/\s/.test(text[at] || '')) at++
    const [, namespace, namespaceFrom, list, from] = match
    if (namespace) {
      namespaces.set(namespace, namespaceFrom)
      continue
    }
    for (const binding of list.split(',').map((b) => b.trim()).filter(Boolean)) {
      const [local, exported = local] = binding.split(/\s+as\s+/).map((s) => s.trim())
      if (!NAME.test(local) || !NAME.test(exported)) return null
      const spec = from ?? namespaces.get(local)
      if (!spec) return null
      exports.set(exported, spec)
    }
  }
  return exports.size ? exports : null
}

// What `code` imports from `spec`: a Set of names, or null if it may use
// anything (a namespace or default import, or `export *`).
export function namesImported(code, spec) {
  if (typeof code !== 'string') return null
  const quoted = spec.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const from = `\\s*from\\s*["']${quoted}["']`
  const names = new Set()
  let found = false
  for (const match of code.matchAll(new RegExp(`\\b(import|export)\\s*([^;'"]*?)${from}`, 'g'))) {
    found = true
    const clause = match[2].trim()
    const list = /^(?:type\s+)?\{([^}]*)\}$/.exec(clause)
    if (!list) return null
    for (const binding of list[1].split(',').map((b) => b.trim()).filter(Boolean)) {
      const name = binding.replace(/^type\s+/, '').split(/\s+as\s+/)[0].trim()
      if (!NAME.test(name) || name === 'default') return null
      names.add(name)
    }
  }
  // a bare `import 'spec'` loads it but takes no names
  if (new RegExp(`\\bimport\\s*["']${quoted}["']`).test(code)) found = true
  return found ? names : null
}

// Map of module id → rank over the module graph. `info(id)` gives importedIds
// and dynamicallyImportedIds, as Rollup's getModuleInfo does. `narrowed` maps
// an importer to { barrel id: ids of the barrel's targets it imports }; such
// an import reaches only those targets. `via` records the importer each module
// got its rank from, for importChain().
export function moduleRanks(entries, info, pages, { narrowed = new Map(), via = new Map() } = {}) {
  const ranks = new Map()
  const opened = new Map()
  const queue = []
  let from = null
  const note = (id, rank) => {
    if (rank >= (ranks.get(id) ?? Infinity)) return
    ranks.set(id, rank)
    via.set(id, from)
  }
  const reach = (id, rank) => {
    note(id, rank)
    if ((opened.get(id) ?? Infinity) <= rank) return
    opened.set(id, rank)
    queue.push(id)
  }
  for (const id of entries) reach(id, 0)
  while (queue.length) {
    const id = queue.shift()
    const rank = opened.get(id)
    const module = info(id)
    if (!module) continue
    from = id
    const narrow = narrowed.get(id)
    for (const next of module.importedIds || []) {
      const targets = narrow?.get(next)
      if (!targets) {
        reach(next, rank)
        continue
      }
      note(next, rank)
      for (const target of targets) {
        from = next
        reach(target, rank)
      }
      from = id
    }
    for (const next of module.dynamicallyImportedIds || []) {
      reach(next, pages.has(next) ? Math.max(rank, pages.get(next)) : rank)
    }
  }
  return ranks
}

// how a module was reached at its rank: the entry first, the module last
export function importChain(id, via) {
  const chain = []
  for (let at = id; at && chain.length < 50; at = via.get(at)) chain.unshift(at)
  return chain
}

// a chunk's rank: the lowest of its modules', 0 if any is unknown or the
// chunk holds nothing but third-party packages
export function chunkRank(moduleIds, ranks) {
  if (!moduleIds?.length) return 0
  if (moduleIds.every((id) => id.includes('/node_modules/'))) return 0
  let rank = TOP_RANK
  for (const id of moduleIds) {
    const r = ranks.get(id)
    if (r === undefined || r === Infinity) return 0
    rank = Math.min(rank, r)
  }
  return rank
}

export function staffFileName(fileName, rank) {
  if (!rank) return fileName
  const at = fileName.lastIndexOf('/')
  return at < 0
    ? `${STAFF_DIR}/${rank}/${fileName}`
    : `${fileName.slice(0, at)}/${STAFF_DIR}/${rank}/${fileName.slice(at + 1)}`
}

export function rankOfFile(fileName) {
  return Number(new RegExp(`(?:^|/)${STAFF_DIR}/(\\d)/`).exec(fileName)?.[1] || 0)
}

// Imports a chunk could not make: one of a higher rank, statically, or
// dynamically unless it is a lazy route page of that rank or lower.
// `chunks` are the bundle's chunks (fileName, imports, dynamicImports,
// facadeModuleId).
export function rankViolations(chunks, pages) {
  const byFile = new Map(chunks.map((chunk) => [chunk.fileName, chunk]))
  const problems = []
  for (const chunk of chunks) {
    const rank = rankOfFile(chunk.fileName)
    for (const file of chunk.imports || []) {
      if (rankOfFile(file) > rank) problems.push(`${chunk.fileName} imports ${file}`)
    }
    for (const file of chunk.dynamicImports || []) {
      const target = byFile.get(file)
      const allowed = Math.max(rank, pages.get(target?.facadeModuleId) ?? 0)
      if (rankOfFile(file) > allowed) problems.push(`${chunk.fileName} lazily imports ${file}`)
    }
  }
  return problems
}

// Paths are relative to the project root. routes.js is loaded by Node at build
// time, not bundled into quasar.config.js: its lazy imports must stay
// functions whose source names the page. `lazyModules`: { path: rank }.
export default function staffChunks({
  routesFile = 'src/router/routes.js',
  srcDir = 'src',
  workerFile = 'cloudflare/_worker.js',
  lazyModules = {}
} = {}) {
  let root = process.cwd()
  let pages = new Map()
  let ranks = new Map()
  let via = new Map()
  let outDir = null
  let assetsDir = 'assets'

  return {
    name: 'cksc-staff-chunks',
    apply: 'build',

    configResolved(config) {
      root = config.root
      outDir = path.resolve(root, config.build.outDir)
      assetsDir = config.build.assetsDir
    },

    async buildStart() {
      const url = pathToFileURL(path.resolve(root, routesFile))
      url.searchParams.set('t', String(Date.now()))
      const { default: routes } = await import(url.href)
      pages = pageRanks(routes, path.resolve(root, srcDir))
      for (const [file, rank] of Object.entries(lazyModules)) pages.set(path.resolve(root, file), rank)
      if (![...pages.values()].some((rank) => rank > 0)) {
        this.warn(`no staff pages found in ${routesFile}; every chunk stays public`)
      }
    },

    async buildEnd(error) {
      if (error) return
      const info = (id) => this.getModuleInfo(id)
      const ids = [...this.getModuleIds()]
      const entries = ids.filter((id) => info(id)?.isEntry)

      // importer → { barrel: targets }, for the barrels' importers that name
      // what they import
      const narrowed = new Map()
      for (const barrel of ids) {
        const module = info(barrel)
        if (!module?.importers?.length || !module.importedIds?.length) continue
        const exports = barrelExports(module.code)
        if (!exports) continue

        const targetOf = new Map()
        for (const [name, spec] of exports) {
          const resolved = await this.resolve(spec, barrel)
          if (!resolved || resolved.external) {
            targetOf.clear()
            break
          }
          targetOf.set(name, resolved.id)
        }
        if (!targetOf.size) continue

        for (const importer of module.importers) {
          const code = info(importer)?.code
          const specs = new Set()
          for (const match of (code || '').matchAll(/\bfrom\s*["']([^"']+)["']|\bimport\s*["']([^"']+)["']/g)) {
            specs.add(match[1] ?? match[2])
          }
          let names = null
          for (const spec of specs) {
            if ((await this.resolve(spec, importer))?.id !== barrel) continue
            const these = namesImported(code, spec)
            if (!these) {
              names = null
              break
            }
            names = new Set([...(names || []), ...these])
          }
          if (!names || [...names].some((name) => !targetOf.has(name))) continue
          if (!narrowed.has(importer)) narrowed.set(importer, new Map())
          narrowed.get(importer).set(barrel, [...names].map((name) => targetOf.get(name)))
        }
      }

      via = new Map()
      ranks = moduleRanks(entries, info, pages, { narrowed, via })
    },

    outputOptions(options) {
      const original = options.chunkFileNames ?? `${assetsDir}/[name]-[hash].js`
      return {
        ...options,
        chunkFileNames: (chunk) => {
          const name = typeof original === 'function' ? original(chunk) : original
          return staffFileName(name, chunkRank(chunk.moduleIds, ranks))
        }
      }
    },

    generateBundle(_options, bundle) {
      const chunks = Object.values(bundle).filter((file) => file.type === 'chunk')
      const problems = rankViolations(chunks, pages)
      if (problems.length) {
        this.error(`staff chunks: these imports would fail for some visitors:\n  ${problems.join('\n  ')}`)
      }

      const hidden = chunks.filter((chunk) => rankOfFile(chunk.fileName) > 0)
      const staffPages = [...pages.values()].filter((rank) => rank > 0).length
      console.log(`  ${hidden.length} staff-only chunks under ${assetsDir}/${STAFF_DIR}/ (${staffPages} staff pages)`)

      // `STAFF_CHUNKS_REPORT=1 yarn build`: why each staff page that still
      // ships to everyone does
      if (!process.env.STAFF_CHUNKS_REPORT) return
      const short = (id) => path.relative(root, id.split('?')[0]) || id
      const fileOf = new Map()
      for (const chunk of chunks) for (const id of chunk.moduleIds || []) fileOf.set(id, chunk.fileName)
      // our own modules staff pages use that public pages load too
      const shared = new Map()
      for (const [page, rank] of pages) {
        if (rank === 0) continue
        const seen = new Set([page])
        const queue = [page]
        while (queue.length) {
          const module = this.getModuleInfo(queue.shift())
          for (const next of module?.importedIds || []) {
            if (seen.has(next) || next.includes('/node_modules/')) continue
            seen.add(next)
            queue.push(next)
            const file = fileOf.get(next)
            if (file && rankOfFile(file) === 0 && next.startsWith(path.resolve(root, srcDir))) {
              if (!shared.has(next)) shared.set(next, new Set())
              shared.get(next).add(short(page))
            }
          }
        }
      }
      console.log(`\n  our modules staff pages use that ship to everyone (${shared.size}):`)
      for (const [id, users] of [...shared].sort((a, b) => a[0].localeCompare(b[0]))) {
        if (!id.includes('?')) console.log(`    ${short(id)}  ← ${users.size} staff page(s)`)
      }

      for (const [page, rank] of pages) {
        const file = fileOf.get(page)
        if (rank === 0 || !file || rankOfFile(file) >= rank) continue
        const reached = ranks.get(page) ?? Infinity
        if (reached < rank) {
          console.log(`\n  ${short(page)} (rank ${rank}) is reachable at rank ${reached}:`)
          for (const id of importChain(page, via)) console.log(`    ${short(id)} (rank ${ranks.get(id)})`)
        } else {
          const chunk = chunks.find((c) => c.fileName === file)
          const lower = chunk.moduleIds.filter((id) => (ranks.get(id) ?? 0) < rank).map(short)
          console.log(`\n  ${short(page)} (rank ${rank}) shares ${file} with: ${lower.join(', ')}`)
        }
      }
    },

    async closeBundle() {
      if (!outDir) return

      // the staff chunks leave the static files for the worker's own module
      const staffDir = path.join(outDir, assetsDir, STAFF_DIR)
      const files = {}
      for (const entry of await readdir(staffDir, { recursive: true, withFileTypes: true }).catch(() => [])) {
        if (!entry.isFile()) continue
        const file = path.join(entry.parentPath ?? entry.path, entry.name)
        files['/' + path.relative(outDir, file).split(path.sep).join('/')] = await readFile(file, 'utf8')
      }
      await rm(staffDir, { recursive: true, force: true })

      const workerDir = path.join(outDir, '_worker.js')
      await rm(workerDir, { recursive: true, force: true })
      await mkdir(workerDir)
      await copyFile(path.resolve(root, workerFile), path.join(workerDir, 'index.js'))
      await writeFile(
        path.join(workerDir, 'staffFiles.js'),
        `// staff chunks, from cloudflare/staffChunks.js\nexport default ${JSON.stringify(files)}\n`
      )

      // only these paths run the worker; Pages serves the rest as before
      const routesJson = {
        version: 1,
        include: ['/__session', `/${assetsDir}/${STAFF_DIR}/*`],
        exclude: []
      }
      await writeFile(path.join(outDir, '_routes.json'), JSON.stringify(routesJson, null, 2) + '\n')
    }
  }
}
