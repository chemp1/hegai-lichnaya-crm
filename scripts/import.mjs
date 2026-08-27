#!/usr/bin/env node
/**
 * Шаг 1: экспорт Telegram → метрики по каждому человеку + выжимка переписки.
 *
 *   node scripts/import.mjs                        # ищет data/result.json
 *   node scripts/import.mjs /путь/к/result.json
 *   node scripts/import.mjs --ics=data/calendar.ics --contacts=data/contacts.csv
 *
 * На выходе:
 *   out/contacts.jsonl   — строка на человека: сколько, когда, кто первым писал
 *   out/corpus/<id>.txt  — выжимка диалога (начало + свежий хвост) для шага 2
 *
 * Файл читается потоком: экспорт на несколько гигабайт проходит целиком,
 * память при этом не растёт.
 */
import { writeFileSync } from 'node:fs'
import { streamTelegramExport } from './lib/jsonstream.mjs'
import {
  messageText, messageKind, senderId, isServiceMessage, callSeconds,
  chatIsPersonal, skipReason, messageDate, dayKey, monthKey,
} from './lib/telegram.mjs'
import { parseIcs } from './lib/ics.mjs'
import { parseContactsCsv } from './lib/contacts-csv.mjs'
import { friendlyErrors,
  CONTACTS, CORPUS_DIR, OUT_DIR, ensureDir, findExport, parseArgs, plural, writeJsonl, writeJson,
} from './lib/store.mjs'

friendlyErrors()

const HEAD_CHARS = 2500          // начало диалога — как познакомились
const TAIL_CHARS = 5500          // свежий хвост — что происходит сейчас
const MSG_CHARS = 600            // длинные сообщения режем
const SESSION_GAP_MS = 24 * 3600 * 1000   // пауза, после которой разговор считается новым
const DAY = 86_400_000

const { flags, opts, positional } = parseArgs()
const NOW = new Date()

function makeRecord(chat) {
  return {
    id: String(chat.id),
    tg_id: Number(chat.id) || null,
    name: String(chat.name ?? '').trim() || `id${chat.id}`,
    source: 'telegram',
    msgs: 0, in: 0, out: 0, chars_in: 0, chars_out: 0,
    calls: 0, call_seconds: 0,
    starts_me: 0, starts_them: 0,
    first_at: null, last_at: null, last_dir: null,
    _days: new Set(),
    _months: new Map(),
    _head: [], _headChars: 0,
    _tail: [], _tailChars: 0,
    _prevTs: null,
  }
}

function pushLine(rec, line) {
  if (rec._headChars < HEAD_CHARS) {
    rec._head.push(line)
    rec._headChars += line.length
    return
  }
  rec._tail.push(line)
  rec._tailChars += line.length
  while (rec._tailChars > TAIL_CHARS && rec._tail.length > 1) {
    rec._tailChars -= rec._tail.shift().length
  }
}

function finalize(rec) {
  const days = rec._days
  let d90 = 0
  for (const d of days) {
    if (NOW - new Date(d + 'T00:00:00Z') <= 90 * DAY) d90++
  }
  const months = [...rec._months.entries()]
    .map(([ym, v]) => ({ ym, days: v.days.size, msgs: v.msgs }))
    .sort((a, b) => (a.ym < b.ym ? -1 : 1))
  // окно в целых месяцах, включая текущий: «12 месяцев» — это 12 строк, не 13
  const monthsBack = (n) => new Date(Date.UTC(NOW.getUTCFullYear(), NOW.getUTCMonth() - n + 1, 1)).toISOString().slice(0, 7)
  const cut12 = monthsBack(12)
  const cut24 = monthsBack(24)

  const out = {
    id: rec.id,
    tg_id: rec.tg_id,
    name: rec.name,
    source: rec.source,
    msgs: rec.msgs, in: rec.in, out: rec.out,
    chars_in: rec.chars_in, chars_out: rec.chars_out,
    calls: rec.calls, call_seconds: rec.call_seconds,
    starts_me: rec.starts_me, starts_them: rec.starts_them,
    first_at: rec.first_at, last_at: rec.last_at, last_dir: rec.last_dir,
    active_days: days.size,
    active_days_90: d90,
    active_months_12: months.filter((m) => m.ym >= cut12 && m.days > 0).length,
    active_months_24: months.filter((m) => m.ym >= cut24 && m.days > 0).length,
    months: months.filter((m) => m.ym >= cut24),
    meetings: 0,
    emails: 0,
    email: null,
    phone: null,
  }
  out.days_since_last = out.last_at ? Math.floor((NOW - new Date(out.last_at)) / DAY) : null
  return out
}

