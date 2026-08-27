/**
 * Google Contacts (CSV из Takeout или экспорта contacts.google.com) —
 * необязательный источник: даёт почту и телефон к людям, которые уже нашлись
 * в телеге. Новых контактов отсюда не заводим: адресная книга полна визиток,
 * с которыми никогда не было ни одного разговора.
 */
import { readFileSync } from 'node:fs'

/** CSV с кавычками, запятыми и переносами внутри полей. */
export function parseCsv(text) {
  const rows = []
  let row = []
  let field = ''
  let quoted = false
  const src = text.replace(/^﻿/, '').replace(/\r\n/g, '\n')

  for (let i = 0; i < src.length; i++) {
    const c = src[i]
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') { field += '"'; i++ }
        else quoted = false
      } else field += c
      continue
    }
    if (c === '"') { quoted = true; continue }
    if (c === ',') { row.push(field); field = ''; continue }
    if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; continue }
    field += c
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row) }
  return rows
}

const pick = (headers, row, ...names) => {
  for (const n of names) {
    const idx = headers.indexOf(n)
    if (idx >= 0 && row[idx]) return row[idx].trim()
  }
  return ''
}

export function parseContactsCsv(path) {
  const rows = parseCsv(readFileSync(path, 'utf8'))
  if (!rows.length) return []
  const headers = rows[0].map((h) => h.trim())
  const out = []
  for (const row of rows.slice(1)) {
    if (!row.length) continue
    const name =
      pick(headers, row, 'Name', 'File As') ||
      [pick(headers, row, 'First Name', 'Given Name'), pick(headers, row, 'Last Name', 'Family Name')]
        .filter(Boolean).join(' ')
    if (!name) continue
    const email = pick(headers, row, 'E-mail 1 - Value', 'E-mail Address').split(' ::: ')[0].toLowerCase() || null
    const phone = pick(headers, row, 'Phone 1 - Value').split(' ::: ')[0] || null
    out.push({ name, email, phone })
  }
  return out
}
