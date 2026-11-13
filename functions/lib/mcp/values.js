// MCP 唯讀連線: Firestore values to JSON for the AI and back, paths,
// query filters and grouping. Values JSON cannot carry are tagged, the same
// way out and in, so a value read can be put straight into a filter:
//   {"$timestamp": "2026-11-05T04:03:00.000Z"}   Timestamp (UTC)
//   {"$ref": "orders/ABC"}                        DocumentReference
//   {"$geo": {"latitude": 25, "longitude": 121}} GeoPoint
//   {"$bytes": "<base64>"}                        Bytes
// Only Firestore's classes are imported (no initialised app), so tests run
// without credentials.
import { DocumentReference, FieldPath, Filter, GeoPoint, Timestamp } from 'firebase-admin/firestore'

const MAX_BYTES_SHOWN = 4096

export function encodeValue(value) {
  if (value === null || value === undefined) return null
  if (typeof value === 'number') return Number.isFinite(value) ? value : String(value)
  if (typeof value === 'string' || typeof value === 'boolean') return value
  if (value instanceof Timestamp) return { $timestamp: value.toDate().toISOString() }
  if (value instanceof Date) return { $timestamp: value.toISOString() }
  if (value instanceof DocumentReference) return { $ref: value.path }
  if (value instanceof GeoPoint) return { $geo: { latitude: value.latitude, longitude: value.longitude } }
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
    const buffer = Buffer.from(value)
    return buffer.length > MAX_BYTES_SHOWN
      ? { $bytes: buffer.subarray(0, MAX_BYTES_SHOWN).toString('base64'), truncated: true, size: buffer.length }
      : { $bytes: buffer.toString('base64') }
  }
  // VectorValue
  if (typeof value.toArray === 'function' && value.constructor?.name === 'VectorValue') return { $vector: value.toArray() }
  if (Array.isArray(value)) return value.map(encodeValue)
  if (typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, encodeValue(item)]))
  }
  return String(value)
}

const onlyKey = (value, key) =>
  value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 1 && key in value

// JSON from the AI to a Firestore value; `db` makes $ref references
export function decodeValue(value, db) {
  if (Array.isArray(value)) return value.map((item) => decodeValue(item, db))
  if (!value || typeof value !== 'object') return value
  if (onlyKey(value, '$timestamp')) {
    const date = new Date(value.$timestamp)
    if (Number.isNaN(date.getTime())) throw new ToolError(`無法解讀的時間 ${JSON.stringify(value.$timestamp)}`)
    return Timestamp.fromDate(date)
  }
  if (onlyKey(value, '$ref')) return db.doc(documentPath(value.$ref))
  if (onlyKey(value, '$geo')) return new GeoPoint(Number(value.$geo.latitude), Number(value.$geo.longitude))
  if (onlyKey(value, '$bytes')) return Buffer.from(String(value.$bytes), 'base64')
  return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, decodeValue(item, db)]))
}

// A refusal the AI can act on: shown to it as the tool's error
export class ToolError extends Error {
  constructor(message) {
    super(message)
    this.name = 'ToolError'
  }
}

/* ---------- paths ---------- */

function segmentsOf(path) {
  if (typeof path !== 'string') throw new ToolError('路徑必須是字串')
  const segments = path.trim().replace(/^\/+|\/+$/g, '').split('/')
  if (!segments[0] || segments.some((segment) => !segment)) throw new ToolError(`無效的路徑 ${JSON.stringify(path)}`)
  return segments
}

// "orders/ABC" (even number of segments)
export function documentPath(path) {
  const segments = segmentsOf(path)
  if (segments.length % 2) throw new ToolError(`${path} 是集合，不是文件：文件路徑要有偶數段，例如 orders/ABC`)
  return segments.join('/')
}

// "orders" or "orders/ABC/history" (odd number of segments)
export function collectionPath(path) {
  const segments = segmentsOf(path)
  if (!(segments.length % 2)) throw new ToolError(`${path} 是文件，不是集合：集合路徑要有奇數段，例如 orders 或 orders/ABC/history`)
  return segments.join('/')
}

/* ---------- filters ---------- */

export const OPERATORS = ['<', '<=', '==', '!=', '>=', '>', 'array-contains', 'in', 'not-in', 'array-contains-any']
const OPERATOR_ALIASES = { '=': '==', '<>': '!=' }

export const fieldPathOf = (field) => {
  if (typeof field !== 'string' || !field) throw new ToolError('field 必須是欄位名稱，巢狀欄位用點，例如 items.name')
  return field === '__name__' ? FieldPath.documentId() : field
}