function corpusText(rec) {
  const parts = []
  if (rec._head.length) parts.push(rec._head.join('\n'))
  if (rec._tail.length) {
    if (rec._head.length) parts.push('\n[…пропущена середина переписки…]\n')
    parts.push(rec._tail.join('\n'))
  }
  return parts.join('\n')
}

// ─────────────────────────────────────────────────────────────────────────────

const exportPath = findExport(positional[0])
console.log(`Читаю ${exportPath}`)

ensureDir(OUT_DIR)
ensureDir(CORPUS_DIR)

let me = null
let meId = null
let myName = 'Я'
const records = new Map()
const skipped = new Map()
let totalMessages = 0
let chatsSeen = 0
let lastProgress = 0

streamTelegramExport(exportPath, {
  onMeta(info) {
    me = info
    meId = info?.user_id != null ? `user${info.user_id}` : null
    myName = [info?.first_name, info?.last_name].filter(Boolean).join(' ') || 'Я'
  },

  onChat(chat) {
    chatsSeen++
    if (chatsSeen % 200 === 0) {
      const pct = Math.round(lastProgress * 100)
      process.stderr.write(`  …${chatsSeen} чатов${pct ? `, ${pct}%` : ''}\r`)
    }
    if (!chatIsPersonal(chat, me?.user_id)) {
      const why = skipReason(chat, me?.user_id)
      skipped.set(why, (skipped.get(why) || 0) + 1)
      return null
    }

    const key = String(chat.id)
    let rec = records.get(key)
    if (!rec) { rec = makeRecord(chat); records.set(key, rec) }
    if (chat.name && rec.name.startsWith('id')) rec.name = String(chat.name).trim()

    return (msg) => {
      const at = messageDate(msg)
      if (!at) return

      if (isServiceMessage(msg)) {
        const secs = callSeconds(msg)
        if (secs === null) return
        rec.calls++
        rec.call_seconds += secs
        // звонок — это касание, дата важна
        const iso = at.toISOString()
        if (!rec.first_at || iso < rec.first_at) rec.first_at = iso
        if (!rec.last_at || iso > rec.last_at) rec.last_at = iso
        rec._days.add(dayKey(at))
        return
      }

      const from = senderId(msg)
      const mine = meId ? from === meId : from !== `user${chat.id}`
      const text = messageText(msg).replace(/\s+/g, ' ').trim()
      const kind = messageKind(msg)
      const body = text || (kind ? `[${kind}]` : '')
      if (!body) return

      totalMessages++
      rec.msgs++
      if (mine) { rec.out++; rec.chars_out += body.length }
      else { rec.in++; rec.chars_in += body.length }

      const ts = at.getTime()
      if (rec._prevTs === null || ts - rec._prevTs > SESSION_GAP_MS) {
        if (mine) rec.starts_me++
        else rec.starts_them++
      }
      rec._prevTs = ts

      const iso = at.toISOString()
      if (!rec.first_at || iso < rec.first_at) rec.first_at = iso
      if (!rec.last_at || iso > rec.last_at) { rec.last_at = iso; rec.last_dir = mine ? 'out' : 'in' }

      rec._days.add(dayKey(at))
      const ym = monthKey(at)
      let m = rec._months.get(ym)
      if (!m) { m = { days: new Set(), msgs: 0 }; rec._months.set(ym, m) }
      m.days.add(dayKey(at))
      m.msgs++

      const who = mine ? 'Я' : rec.name
      const shown = body.length > MSG_CHARS ? body.slice(0, MSG_CHARS) + '…' : body
      pushLine(rec, `${iso.slice(0, 10)} ${who}: ${shown}`)
    }
  },
})

process.stderr.write('\r'.padEnd(40) + '\r')

