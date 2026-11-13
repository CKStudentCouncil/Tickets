// MCP 唯讀連線: the tools the AI reads with. Everything the project holds is
// open to them: every Firestore collection and subcollection, Firebase
// Auth accounts, Cloud Storage, the functions' logs, and the Drive folders
// the functions made (報帳 invoices, 檢舉黃牛 screenshots). None of them
// writes; the function also runs as a read-only service account, so a
// write would be refused by IAM anyway (functions/README.md, MCP).
//
// Each tool is { name, title, description, inputSchema, run(args, ctx) }.
// run returns plain data (sent as JSON text) or { content: [...] } for
// images and files. ctx: { db, auth, bucket(name?), drive, googleToken(),
// projectId }, so tests pass fakes.
import { AggregateField } from 'firebase-admin/firestore'
import {
  OPERATORS, OUTPUT_BUDGET, ToolError, buildFilter, collectionPath, createGrouping, documentPath, encodeValue, fieldPathOf, jsonSize, valueAt
} from './values.js'
import { GUIDE } from './guide.js'

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }

/* ---------- shared pieces ---------- */

const clampInt = (value, fallback, min, max) => {
  const number = Number.isFinite(Number(value)) ? Math.trunc(Number(value)) : fallback
  return Math.min(max, Math.max(min, number))
}

const stringList = (value, name, max = 50) => {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string' || !item)) {
    throw new ToolError(`${name} 必須是字串陣列`)
  }
  if (value.length > max) throw new ToolError(`${name} 最多 ${max} 個`)
  return value
}

const isoOf = (timestamp) => (timestamp?.toDate ? timestamp.toDate().toISOString() : null)

function documentOut(snap) {
  return {
    path: snap.ref.path,
    id: snap.id,
    data: encodeValue(snap.data()),
    update_time: isoOf(snap.updateTime)
  }
}

// As many items as fit the output budget, in order
function fitItems(items, budget = OUTPUT_BUDGET) {
  const kept = []
  let size = 0
  for (const item of items) {
    const itemSize = jsonSize(item)
    if (kept.length && size + itemSize > budget) return { kept, cut: true }
    kept.push(item)
    size += itemSize
  }
  return { kept, cut: false }
}

// A document too big to send whole: its fields and their sizes instead
function oversizedDocument(out) {
  const fields = Object.entries(out.data || {}).map(([name, value]) => ({ field: name, chars: jsonSize(value) }))
  fields.sort((a, b) => b.chars - a.chars)
  return {
    path: out.path,
    exists: true,
    too_large: `這份文件有 ${jsonSize(out.data)} 字元，超過一次能回傳的量；請用 fields 指定要的欄位（巢狀欄位用點）`,
    fields,
    update_time: out.update_time
  }
}

const COLLECTION_PROPS = {
  collection: {
    type: 'string',
    description: '集合路徑，例如 orders、salesArchives/2025/rows、orders/ABC123/history；collection_group 為 true 時只填集合名稱（例如 history）'
  },
  collection_group: {
    type: 'boolean',
    description: 'true = 查所有同名的子集合（collection group），例如所有訂單的 history'
  },
  where: {
    type: ['array', 'object'],
    description:
      '篩選條件。單一條件 {"field":"paid","op":"==","value":true}；陣列 = 全部成立（AND）；' +
      '{"or":[...]} / {"and":[...]} 可巢狀。運算子：' + OPERATORS.join(' ') +
      '。時間值寫 {"$timestamp":"2026-11-05T00:00:00+08:00"}，文件參照寫 {"$ref":"orders/ABC"}，文件 ID 用欄位 __name__'
  }
}

function baseQuery(args, db) {
  let query
  if (args.collection_group) {
    if (typeof args.collection !== 'string' || !/^[^/]+$/.test(args.collection.trim())) {
      throw new ToolError('collection_group 為 true 時，collection 只能是集合名稱（不含 /）')
    }
    query = db.collectionGroup(args.collection.trim())
  } else {
    query = db.collection(collectionPath(args.collection))
  }
  const filter = args.where === undefined ? null : buildFilter(args.where, db)
  return filter ? query.where(filter) : query
}

