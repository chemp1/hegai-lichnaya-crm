#!/usr/bin/env node
/**
 * Ручная правка круга. Модель видит переписку, а не жизнь, — последнее слово
 * за тобой, и твои правки повторные прогоны не перезаписывают.
 *
 *   node scripts/set-circle.mjs "Иван Петров" --level=2 --type=partner --reason="учились вместе"
 *   node scripts/set-circle.mjs "Служба доставки" --outside
 *   node scripts/set-circle.mjs --list
 *   node scripts/set-circle.mjs "Иван Петров" --forget
 */
import { existsSync } from 'node:fs'
import { friendlyErrors, CONTACTS, MANUAL, parseArgs, readJsonl, readJson, writeJson } from './lib/store.mjs'
import { CIRCLE_TYPES, CIRCLE_TYPE_LABELS } from './lib/circles.mjs'

friendlyErrors()

const { flags, opts, positional } = parseArgs()
const manual = readJson(MANUAL, {}) || {}

if (!existsSync(CONTACTS)) {
  console.error('Сначала импорт: node scripts/import.mjs')
  process.exit(1)
}
const contacts = readJsonl(CONTACTS)

if (flags.has('list')) {
  const ids = Object.keys(manual)
  if (!ids.length) { console.log('Ручных правок пока нет.'); process.exit(0) }
  for (const id of ids) {
    const c = contacts.find((x) => x.id === id)
    const m = manual[id]
    const where = m.circle_level ? `${m.circle_level}-й круг` : 'вне кругов'
    const type = m.circle_type ? ` · ${CIRCLE_TYPE_LABELS[m.circle_type]}` : ''
    console.log(`${(c?.name || id).padEnd(28)} ${where}${type}${m.reason ? ` — ${m.reason}` : ''}`)
  }
  process.exit(0)
}

const nameArg = positional[0]
if (!nameArg) {
  console.error('Кого правим? Например:\n  node scripts/set-circle.mjs "Иван Петров" --level=2 --type=partner')
  process.exit(1)
}

const needle = nameArg.toLowerCase()
const found = contacts.filter((c) => (c.name || '').toLowerCase().includes(needle))
if (!found.length) {
  console.error(`Не нашёл никого по «${nameArg}». Загляни в out/report.html — там имена ровно такие, как в телеге.`)
  process.exit(1)
}
if (found.length > 1) {
  console.error(`Под «${nameArg}» подходят несколько — уточни:`)
  for (const c of found.slice(0, 10)) console.error(`  ${c.name} (${c.msgs} сообщ.)`)
  process.exit(1)
}
const c = found[0]

if (flags.has('forget')) {
  delete manual[c.id]
  writeJson(MANUAL, manual)
  console.log(`Правка снята: ${c.name}. Следующий прогон разберёт его заново.`)
  process.exit(0)
}

const outside = flags.has('outside')
const level = outside ? null : parseInt(opts.level || '', 10) || null
const type = opts.type || null

if (!outside && !level) {
  console.error('Укажи --level=1|2|3 или --outside')
  process.exit(1)
}
if (type && !CIRCLE_TYPES.includes(type)) {
  console.error(`--type должен быть одним из: ${CIRCLE_TYPES.join(', ')}`)
  process.exit(1)
}

manual[c.id] = {
  relationship: outside ? 'service' : 'relation',
  circle_type: outside ? null : type,
  circle_level: level,
  confidence: 1,
  reason: opts.reason || 'правка вручную',
  source: 'manual',
}
writeJson(MANUAL, manual)

console.log(`${c.name}: ${outside ? 'вне кругов' : `${level}-й круг`}${type ? ` · ${CIRCLE_TYPE_LABELS[type]}` : ''}`)
console.log('Пересобрать: node scripts/apply.mjs && node scripts/report.mjs')