// ── необязательные источники: календарь и контакты ──
const byName = new Map()
const normName = (s) => String(s || '').toLowerCase().replace(/ё/g, 'е').replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ').trim()
for (const rec of records.values()) {
  const n = normName(rec.name)
  if (n) byName.set(n, rec)
}
function findByName(name) {
  const n = normName(name)
  if (!n) return null
  if (byName.has(n)) return byName.get(n)
  const tokens = n.split(' ').filter(Boolean)
  if (tokens.length < 2) return null
  const sorted = [...tokens].sort().join(' ')
  for (const [k, rec] of byName) {
    const kt = k.split(' ').filter(Boolean)
    if (kt.length >= 2 && [...kt].sort().join(' ') === sorted) return rec
  }
  return null
}

let icsAdded = 0, icsMatched = 0
if (opts.ics) {
  const people = parseIcs(opts.ics, me)
  for (const p of people) {
    const hit = findByName(p.name)
    if (hit) {
      hit.meetings = (hit.meetings || 0) + p.meetings
      hit.email = hit.email || p.email
      icsMatched++
      if (p.lastAt && (!hit.last_at || p.lastAt > hit.last_at)) hit.last_at = p.lastAt
      if (p.firstAt && (!hit.first_at || p.firstAt < hit.first_at)) hit.first_at = p.firstAt
    } else {
      const rec = makeRecord({ id: `cal:${p.email || p.name}`, name: p.name })
      rec.source = 'calendar'
      rec.meetings = p.meetings
      rec.email = p.email
      rec.first_at = p.firstAt
      rec.last_at = p.lastAt
      records.set(rec.id, rec)
      byName.set(normName(rec.name), rec)
      icsAdded++
    }
  }
  console.log(`Календарь: ${plural(icsMatched, 'человек совпал', 'человека совпали', 'человек совпали')} с телеграмом, ${plural(icsAdded, 'новый', 'новых', 'новых')} добавлено`)
}

let csvMatched = 0
if (opts.contacts) {
  for (const c of parseContactsCsv(opts.contacts)) {
    const hit = findByName(c.name)
    if (!hit) continue
    hit.email = hit.email || c.email
    hit.phone = hit.phone || c.phone
    csvMatched++
  }
  console.log(`Контакты: ${plural(csvMatched, 'карточка дополнена', 'карточки дополнены', 'карточек дополнено')}`)
}

// ── запись ──
const rows = []
for (const rec of records.values()) {
  const meetings = rec.meetings || 0
  const out = rec._days ? finalize(rec) : rec
  out.meetings = meetings
  out.email = rec.email || out.email || null
  out.phone = rec.phone || out.phone || null
  if (rec.source) out.source = rec.source
  if (out.msgs === 0 && meetings === 0) continue
  rows.push(out)
  if (rec._head && (rec._head.length || rec._tail.length)) {
    writeFileSync(`${CORPUS_DIR}/${out.id.replace(/[^\w:.-]/g, '_')}.txt`, corpusText(rec))
  }
}
rows.sort((a, b) => b.msgs - a.msgs)
writeJsonl(CONTACTS, rows)
writeJson(`${OUT_DIR}/me.json`, {
  name: myName,
  user_id: me?.user_id ?? null,
  username: me?.username ?? null,
  imported_at: NOW.toISOString(),
  export_path: exportPath,
})

// ── итог ──
const withTalk = rows.filter((r) => r.msgs >= 3)
const period = rows.reduce(
  (acc, r) => ({
    from: !acc.from || (r.first_at && r.first_at < acc.from) ? r.first_at : acc.from,
    to: !acc.to || (r.last_at && r.last_at > acc.to) ? r.last_at : acc.to,
  }),
  { from: null, to: null }
)

console.log('')
console.log(`Ты: ${myName}${me?.username ? ` (@${me.username})` : ''}`)
console.log(`Диалогов: ${rows.length} (из них с живой перепиской — ${withTalk.length})`)
console.log(`Сообщений: ${totalMessages.toLocaleString('ru-RU')}`)
if (period.from) console.log(`Период: ${period.from.slice(0, 10)} → ${period.to.slice(0, 10)}`)
if (skipped.size) {
  const parts = [...skipped.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} — ${v}`)
  console.log(`Пропущено: ${parts.join(', ')}`)
}
console.log('')
console.log(`Готово: ${CONTACTS}`)
console.log('Дальше — шаг 2: /circles')
