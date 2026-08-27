#!/usr/bin/env node
/**
 * Шаг 2б: собрать вердикты в итог и прижать их к фактам.
 *
 *   node scripts/apply.mjs
 *
 * Порядок приоритета: твоя ручная правка → разбор смысла → формула.
 * Поверх разбора накладываются рамки (см. scripts/lib/circles.mjs): модель
 * не может назначить первый круг человеку, с которым полгода тишина, и не
 * может выкинуть из круга того, с кем ты переписываешься каждый день.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { friendlyErrors,
  CONTACTS, CIRCLES, MANUAL, OUT_DIR, parseArgs, plural, readJsonl, readJson, writeJson,
} from './lib/store.mjs'
import {
  applyCircleGuardrails, transitOf, CIRCLE_TYPES, CIRCLE_TYPE_LABELS,
} from './lib/circles.mjs'

friendlyErrors()

const { flags } = parseArgs()
const NOW = new Date()

if (!existsSync(CONTACTS)) {
  console.error('Сначала импорт: node scripts/import.mjs')
  process.exit(1)
}

const contacts = readJsonl(CONTACTS)
const pass1 = readJson(`${OUT_DIR}/pass1.json`, {}) || {}
const manual = readJson(MANUAL, {}) || {}
const me = readJson(`${OUT_DIR}/me.json`, {})

// ── вердикты разбора ──
const llm = {}
const verdictDir = `${OUT_DIR}/verdicts`
let filesRead = 0
if (existsSync(verdictDir)) {
  for (const f of readdirSync(verdictDir).filter((f) => f.endsWith('.json')).sort()) {
    const raw = readFileSync(`${verdictDir}/${f}`, 'utf8').replace(/^```(?:json)?|```$/gm, '').trim()
    let parsed
    try { parsed = JSON.parse(raw) } catch (e) {
      console.warn(`⚠ ${f}: не читается как JSON (${e.message}) — пропускаю`)
      continue
    }
    const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.verdicts) ? parsed.verdicts : []
    for (const v of list) if (v?.id) llm[String(v.id)] = { ...v, source: 'llm' }
    filesRead++
  }
}

// ── сборка ──
let guarded = 0
const rows = contacts.map((c) => {
  const raw = manual[c.id] || llm[c.id] || pass1[c.id] || {
    relationship: 'relation', circle_type: null, circle_level: null,
    confidence: 0.2, reason: 'не разбирался', source: 'none',
  }

  let level = raw.relationship === 'service' ? null : raw.circle_level ?? null
  const type = raw.relationship === 'service' ? null : raw.circle_type ?? null

  if (level && raw.source === 'llm') {
    const bounded = applyCircleGuardrails(level, {
      activeDays90: c.active_days_90 || 0,
      activeMonths24: c.active_months_24 || 0,
      meetingCount: c.meetings || 0,
      daysSinceLastInteraction: c.days_since_last,
    }, type)
    if (bounded !== level) guarded++
    level = bounded
  }

  return {
    id: c.id,
    name: c.name,
    source_kind: c.source,
    msgs: c.msgs, in: c.in, out: c.out,
    calls: c.calls, call_minutes: Math.round((c.call_seconds || 0) / 60),
    meetings: c.meetings || 0,
    starts_me: c.starts_me, starts_them: c.starts_them,
    first_at: c.first_at, last_at: c.last_at, last_dir: c.last_dir,
    days_since_last: c.days_since_last,
    active_days_90: c.active_days_90,
    active_months_12: c.active_months_12,
    active_months_24: c.active_months_24,
    months: c.months || [],
    circle_level: level,
    circle_type: type,
    relationship: raw.relationship || 'relation',
    confidence: raw.confidence ?? null,
    reason: raw.reason || '',
    verdict_source: manual[c.id] ? 'manual' : raw.source || 'none',
    transit: transitOf(c.months, NOW),
  }
})

// ── сводка ──
const inCircles = rows.filter((r) => r.circle_level != null)
const matrix = {}
for (const t of [...CIRCLE_TYPES, 'untyped']) matrix[t] = { 1: 0, 2: 0, 3: 0 }
for (const r of inCircles) matrix[r.circle_type || 'untyped'][r.circle_level]++

const stats = {
  total: rows.length,
  in_circles: inCircles.length,
  typed: inCircles.filter((r) => r.circle_type).length,
  outside: rows.length - inCircles.length,
  service: rows.filter((r) => r.relationship === 'service').length,
  cooled: rows.filter((r) => r.transit === 'cooled').length,
  heating: rows.filter((r) => r.transit === 'heating').length,
  by_level: { 1: inCircles.filter((r) => r.circle_level === 1).length, 2: inCircles.filter((r) => r.circle_level === 2).length, 3: inCircles.filter((r) => r.circle_level === 3).length },
  matrix,
  guarded,
  batches_read: filesRead,
}

rows.sort((a, b) => (a.circle_level ?? 9) - (b.circle_level ?? 9) || b.msgs - a.msgs)
writeJson(CIRCLES, { generated_at: NOW.toISOString(), owner: me.name || null, stats, contacts: rows })

console.log(`Партий разобрано: ${filesRead}`)
console.log(`Контактов: ${stats.total}; в кругах: ${stats.in_circles} (с типом ${stats.typed}); вне кругов: ${stats.outside}`)
console.log(`Первый круг: ${stats.by_level[1]}, второй: ${stats.by_level[2]}, третий: ${stats.by_level[3]}`)
if (guarded) console.log(`Рамки поправили модель: ${plural(guarded, 'вердикт', 'вердикта', 'вердиктов')}`)
if (stats.cooled || stats.heating) console.log(`Остыли: ${stats.cooled}, разгораются: ${stats.heating}`)
console.log('')
for (const t of CIRCLE_TYPES) {
  const m = matrix[t]
  console.log(`  ${CIRCLE_TYPE_LABELS[t].padEnd(16)} ${String(m[1]).padStart(3)} ${String(m[2]).padStart(4)} ${String(m[3]).padStart(4)}`)
}
console.log(`  ${'Без типа'.padEnd(16)} ${String(matrix.untyped[1]).padStart(3)} ${String(matrix.untyped[2]).padStart(4)} ${String(matrix.untyped[3]).padStart(4)}`)
console.log('')
console.log(`Готово: ${CIRCLES}`)
console.log('Дальше: node scripts/report.mjs')
