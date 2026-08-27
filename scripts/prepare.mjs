#!/usr/bin/env node
/**
 * Шаг 2а: разложить контакты на «решается формулой» и «нужен разбор смысла».
 *
 *   node scripts/prepare.mjs             # 400 самых плотных диалогов на разбор
 *   node scripts/prepare.mjs --limit=100 # быстрее, для первой прикидки
 *   node scripts/prepare.mjs --all
 *
 * Формулой закрываются очевидные случаи: рассылки, где вторая сторона молчит,
 * и люди, с которыми за всю историю пара реплик. Остальное уходит на разбор
 * содержания — партиями по десять человек в файлах out/batches/.
 */
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { friendlyErrors,
  CONTACTS, CORPUS_DIR, BATCH_DIR, OUT_DIR, MANUAL,
  ensureDir, parseArgs, plural, readJsonl, readJson, writeJson,
} from './lib/store.mjs'
import { isOneWay, classifyFallbackCircleLevel, MIN_MSGS_FOR_LLM } from './lib/circles.mjs'

friendlyErrors()

const CORPUS_CAP = 6000        // знаков на диалог в партии
const PER_BATCH = 10

const { flags, opts } = parseArgs()
const LIMIT = flags.has('all') ? Infinity : parseInt(opts.limit || '400', 10)
const NOW = new Date()

if (!existsSync(CONTACTS)) {
  console.error('Сначала импорт: node scripts/import.mjs')
  process.exit(1)
}

const contacts = readJsonl(CONTACTS)
const me = readJson(`${OUT_DIR}/me.json`, {})
const manual = readJson(MANUAL, {}) || {}

const auto = {}          // id → вердикт без модели
const forLlm = []

for (const c of contacts) {
  if (manual[c.id]) continue                       // ручная правка не трогается

  if (isOneWay(c)) {
    auto[c.id] = {
      relationship: 'service', circle_type: null, circle_level: null,
      confidence: 0.9, reason: c.out === 0
        ? 'односторонняя рассылка: ты ни разу не отвечал'
        : 'односторонняя переписка: собеседник ни разу не ответил',
      source: 'rule',
    }
    continue
  }

  if (c.msgs < MIN_MSGS_FOR_LLM) {
    const level = classifyFallbackCircleLevel({
      meetingCount: c.meetings || 0,
      emailCount: c.emails || 0,
      lastInteractionAt: c.last_at,
      now: NOW,
    })
    auto[c.id] = level
      ? {
          relationship: 'relation', circle_type: null, circle_level: level,
          confidence: 0.4,
          reason: `переписки почти нет, но есть ${plural(c.meetings || 0, 'встреча', 'встречи', 'встреч')} — связь живая, но редкая`,
          source: 'rule',
        }
      : {
          relationship: 'relation', circle_type: null, circle_level: null,
          confidence: 0.6, reason: 'разовое касание: пара сообщений и тишина',
          source: 'rule',
        }
    continue
  }

  forLlm.push(c)
}

forLlm.sort((a, b) => (b.msgs + (b.meetings || 0) * 50) - (a.msgs + (a.meetings || 0) * 50))
const chosen = forLlm.slice(0, LIMIT)
const deferred = forLlm.slice(LIMIT)

for (const c of deferred) {
  auto[c.id] = {
    relationship: 'relation', circle_type: null, circle_level: null,
    confidence: 0.2, reason: 'не разбирался: не попал в лимит прогона',
    source: 'skipped',
  }
}

// ── партии ──
if (existsSync(BATCH_DIR)) rmSync(BATCH_DIR, { recursive: true, force: true })
ensureDir(BATCH_DIR)
ensureDir(`${OUT_DIR}/verdicts`)

const facts = (c) => ({
  всего_сообщений: c.msgs,
  от_него: c.in,
  от_тебя: c.out,
  знаков_от_него: c.chars_in,
  знаков_от_тебя: c.chars_out,
  первое_касание: c.first_at?.slice(0, 10) || null,
  последнее_касание: c.last_at?.slice(0, 10) || null,
  дней_молчания: c.days_since_last,
  последнее_слово_за: c.last_dir === 'out' ? 'тобой' : c.last_dir === 'in' ? 'им' : null,
  активных_дней_за_90: c.active_days_90,
  активных_месяцев_за_12: c.active_months_12,
  активных_месяцев_за_24: c.active_months_24,
  разговор_начинал_ты: c.starts_me,
  разговор_начинал_он: c.starts_them,
  звонков: c.calls,
  минут_в_звонках: Math.round((c.call_seconds || 0) / 60),
  встреч_в_календаре: c.meetings || 0,
  помесячно: (c.months || []).map((m) => `${m.ym}:${m.days}д`).join(' '),
})

const batches = []
for (let i = 0; i < chosen.length; i += PER_BATCH) {
  const slice = chosen.slice(i, i + PER_BATCH)
  const n = String(batches.length + 1).padStart(3, '0')
  const path = `${BATCH_DIR}/batch-${n}.json`
  writeJson(path, {
    batch: n,
    owner: me.name || 'владелец сети',
    contacts: slice.map((c) => {
      const file = `${CORPUS_DIR}/${c.id.replace(/[^\w:.-]/g, '_')}.txt`
      let corpus = existsSync(file) ? readFileSync(file, 'utf8') : ''
      if (corpus.length > CORPUS_CAP) {
        corpus = corpus.slice(0, CORPUS_CAP / 3) + '\n[…]\n' + corpus.slice(-(CORPUS_CAP * 2) / 3)
      }
      return { id: c.id, name: c.name, facts: facts(c), corpus }
    }),
  })
  batches.push(path)
}

writeJson(`${OUT_DIR}/pass1.json`, auto)
writeJson(`${OUT_DIR}/batches/index.json`, { total: batches.length, files: batches, prepared_at: NOW.toISOString() })

console.log(`Контактов всего: ${contacts.length}`)
console.log(`Закрыто формулой: ${Object.keys(auto).length} (рассылки, разовые касания${deferred.length ? `, отложено ${deferred.length}` : ''})`)
console.log(`На разбор смысла: ${chosen.length} → ${plural(batches.length, 'партия', 'партии', 'партий')} в out/batches/`)
if (deferred.length) console.log(`Не влезло в лимит: ${deferred.length}. Прогнать всех: node scripts/prepare.mjs --all`)