function withOrder(query, orderBy) {
  if (orderBy === undefined) return query
  const list = Array.isArray(orderBy) ? orderBy : [orderBy]
  for (const item of list) {
    const { field, direction = 'asc' } = typeof item === 'string' ? { field: item } : item || {}
    if (!['asc', 'desc'].includes(direction)) throw new ToolError('direction 只能是 asc 或 desc')
    query = query.orderBy(fieldPathOf(field), direction)
  }
  return query
}

// The top-level fields a set of dotted paths needs, for select()
const topFields = (paths) => [...new Set(paths.filter(Boolean).map((path) => path.split('.')[0]))]

/* ---------- files: images, PDFs and text for the AI ---------- */

const MAX_IMAGE_BYTES = 20 * 1024 * 1024
const MAX_PDF_BYTES = 10 * 1024 * 1024
const MAX_TEXT_BYTES = 200 * 1024
const IMAGE_EDGE = 1568

const isTextType = (type) =>
  /^text\//.test(type) || /(json|csv|xml|javascript|yaml|x-ndjson)/.test(type)

// What a file's bytes are shown as: an image (made smaller), a PDF, text,
// or nothing beyond its metadata
export function fileKind(contentType, size) {
  const type = String(contentType || '').toLowerCase()
  if (type.startsWith('image/') && type !== 'image/svg+xml') return size <= MAX_IMAGE_BYTES ? 'image' : 'too_large'
  if (type === 'application/pdf') return size <= MAX_PDF_BYTES ? 'pdf' : 'too_large'
  if (isTextType(type) || type === 'image/svg+xml') return size <= MAX_TEXT_BYTES ? 'text' : 'too_large'
  return 'other'
}

async function fileContent(meta, kind, download, uri) {
  const head = { type: 'text', text: JSON.stringify(meta, null, 1) }
  if (kind === 'too_large') return { content: [head, { type: 'text', text: '檔案太大，只回傳中繼資料' }] }
  if (kind === 'other') return { content: [head, { type: 'text', text: '這種檔案類型無法直接顯示，只回傳中繼資料' }] }

  const bytes = await download()
  if (kind === 'text') return { content: [head, { type: 'text', text: bytes.toString('utf8') }] }
  if (kind === 'pdf') {
    return {
      content: [head, { type: 'resource', resource: { uri, mimeType: 'application/pdf', blob: bytes.toString('base64') } }]
    }
  }
  // images: no larger than the AI looks at, so the result stays small
  const { default: sharp } = await import('sharp')
  const image = await sharp(bytes, { failOn: 'none' })
    .rotate()
    .resize({ width: IMAGE_EDGE, height: IMAGE_EDGE, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 82 })
    .toBuffer()
  return { content: [head, { type: 'image', data: image.toString('base64'), mimeType: 'image/jpeg' }] }
}

/* ---------- the tools ---------- */