// [cond, ...] (all of them), {and: [...]}, {or: [...]} or a condition
// {field, op, value}, nested as deep as Firestore allows
export function buildFilter(where, db) {
  if (Array.isArray(where)) {
    if (!where.length) return null
    const filters = where.map((item) => buildFilter(item, db))
    return filters.length === 1 ? filters[0] : Filter.and(...filters)
  }
  if (!where || typeof where !== 'object') throw new ToolError('where 必須是條件、條件陣列，或 {and: [...]} / {or: [...]}')
  if (Array.isArray(where.and)) return Filter.and(...where.and.map((item) => buildFilter(item, db)))
  if (Array.isArray(where.or)) return Filter.or(...where.or.map((item) => buildFilter(item, db)))

  const op = OPERATOR_ALIASES[where.op] || where.op
  if (!OPERATORS.includes(op)) throw new ToolError(`不支援的運算子 ${JSON.stringify(where.op)}，可用：${OPERATORS.join(' ')}`)
  if (!('value' in where)) throw new ToolError(`條件 ${where.field} 少了 value`)
  return Filter.where(fieldPathOf(where.field), op, decodeValue(where.value, db))
}

/* ---------- grouping ---------- */

// A dotted path's value in plain (encoded) data
export function valueAt(data, path) {
  let value = data
  for (const part of path.split('.')) {
    if (value === null || value === undefined || typeof value !== 'object') return undefined
    value = value[part]
  }
  return value
}

const TAIPEI_OFFSET_MS = 8 * 60 * 60 * 1000

// A time's bucket in Taiwan time: 2026-11-05 (day), 2026-11-05 14:00
// (hour), 2026-11 (month), 2026-W45 (week, ISO)
export function timeBucket(value, unit) {
  const iso = value && typeof value === 'object' ? value.$timestamp : value
  const ms = Date.parse(iso)
  if (Number.isNaN(ms)) return null
  const local = new Date(ms + TAIPEI_OFFSET_MS)
  const text = local.toISOString()
  if (unit === 'hour') return `${text.slice(0, 10)} ${text.slice(11, 13)}:00`
  if (unit === 'month') return text.slice(0, 7)
  if (unit === 'week') {
    const day = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()))
    const weekday = day.getUTCDay() || 7
    day.setUTCDate(day.getUTCDate() + 4 - weekday)
    const yearStart = Date.UTC(day.getUTCFullYear(), 0, 1)
    const week = Math.ceil(((day - yearStart) / 86400000 + 1) / 7)
    return `${day.getUTCFullYear()}-W${String(week).padStart(2, '0')}`
  }
  return text.slice(0, 10)
}

const groupKeyPart = (value) => {
  if (value === undefined) return null
  if (value && typeof value === 'object') return JSON.stringify(value)
  return value
}

// Rows of encoded documents to groups: { group: {...}, count, sum: {...},
// min, max }. `unwind` turns each element of that array field into a row
// of its own (items, so one order counts once per ticket type).
export function createGrouping({ groupBy = [], sum = [], minMax = [], unwind = '', bucket = null }) {
  const groups = new Map()
  let rows = 0

  function addRow(row) {
    rows += 1
    const group = {}
    for (const field of groupBy) group[field] = groupKeyPart(valueAt(row, field))
    if (bucket) group[`${bucket.field}(${bucket.unit || 'day'})`] = timeBucket(valueAt(row, bucket.field), bucket.unit)
    const key = JSON.stringify(group)

    let entry = groups.get(key)
    if (!entry) {
      entry = { group, count: 0, sum: Object.fromEntries(sum.map((field) => [field, 0])), min: {}, max: {} }
      groups.set(key, entry)
    }
    entry.count += 1
    for (const field of sum) {
      const number = Number(valueAt(row, field))
      if (Number.isFinite(number)) entry.sum[field] += number
    }
    for (const field of minMax) {
      const raw = valueAt(row, field)
      const value = raw && typeof raw === 'object' && raw.$timestamp ? raw.$timestamp : raw
      if (value === undefined || value === null) continue
      if (!(field in entry.min) || value < entry.min[field]) entry.min[field] = value
      if (!(field in entry.max) || value > entry.max[field]) entry.max[field] = value
    }
  }

  return {
    add(data) {
      if (!unwind) return addRow(data)
      const list = valueAt(data, unwind)
      if (!Array.isArray(list) || !list.length) return
      for (const element of list) addRow({ ...data, [unwind]: element })
    },
    result(limit = 500, sortBy = 'count') {
      const list = [...groups.values()].map((entry) => {
        const out = { group: entry.group, count: entry.count }
        if (sum.length) out.sum = entry.sum
        if (minMax.length) {
          out.min = entry.min
          out.max = entry.max
        }
        return out
      })
      const keyOf = (entry) => (sortBy === 'count' ? entry.count : entry.sum?.[sortBy] ?? 0)
      if (sortBy === 'group') list.sort((a, b) => JSON.stringify(a.group).localeCompare(JSON.stringify(b.group)))
      else list.sort((a, b) => keyOf(b) - keyOf(a))
      return { rows, groupCount: list.length, groups: list.slice(0, limit), truncatedGroups: list.length > limit }
    }
  }
}

/* ---------- output size ---------- */

// Most MCP clients refuse or cut a tool result much over ~25k tokens; this
// keeps JSON text under that, Chinese included
export const OUTPUT_BUDGET = 60_000

export const jsonSize = (value) => JSON.stringify(value).length
