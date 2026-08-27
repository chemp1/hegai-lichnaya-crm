#!/usr/bin/env node
/**
 * Шаг 4: собрать образцы того, как ты пишешь.
 *
 *   node scripts/samples.mjs
 *
 * Достаёт из выжимок диалогов ТВОИ исходящие сообщения и раскладывает их по
 * ситуациям: короткая реплика, длинное сообщение, первое касание, письмо
 * близкому, письмо по делу. Это сырьё для voice.md — файла, из которого потом
 * растут черновики, звучащие как ты, а не как ассистент.
 *
 * Ничего не отправляется и не публикуется: файл остаётся на этой машине.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { friendlyErrors, CIRCLES, CORPUS_DIR, OUT_DIR, parseArgs, readJson, plural } from './lib/store.mjs'
import { writeFileSync } from 'node:fs'

friendlyErrors()

const { opts } = parseArgs()
const PER_BUCKET = parseInt(opts.per || '25', 10)

if (!existsSync(CORPUS_DIR)) {
  console.error('Сначала импорт: node scripts/import.mjs')
  process.exit(1)
}

const circles = readJson(CIRCLES, null)
const byId = new Map((circles?.contacts || []).map((c) => [c.id, c]))

const buckets = {
  short: { title: 'Короткие реплики', hint: 'как ты отвечаешь в идущем разговоре', rows: [] },
  long: { title: 'Длинные сообщения', hint: 'как ты объясняешь и рассказываешь', rows: [] },
  opening: { title: 'Первое касание', hint: 'как ты начинаешь разговор с новым человеком', rows: [] },
  close: { title: 'Близким', hint: 'регистр с первым и вторым кругом', rows: [] },
  business: { title: 'По делу', hint: 'регистр с партнёрами и последователями', rows: [] },
}

for (const file of readdirSync(CORPUS_DIR)) {
  if (!file.endsWith('.txt')) continue
  const id = file.replace(/\.txt$/, '')
  const meta = byId.get(id)
  const text = readFileSync(`${CORPUS_DIR}/${file}`, 'utf8')
  const lines = text.split('\n').filter(Boolean)

  let firstSeen = false
  for (let i = 0; i < lines.length; i++) {
    const m = /^(\d{4}-\d{2}-\d{2}) Я: (.+)$/.exec(lines[i])
    if (!m) { if (!firstSeen) firstSeen = true; continue }
    const body = m[2].trim()
    if (!body || body.startsWith('[')) continue
    const who = meta?.name || id

    if (i === 0) buckets.opening.rows.push({ who, body })
    if (body.length <= 60) buckets.short.rows.push({ who, body })
    else if (body.length >= 160) buckets.long.rows.push({ who, body })

    if (meta?.circle_level === 1 || meta?.circle_type === 'personal') buckets.close.rows.push({ who, body })
    else if (meta?.circle_type === 'partner' || meta?.circle_type === 'follower') buckets.business.rows.push({ who, body })
  }
}

// разнообразие важнее объёма: не больше двух реплик от одного человека в корзине
function spread(rows, limit) {
  const seen = new Map()
  const out = []
  for (const r of rows) {
    const n = seen.get(r.who) || 0
    if (n >= 2) continue
    seen.set(r.who, n + 1)
    out.push(r)
    if (out.length >= limit) break
  }
  return out
}

let md = `# Как ты пишешь — сырьё\n\nСобрано ${new Date().toLocaleDateString('ru-RU')} из твоей же переписки.\n` +
  `Это исходники, а не результат: из них собирается \`voice.md\`.\n`

let total = 0
for (const b of Object.values(buckets)) {
  const rows = spread(b.rows, PER_BUCKET)
  total += rows.length
  md += `\n## ${b.title}\n\n_${b.hint}_\n\n`
  md += rows.length
    ? rows.map((r) => `- **→ ${r.who}:** ${r.body}`).join('\n') + '\n'
    : '_нет примеров_\n'
}

const path = `${OUT_DIR}/voice-samples.md`
writeFileSync(path, md)
console.log(`Собрано ${plural(total, 'пример', 'примера', 'примеров')} → ${path}`)
if (!circles) console.log('Совет: сделай /circles — тогда примеры разложатся ещё и по близости адресата.')