export const TOOLS = [
  {
    name: 'guide',
    title: '資料說明',
    description: '先讀這個：這個系統的資料怎麼放（各集合的用途與欄位）、值的格式（時間、參照）與查詢技巧。',
    inputSchema: { type: 'object', properties: {} },
    run: async () => ({ guide: GUIDE })
  },

  {
    name: 'list_collections',
    title: '列出集合',
    description: '列出 Firestore 根目錄的所有集合，或某份文件底下的子集合。counts 為 true 時順便算每個集合有幾份文件。',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '文件路徑（例如 orders/ABC123）；不填 = 根目錄' },
        counts: { type: 'boolean', description: '是否計算每個集合的文件數' }
      }
    },
    async run(args, { db }) {
      const refs = args.path ? await db.doc(documentPath(args.path)).listCollections() : await db.listCollections()
      const collections = refs.map((ref) => ({ id: ref.id, path: ref.path }))
      if (args.counts) {
        await Promise.all(collections.slice(0, 100).map(async (item, index) => {
          const snap = await refs[index].count().get()
          item.count = snap.data().count
        }))
      }
      collections.sort((a, b) => a.id.localeCompare(b.id))
      return { parent: args.path || '(root)', collections }
    }
  },

  {
    name: 'get_document',
    title: '讀取文件',
    description: '讀一份文件的完整內容（任何路徑，包括子集合裡的），並列出它底下有哪些子集合。很大的文件可用 fields 只拿部分欄位。',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '文件路徑，例如 orders/ABC123、settings/ticketTypes、orders/ABC123/history/xyz' },
        fields: { type: 'array', items: { type: 'string' }, description: '只回傳這些欄位（巢狀用點，例如 items、studentDeclaration.signedAt）' },
        subcollections: { type: 'boolean', description: '是否列出子集合，預設 true' }
      },
      required: ['path']
    },
    async run(args, { db }) {
      const ref = db.doc(documentPath(args.path))
      const fields = stringList(args.fields, 'fields')
      const [snap, subs] = await Promise.all([
        fields.length ? db.getAll(ref, { fieldMask: fields }).then(([item]) => item) : ref.get(),
        args.subcollections === false ? null : ref.listCollections()
      ])
      const out = snap.exists ? { exists: true, ...documentOut(snap) } : { path: ref.path, exists: false }
      if (snap.exists) out.create_time = isoOf(snap.createTime)
      if (subs) out.subcollections = subs.map((item) => item.id)
      return jsonSize(out) > OUTPUT_BUDGET ? { ...oversizedDocument(out), subcollections: out.subcollections } : out
    }
  },

  {
    name: 'get_documents',
    title: '讀取多份文件',
    description: '一次讀很多份文件（最多 300 份，可跨不同集合），適合把訂單、取消紀錄、黃牛紀錄等串在一起看。',
    inputSchema: {
      type: 'object',
      properties: {
        paths: { type: 'array', items: { type: 'string' }, description: '文件路徑陣列' },
        fields: { type: 'array', items: { type: 'string' }, description: '只回傳這些欄位' }
      },
      required: ['paths']
    },
    async run(args, { db }) {
      const paths = stringList(args.paths, 'paths', 300)
      if (!paths.length) throw new ToolError('paths 不能是空的')
      const fields = stringList(args.fields, 'fields')
      const refs = paths.map((path) => db.doc(documentPath(path)))
      const snaps = await db.getAll(...refs, ...(fields.length ? [{ fieldMask: fields }] : []))
      const docs = snaps.map((snap) => (snap.exists ? documentOut(snap) : { path: snap.ref.path, exists: false }))
      const { kept, cut } = fitItems(docs)
      return {
        docs: kept,
        ...(cut ? { omitted_paths: docs.slice(kept.length).map((doc) => doc.path), note: '超過一次能回傳的量，其餘路徑請再呼叫一次，或用 fields 縮小' } : {})
      }
    }
  },

  {
    name: 'query',
    title: '查詢',
    description:
      'Firestore 查詢：任意條件（AND/OR 巢狀）、排序、select 指定欄位、collection group、分頁。' +
      '回傳 next_cursor 時，把它放進 start_after 再呼叫一次就能拿下一頁，所有資料都能翻完。' +
      '需要複合索引時，錯誤訊息會附上建立索引的連結；那時也可以改用 scan 或 group_by（它們不需要索引）。',
    inputSchema: {
      type: 'object',
      properties: {
        ...COLLECTION_PROPS,
        order_by: {
          type: ['array', 'object', 'string'],
          description: '排序：欄位名稱，或 [{"field":"createdAt","direction":"desc"}]'
        },
        limit: { type: 'integer', description: '最多幾份，預設 50，上限 1000（回傳量太大時會提早截斷並給 next_cursor）' },
        start_after: { type: 'string', description: '上一頁的 next_cursor（一份文件的路徑）' },
        offset: { type: 'integer', description: '略過前幾份' },
        fields: { type: 'array', items: { type: 'string' }, description: '只回傳這些欄位（select）' }
      },
      required: ['collection']
    },
    async run(args, { db }) {
      const limit = clampInt(args.limit, 50, 1, 1000)
      let query = withOrder(baseQuery(args, db), args.order_by)
      const fields = stringList(args.fields, 'fields')
      if (fields.length) query = query.select(...fields)
      if (args.start_after) {
        const cursor = await db.doc(documentPath(args.start_after)).get()
        if (!cursor.exists) throw new ToolError('start_after 指向的文件不存在')
        query = query.startAfter(cursor)
      }
      if (args.offset) query = query.offset(clampInt(args.offset, 0, 0, 100_000))
      const snap = await query.limit(limit).get()
      const docs = snap.docs.map(documentOut)
      const { kept, cut } = fitItems(docs)
      const more = cut || snap.size === limit
      return {
        returned: kept.length,
        docs: kept,
        ...(more && kept.length ? { next_cursor: kept.at(-1).path } : {}),
        ...(cut ? { note: '回傳量太大，已在這裡截斷；用 next_cursor 繼續，或用 fields 只拿需要的欄位' } : {})
      }
    }
  },

  {
    name: 'aggregate',
    title: '計數與加總',
    description: '在伺服器上算符合條件的文件數（count）、欄位加總（sum）與平均（avg），不必讀出每份文件。最多 5 項。',
    inputSchema: {
      type: 'object',
      properties: {
        ...COLLECTION_PROPS,
        sum: { type: 'array', items: { type: 'string' }, description: '要加總的數字欄位，例如 finalTotal' },
        avg: { type: 'array', items: { type: 'string' }, description: '要平均的數字欄位' }
      },
      required: ['collection']
    },
    async run(args, { db }) {
      const sum = stringList(args.sum, 'sum')
      const avg = stringList(args.avg, 'avg')
      if (sum.length + avg.length > 4) throw new ToolError('sum 加 avg 最多 4 個（連同 count 共 5 項）')
      const spec = { count: AggregateField.count() }
      sum.forEach((field, index) => { spec[`sum${index}`] = AggregateField.sum(field) })
      avg.forEach((field, index) => { spec[`avg${index}`] = AggregateField.average(field) })
      const data = (await baseQuery(args, db).aggregate(spec).get()).data()
      return {
        count: data.count,
        ...(sum.length ? { sum: Object.fromEntries(sum.map((field, index) => [field, data[`sum${index}`]])) } : {}),
        ...(avg.length ? { avg: Object.fromEntries(avg.map((field, index) => [field, data[`avg${index}`]])) } : {})
      }
    }
  },

  {
    name: 'group_by',
    title: '分組統計',
    description:
      '把符合條件的文件依欄位分組，算每組的數量、加總與最小／最大值（例如各校各票種的張數和金額、每天的訂單數）。' +
      'unwind 把陣列欄位的每個元素當成一列（訂單的 items：一張訂單的每個票種各算一列）；time_bucket 依台灣時間的日／時／週／月分組。' +
      '會逐份讀取文件（每份算一次讀取），不需要索引。',
    inputSchema: {
      type: 'object',
      properties: {
        ...COLLECTION_PROPS,
        group_by: { type: 'array', items: { type: 'string' }, description: '分組的欄位，例如 ["school","items.name"]' },
        unwind: { type: 'string', description: '展開的陣列欄位，例如 items' },
        time_bucket: {
          type: 'object',
          properties: {
            field: { type: 'string', description: '時間欄位，例如 createdAt' },
            unit: { type: 'string', enum: ['hour', 'day', 'week', 'month'] }
          },
          description: '依時間分組（台灣時間）'
        },
        sum: { type: 'array', items: { type: 'string' }, description: '每組要加總的數字欄位，例如 ["finalTotal"] 或展開後的 ["items.quantity"]' },
        min_max: { type: 'array', items: { type: 'string' }, description: '每組要找最小／最大值的欄位，例如 createdAt' },
        sort: { type: 'string', description: 'count（預設，數量多的在前）、group（依分組值），或 sum 裡的一個欄位' },
        limit: { type: 'integer', description: '最多回傳幾組，預設 200' },
        max_docs: { type: 'integer', description: '最多讀幾份文件，預設 20000，上限 200000' }
      },
      required: ['collection']
    },
    async run(args, { db }) {
      const groupBy = stringList(args.group_by, 'group_by')
      const sum = stringList(args.sum, 'sum')
      const minMax = stringList(args.min_max, 'min_max')
      const bucket = args.time_bucket?.field ? { field: args.time_bucket.field, unit: args.time_bucket.unit || 'day' } : null
      const maxDocs = clampInt(args.max_docs, 20_000, 1, 200_000)
      const fields = topFields([...groupBy, ...sum, ...minMax, args.unwind, bucket?.field])
      const grouping = createGrouping({ groupBy, sum, minMax, unwind: args.unwind || '', bucket })

      let docs = 0
      for await (const snap of baseQuery(args, db).select(...fields).limit(maxDocs).stream()) {
        docs += 1
        grouping.add(encodeValue(snap.data()))
      }
      const result = grouping.result(clampInt(args.limit, 200, 1, 2000), args.sort || 'count')
      const { kept, cut } = fitItems(result.groups)
      return {
        docs_read: docs,
        ...(docs === maxDocs ? { stopped_at_max_docs: true } : {}),
        rows: result.rows,
        group_count: result.groupCount,
        groups: kept,
        ...(cut || result.truncatedGroups ? { note: `只列出前 ${kept.length} 組；用 limit 或更多 where 條件縮小` } : {})
      }
    }
  },

  {
    name: 'scan',
    title: '全文搜尋',
    description:
      '逐份讀取集合裡的文件，找出內容含有某段文字的（不分大小寫；忽略空白與連字號，所以電話 0912-345-678 和 0912345678 都找得到）。' +
      '適合 Firestore 做不到的部分比對：名字、Email 的一部分、備註裡的字。也可以只比對指定欄位。',
    inputSchema: {
      type: 'object',
      properties: {
        ...COLLECTION_PROPS,
        text: { type: 'string', description: '要找的文字' },
        in_fields: { type: 'array', items: { type: 'string' }, description: '只在這些欄位裡找（預設整份文件）' },
        fields: { type: 'array', items: { type: 'string' }, description: '找到的文件只回傳這些欄位（預設全部）' },
        limit: { type: 'integer', description: '最多回傳幾份，預設 50' },
        max_docs: { type: 'integer', description: '最多讀幾份文件，預設 20000，上限 200000' }
      },
      required: ['collection', 'text']
    },
    async run(args, { db }) {
      const loose = (value) => String(value).normalize('NFKC').toLowerCase().replace(/[\s\-‐‑–—]/g, '')
      const needle = loose(args.text || '')
      if (!needle) throw new ToolError('text 不能是空的')
      const inFields = stringList(args.in_fields, 'in_fields')
      const fields = stringList(args.fields, 'fields')
      const limit = clampInt(args.limit, 50, 1, 500)
      const maxDocs = clampInt(args.max_docs, 20_000, 1, 200_000)

      const found = []
      let docs = 0
      for await (const snap of baseQuery(args, db).limit(maxDocs).stream()) {
        docs += 1
        const data = encodeValue(snap.data())
        const haystack = inFields.length ? inFields.map((field) => JSON.stringify(valueAt(data, field) ?? '')).join(' ') : JSON.stringify(data)
        if (!loose(haystack).includes(needle)) continue
        const shown = fields.length ? Object.fromEntries(fields.map((field) => [field, valueAt(data, field) ?? null])) : data
        found.push({ path: snap.ref.path, id: snap.id, data: shown })
        if (found.length >= limit) break
      }
      const { kept, cut } = fitItems(found)
      return {
        docs_read: docs,
        matched: kept.length,
        docs: kept,
        ...(found.length >= limit || cut ? { note: '可能還有更多符合的文件；加大 limit、加 where 條件，或用 fields 縮小回傳' } : {}),
        ...(docs === maxDocs ? { stopped_at_max_docs: true } : {})
      }
    }
  },

  {
    name: 'auth_user',
    title: '查詢登入帳號',
    description: '查 Firebase Authentication 的帳號：建立與最後登入時間、是否停用、登入方式、自訂 claims。用 uid、email 或電話其一。',
    inputSchema: {
      type: 'object',
      properties: {
        uid: { type: 'string' },
        email: { type: 'string' },
        phone: { type: 'string', description: 'E.164 格式，例如 +886912345678' }
      }
    },
    async run(args, { auth }) {
      try {
        const user = args.uid
          ? await auth.getUser(args.uid)
          : args.email
            ? await auth.getUserByEmail(args.email)
            : args.phone
              ? await auth.getUserByPhoneNumber(args.phone)
              : null
        if (!user) throw new ToolError('請給 uid、email 或 phone')
        return userOut(user, true)
      } catch (error) {
        if (error?.code === 'auth/user-not-found') return { found: false }
        throw error
      }
    }
  },

  {
    name: 'auth_list_users',
    title: '列出登入帳號',
    description: '依序列出所有 Firebase Authentication 帳號（每頁最多 1000 個），用 next_page_token 翻頁。',
    inputSchema: {
      type: 'object',
      properties: {
        page_token: { type: 'string' },
        max: { type: 'integer', description: '每頁幾個，預設 200' }
      }
    },
    async run(args, { auth }) {
      const page = await auth.listUsers(clampInt(args.max, 200, 1, 1000), args.page_token || undefined)
      const users = page.users.map((user) => userOut(user, false))
      const { kept, cut } = fitItems(users)
      return {
        users: kept,
        ...(cut ? { note: `回傳量太大，只列出 ${kept.length} 個；請把 max 調小再翻頁` } : {}),
        ...(page.pageToken && !cut ? { next_page_token: page.pageToken } : {})
      }
    }
  },

  {
    name: 'storage_list',
    title: '列出儲存空間檔案',
    description: '列出 Cloud Storage 的檔案與資料夾（例如表演者照片）。prefix 指定資料夾，例如 lineup/。',
    inputSchema: {
      type: 'object',
      properties: {
        prefix: { type: 'string', description: '資料夾或檔名開頭，例如 lineup/' },
        bucket: { type: 'string', description: '不填 = 專案預設的 bucket' },
        page_token: { type: 'string' },
        max: { type: 'integer', description: '每頁幾個，預設 200，上限 1000' }
      }
    },
    async run(args, { bucket }) {
      const [files, next, response] = await bucket(args.bucket).getFiles({
        prefix: args.prefix || '',
        delimiter: '/',
        maxResults: clampInt(args.max, 200, 1, 1000),
        pageToken: args.page_token || undefined,
        autoPaginate: false
      })
      return {
        folders: response?.prefixes || [],
        files: files.map((file) => ({
          name: file.name,
          size: Number(file.metadata.size),
          contentType: file.metadata.contentType || null,
          updated: file.metadata.updated || null
        })),
        ...(next?.pageToken ? { next_page_token: next.pageToken } : {})
      }
    }
  },

  {
    name: 'storage_read',
    title: '讀取儲存空間檔案',
    description: '讀一個 Cloud Storage 檔案：圖片直接給你看（縮到 1568px 內），PDF 和文字檔給內容，其他類型只給中繼資料。',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '檔案名稱（完整路徑），例如 lineup/abc.webp' },
        bucket: { type: 'string' }
      },
      required: ['path']
    },
    async run(args, { bucket }) {
      if (typeof args.path !== 'string' || !args.path) throw new ToolError('path 必須是檔案名稱')
      const file = bucket(args.bucket).file(args.path)
      const [metadata] = await file.getMetadata()
      const meta = {
        name: metadata.name,
        bucket: metadata.bucket,
        size: Number(metadata.size),
        contentType: metadata.contentType || null,
        created: metadata.timeCreated || null,
        updated: metadata.updated || null,
        metadata: metadata.metadata || {}
      }
      const kind = fileKind(meta.contentType, meta.size)
      return fileContent(meta, kind, async () => (await file.download())[0], `gs://${metadata.bucket}/${metadata.name}`)
    }
  },

  {
    name: 'drive_list',
    title: '列出雲端硬碟檔案',
    description:
      '列出班聯會 Google 雲端硬碟裡由系統建立的資料夾與檔案（報帳發票、檢舉黃牛截圖；系統只看得到自己建立的）。' +
      '不填任何條件 = 最近修改的檔案。資料夾 ID 記在 reimbursementFolders/{年} 等文件，檔案 ID 記在報帳與檢舉文件裡。',
    inputSchema: {
      type: 'object',
      properties: {
        folder_id: { type: 'string', description: '只列這個資料夾裡的' },
        name_contains: { type: 'string', description: '檔名含有這段文字' },
        query: { type: 'string', description: 'Drive 的查詢語法（q），會再和上面的條件 AND 起來' },
        include_trashed: { type: 'boolean', description: '包含垃圾桶裡的（撤回或刪除的報帳、檢舉）' },
        page_token: { type: 'string' },
        max: { type: 'integer', description: '每頁幾個，預設 100，上限 1000' }
      }
    },
    async run(args, { drive }) {
      const quote = (value) => `'${String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`
      const parts = []
      if (args.folder_id) parts.push(`${quote(args.folder_id)} in parents`)
      if (args.name_contains) parts.push(`name contains ${quote(args.name_contains)}`)
      if (!args.include_trashed) parts.push('trashed = false')
      if (args.query) parts.push(`(${args.query})`)
      const page = await drive.listFiles({
        q: parts.join(' and '),
        pageSize: clampInt(args.max, 100, 1, 1000),
        pageToken: args.page_token || ''
      })
      return { files: page.files || [], ...(page.nextPageToken ? { next_page_token: page.nextPageToken } : {}) }
    }
  },

  {
    name: 'drive_read',
    title: '讀取雲端硬碟檔案',
    description: '讀一個雲端硬碟檔案（例如報帳發票、檢舉截圖）：圖片直接給你看，PDF 給內容，其他只給中繼資料。',
    inputSchema: {
      type: 'object',
      properties: { file_id: { type: 'string', description: '檔案 ID（報帳的 invoices[].fileId、檢舉的 photos[].fileId 等）' } },
      required: ['file_id']
    },
    async run(args, { drive }) {
      if (typeof args.file_id !== 'string' || !args.file_id) throw new ToolError('file_id 必須是檔案 ID')
      const meta = await drive.fileMetadata(args.file_id)
      const size = Number(meta.size || 0)
      const kind = String(meta.mimeType || '').startsWith('application/vnd.google-apps.') ? 'other' : fileKind(meta.mimeType, size)
      const max = kind === 'pdf' ? MAX_PDF_BYTES : kind === 'text' ? MAX_TEXT_BYTES : MAX_IMAGE_BYTES
      return fileContent(meta, kind, () => drive.downloadFile(args.file_id, max), `https://drive.google.com/file/d/${meta.id}/view`)
    }
  },

  {
    name: 'function_logs',
    title: '查看後端紀錄',
    description:
      '讀 Cloud Functions 的執行紀錄（Cloud Logging），新的在前：寄信失敗、結帳錯誤、例外狀況等。' +
      '可依函式名稱（例如 createOrder、processMailQueue）、嚴重度、時間與文字篩選，也可直接寫 Logging 查詢語法。',
    inputSchema: {
      type: 'object',
      properties: {
        function: { type: 'string', description: '函式名稱，例如 processMailQueue' },
        severity: { type: 'string', enum: ['DEBUG', 'INFO', 'NOTICE', 'WARNING', 'ERROR', 'CRITICAL'], description: '這個嚴重度以上' },
        since: { type: 'string', description: 'ISO 時間或往前多久（例如 30m、6h、3d），預設 24h' },
        until: { type: 'string', description: 'ISO 時間' },
        text: { type: 'string', description: '紀錄內容含有這段文字' },
        filter: { type: 'string', description: 'Cloud Logging 查詢語法，會和上面的條件 AND 起來' },
        limit: { type: 'integer', description: '最多幾筆，預設 50，上限 500' },
        page_token: { type: 'string' }
      }
    },
    async run(args, { googleToken, projectId }) {
      const body = {
        resourceNames: [`projects/${projectId}`],
        filter: logFilter(args),
        orderBy: 'timestamp desc',
        pageSize: clampInt(args.limit, 50, 1, 500),
        ...(args.page_token ? { pageToken: args.page_token } : {})
      }
      const response = await fetch('https://logging.googleapis.com/v2/entries:list', {
        method: 'POST',
        headers: { Authorization: `Bearer ${await googleToken()}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(30_000)
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new ToolError(`Cloud Logging ${response.status}: ${data.error?.message || ''}`)
      const entries = (data.entries || []).map(logEntryOut)
      const { kept, cut } = fitItems(entries)
      return {
        filter: body.filter,
        entries: kept,
        ...(data.nextPageToken && !cut ? { next_page_token: data.nextPageToken } : {}),
        ...(cut ? { note: `回傳量太大，只列出 ${kept.length} 筆；把 limit 調小或加條件` } : {})
      }
    }
  }
]

export const TOOL_MAP = new Map(TOOLS.map((tool) => [tool.name, tool]))

// What tools/list sends
export const toolList = () =>
  TOOLS.map(({ name, title, description, inputSchema }) => ({ name, title, description, inputSchema, annotations: { title, ...READ_ONLY } }))

/* ---------- Auth and logs ---------- */

function userOut(user, full) {
  const out = {
    uid: user.uid,
    email: user.email || null,
    emailVerified: user.emailVerified,
    displayName: user.displayName || null,
    phoneNumber: user.phoneNumber || null,
    disabled: user.disabled,
    providers: (user.providerData || []).map((provider) => provider.providerId),
    created: user.metadata?.creationTime || null,
    lastSignIn: user.metadata?.lastSignInTime || null
  }
  if (full) {
    out.lastRefresh = user.metadata?.lastRefreshTime || null
    out.photoURL = user.photoURL || null
    out.customClaims = user.customClaims || {}
    out.tokensValidAfter = user.tokensValidAfterTime || null
    out.providerData = (user.providerData || []).map((provider) => ({
      providerId: provider.providerId,
      uid: provider.uid,
      email: provider.email || null,
      displayName: provider.displayName || null
    }))
  }
  return out
}

const quoteLog = (value) => `"${String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`

// "6h" → 6 hours ago; an ISO time as it is
export function sinceTime(value, now = Date.now()) {
  if (!value) return new Date(now - 24 * 60 * 60 * 1000).toISOString()
  const relative = /^(\d+)\s*([mhd])$/i.exec(String(value).trim())
  if (relative) {
    const unit = { m: 60_000, h: 3_600_000, d: 86_400_000 }[relative[2].toLowerCase()]
    return new Date(now - Number(relative[1]) * unit).toISOString()
  }
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) throw new ToolError(`無法解讀的時間 ${JSON.stringify(value)}`)
  return date.toISOString()
}

export function logFilter(args, now = Date.now()) {
  const parts = []
  if (args.function) {
    const name = String(args.function)
    parts.push(`(resource.labels.function_name=${quoteLog(name)} OR resource.labels.service_name=${quoteLog(name.toLowerCase())})`)
  } else {
    parts.push('resource.type=("cloud_function" OR "cloud_run_revision")')
  }
  if (args.severity) parts.push(`severity>=${String(args.severity).toUpperCase().replace(/[^A-Z]/g, '')}`)
  parts.push(`timestamp>=${quoteLog(sinceTime(args.since, now))}`)
  if (args.until) parts.push(`timestamp<=${quoteLog(sinceTime(args.until, now))}`)
  if (args.text) parts.push(quoteLog(args.text))
  if (args.filter) parts.push(`(${args.filter})`)
  return parts.join(' AND ')
}

const cut = (text, max = 4000) => (text.length > max ? `${text.slice(0, max)}…（截斷，共 ${text.length} 字）` : text)

function logEntryOut(entry) {
  const message = entry.textPayload ?? entry.jsonPayload ?? entry.protoPayload?.status ?? entry.httpRequest ?? null
  return {
    timestamp: entry.timestamp,
    severity: entry.severity || 'DEFAULT',
    function: entry.resource?.labels?.function_name || entry.resource?.labels?.service_name || null,
    message: typeof message === 'string' ? cut(message) : message && cut(JSON.stringify(message)),
    ...(entry.labels?.execution_id ? { execution_id: entry.labels.execution_id } : {}),
    ...(entry.trace ? { trace: entry.trace } : {})
  }
}

