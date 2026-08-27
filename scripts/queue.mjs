#!/usr/bin/env node
/**
 * Шаг 3: очередь дня — кому написать сегодня и почему.
 *
 *   node scripts/queue.mjs
 *   node scripts/queue.mjs --limit=20
 *
 * Четыре причины попасть в очередь, по убыванию срочности:
 *   долг        — последнее слово за ним, ты не ответил;
 *   остывает    — ближний круг, а касания давно не было;
 *   разгорается — свежая связь, которую стоит закрепить, пока она живая;
 *   вернуть     — остывшая связь: возвращать дешевле, чем заводить новую.
 *
 * Очередь — это список поводов, а не список задач: писать или нет, решаешь ты.
 */
import { existsSync, readFileSync } from 'node:fs'
import { friendlyErrors, CIRCLES, CORPUS_DIR, QUEUE, parseArgs, plural, readJson, writeJson } from './lib/store.mjs'
import { CIRCLE_TYPE_LABELS, CIRCLE1_MAX_SILENCE_DAYS, COOLING_DEMOTE_TO_3_DAYS } from './lib/circles.mjs'

friendlyErrors()

const SILENCE_BY_LEVEL = { 1: CIRCLE1_MAX_SILENCE_DAYS, 2: COOLING_DEMOTE_TO_3_DAYS, 3: 270 }
const DEBT_MIN_DAYS = 2
/** Старше этого «долг» перестаёт быть долгом и становится остывшей связью. */
const DEBT_MAX_DAYS = 60

/**
 * Разговор, закрытый вежливой точкой, — не долг.
 * «Спасибо», «ок», «договорились» ответа не ждут, и очередь из таких строк
 * бесполезна: в ней тонет то, на что действительно не ответили.
 */
const CLOSING_RE = /^(спасибо|спс|ок|окей|хорошо|отлично|супер|класс|понял|поняла|принял|принято|договорились|до связи|good|ok|thanks|\+|👍|🙏|❤️|😊)[\s!.)…]*$/i

function lastInboundLooksClosed(id) {
  const file = `${CORPUS_DIR}/${String(id).replace(/[^\w:.-]/g, '_')}.txt`
  if (!existsSync(file)) return false
  const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean)
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = /^\d{4}-\d{2}-\d{2} (.+?): (.+)$/.exec(lines[i])
    if (!m) continue
    if (m[1] === 'Я') return false                 // последнее слово всё-таки за тобой
    const body = m[2].trim()
    if (body.startsWith('[')) return true          // стикер или реакция — не вопрос
    return CLOSING_RE.test(body) || body.length < 12
  }
  return false
}

const { opts } = parseArgs()
const LIMIT = parseInt(opts.limit || '25', 10)

if (!existsSync(CIRCLES)) {
  console.error('Сначала аудит связей: /circles')
  process.exit(1)
}

const { contacts } = readJson(CIRCLES)
const items = []

for (const c of contacts) {
  if (c.relationship === 'service') continue
  if (!c.circle_level) continue
  const silence = c.days_since_last
  if (silence == null) continue

  const base = { id: c.id, name: c.name, circle_level: c.circle_level, circle_type: c.circle_type, days: silence, msgs: c.msgs, last_dir: c.last_dir, reason: c.reason }

  if (c.last_dir === 'in' && silence >= DEBT_MIN_DAYS && silence <= DEBT_MAX_DAYS && !lastInboundLooksClosed(c.id)) {
    items.push({ ...base, kind: 'долг', score: 1000 - silence, why: `последнее слово за ним ${plural(silence, 'день', 'дня', 'дней')} назад — ты не ответил` })
    continue
  }
  if (c.transit === 'heating') {
    items.push({ ...base, kind: 'разгорается', score: 700 - silence, why: 'связь свежая и плотная — момент, когда она либо закрепляется, либо гаснет' })
    continue
  }
  const threshold = SILENCE_BY_LEVEL[c.circle_level]
  if (silence > threshold) {
    items.push({
      ...base,
      kind: c.transit === 'cooled' ? 'вернуть' : 'остывает',
      score: (c.circle_level === 1 ? 600 : c.circle_level === 2 ? 400 : 200) + Math.min(silence, 400) / 10,
      why: c.transit === 'cooled'
        ? `общались плотно, потом тишина ${plural(silence, 'день', 'дня', 'дней')}`
        : `${c.circle_level}-й круг, а касания не было ${plural(silence, 'день', 'дня', 'дней')}`,
    })
  }
}

items.sort((a, b) => b.score - a.score)
const top = items.slice(0, LIMIT)
writeJson(QUEUE, { generated_at: new Date().toISOString(), total: items.length, items: top })

if (!top.length) {
  console.log('Очередь пуста: долгов нет, ближний круг на связи. Так тоже бывает.')
  process.exit(0)
}

const byKind = {}
for (const i of items) byKind[i.kind] = (byKind[i.kind] || 0) + 1
console.log(`В очереди ${items.length}: ` + Object.entries(byKind).map(([k, v]) => `${k} — ${v}`).join(', '))
console.log('')
for (const i of top) {
  const type = i.circle_type ? ` · ${CIRCLE_TYPE_LABELS[i.circle_type]}` : ''
  console.log(`[${i.kind}] ${i.name} (${i.circle_level}-й круг${type})`)
  console.log(`    ${i.why}`)
}
console.log('')
console.log(`Сохранено: ${QUEUE}`)
