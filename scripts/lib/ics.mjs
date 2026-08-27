/**
 * Календарь (.ics из Google Takeout) — необязательный источник.
 *
 * Зачем: с частью людей в телеге переписки почти нет, а встречи есть. Две
 * встречи за полтора года — это живая связь, пусть и редкая; без календаря
 * такой человек молча выпал бы из кругов.
 *
 * Берём только встречи, где участников больше одного и есть ты: событие «сам с
 * собой» и напоминания — не встречи.
 */
import { readFileSync } from 'node:fs'

/** Разворачивает переносы строк ICS: продолжение начинается с пробела или таба. */
function unfold(text) {
  return text.replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '')
}

function parseIcsDate(value) {
  // 20260814T100000Z | 20260814T100000 | 20260814
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2}))?/.exec(value.trim())
  if (!m) return null
  const [, y, mo, d, hh = '00', mm = '00', ss = '00'] = m
  const dt = new Date(Date.UTC(+y, +mo - 1, +d, +hh, +mm, +ss))
  return Number.isNaN(dt.getTime()) ? null : dt
}

function parseAttendee(line) {
  const value = line.slice(line.indexOf(':') + 1).trim()
  const params = line.slice(0, line.indexOf(':'))
  const cn = /CN=("([^"]*)"|([^;:]*))/i.exec(params)
  const name = (cn?.[2] ?? cn?.[3] ?? '').trim()
  const email = /mailto:([^\s;,]+)/i.exec(value)?.[1]?.toLowerCase() || null
  const declined = /PARTSTAT=DECLINED/i.test(params)
  return { name, email, declined }
}

/**
 * @returns {{name: string, email: string|null, meetings: number, firstAt: string|null, lastAt: string|null}[]}
 */
export function parseIcs(path, me) {
  const text = unfold(readFileSync(path, 'utf8'))
  const myEmails = new Set(
    [me?.email, ...(Array.isArray(me?.emails) ? me.emails : [])].filter(Boolean).map((e) => String(e).toLowerCase())
  )
  const people = new Map()

  for (const block of text.split('BEGIN:VEVENT').slice(1)) {
    const body = block.split('END:VEVENT')[0]
    let start = null
    const attendees = []
    for (const line of body.split('\n')) {
      if (/^DTSTART/i.test(line)) start = parseIcsDate(line.slice(line.indexOf(':') + 1))
      else if (/^ATTENDEE/i.test(line)) attendees.push(parseAttendee(line))
      else if (/^ORGANIZER/i.test(line)) attendees.push(parseAttendee(line))
    }
    if (!start || attendees.length < 2) continue

    const iso = start.toISOString()
    for (const a of attendees) {
      if (a.declined) continue
      if (!a.name && !a.email) continue
      if (a.email && myEmails.has(a.email)) continue
      const key = a.email || a.name.toLowerCase()
      let p = people.get(key)
      if (!p) { p = { name: a.name || a.email, email: a.email, meetings: 0, firstAt: null, lastAt: null }; people.set(key, p) }
      p.meetings++
      if (a.name && (!p.name || p.name.includes('@'))) p.name = a.name
      if (!p.firstAt || iso < p.firstAt) p.firstAt = iso
      if (!p.lastAt || iso > p.lastAt) p.lastAt = iso
    }
  }

  // случайные единичные пересечения на больших встречах — не сигнал
  return [...people.values()].filter((p) => p.meetings >= 1 && p.name)
}
