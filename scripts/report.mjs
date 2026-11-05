#!/usr/bin/env node
/**
 * Шаг 2в: отчёт по кругам — один HTML-файл, который открывается двойным кликом.
 *
 *   node scripts/report.mjs
 *
 * Файл самодостаточный: ни интернета, ни шрифтов, ни библиотек. Его можно
 * положить в архив, открыть через год и всё будет на месте.
 */
import { existsSync } from 'node:fs'
import { writeFileSync } from 'node:fs'
import { friendlyErrors, CIRCLES, REPORT, readJson, plural } from './lib/store.mjs'
import {
  CIRCLE_TYPES, CIRCLE_TYPE_LABELS,
  CIRCLE1_MIN_ACTIVE_DAYS_90, COOLING_DEMOTE_TO_3_DAYS, CIRCLE1_MAX_SILENCE_DAYS,
  GUARDRAIL_MIN_ACTIVE_MONTHS_24, ONE_WAY_MIN_MSGS,
  COOL_W1_MIN_PEAK_DAYS, COOL_W2_MAX_DAYS, WARM_W2_MIN_DAYS, WARM_W1_MAX_DAYS,
} from './lib/circles.mjs'

friendlyErrors()

if (!existsSync(CIRCLES)) {
  console.error('Сначала: node scripts/apply.mjs')
  process.exit(1)
}

const data = readJson(CIRCLES)
const { stats, contacts, owner } = data
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const nf = (n) => Number(n || 0).toLocaleString('ru-RU')

const TYPE_VAR = { mentor: 'mentor', partner: 'partner', follower: 'follower', personal: 'personal' }

// ── кольца ──
function rings() {
  const cx = 205, cy = 205
  // подписи ставим внутри каждого пояса, у его верхней кромки
  const bands = [
    { r: 196, label: 'вне кругов', count: stats.outside, dashed: true, pad: 22 },
    { r: 152, label: '3-й круг', count: stats.by_level[3], pad: 22 },
    { r: 104, label: '2-й круг', count: stats.by_level[2], pad: 21 },
    { r: 56, label: '1-й круг', count: stats.by_level[1], pad: 19 },
  ]
  const circles = bands.map((b, i) => {
    const opacity = 0.045 * (bands.length - i)
    return `<circle cx="${cx}" cy="${cy}" r="${b.r}" fill="var(--ink)" fill-opacity="${b.dashed ? 0 : opacity.toFixed(3)}" ` +
      `stroke="var(--${b.dashed ? 'grid' : 'baseline'})" stroke-width="1"${b.dashed ? ' stroke-dasharray="4 5"' : ''}/>`
  }).join('\n    ')

  const labels = bands.map((b) => {
    const y = cy - b.r + b.pad
    return `<text class="ring-count" x="${cx}" y="${y}" text-anchor="middle">${nf(b.count)}</text>` +
      `<text class="ring-label" x="${cx}" y="${y + 14}" text-anchor="middle">${esc(b.label)}</text>`
  }).join('\n    ')

  return `<svg viewBox="0 0 410 410" width="100%" style="max-width:380px" role="img"
      aria-label="Концентрические круги сети: первый, второй, третий круг и контакты вне кругов">
    ${circles}
    <circle cx="${cx}" cy="${cy}" r="4.5" fill="var(--ink)"/>
    <text class="ring-label" x="${cx}" y="${cy + 20}" text-anchor="middle">ты</text>
    ${labels}
  </svg>`
}

// ── матрица ──
function matrix() {
  const rowsData = [...CIRCLE_TYPES.map((t) => [t, CIRCLE_TYPE_LABELS[t]]), ['untyped', 'Без типа']]
  let max = 1
  for (const [t] of rowsData) for (const l of [1, 2, 3]) max = Math.max(max, stats.matrix[t][l])
  const cell = (t, l) => {
    const v = stats.matrix[t][l]
    const o = v ? (0.12 + 0.68 * (v / max)).toFixed(2) : 0
    return `<td class="cell"><i class="fill" style="--o:${o}"></i><span>${v || '—'}</span></td>`
  }
  const rows = rowsData.map(([t, label]) => {
    const total = [1, 2, 3].reduce((s, l) => s + stats.matrix[t][l], 0)
    const dot = t === 'untyped' ? '' : `<i class="dot" style="background:var(--${TYPE_VAR[t]})"></i>`
    return `<tr class="${t === 'untyped' ? 'untyped' : ''}"><th>${dot}${label}</th>${cell(t, 1)}${cell(t, 2)}${cell(t, 3)}<td class="total">${total || '—'}</td></tr>`
  }).join('\n      ')
  const totals = [1, 2, 3].map((l) => `<td>${stats.by_level[l]}</td>`).join('')
  return `<div class="matrix-wrap"><table class="matrix">
      <thead><tr><th>Тип отношения</th><th>1-й круг</th><th>2-й круг</th><th>3-й круг</th><th>Всего</th></tr></thead>
      <tbody>
      ${rows}
      <tr class="total-row"><th>Всего</th>${totals}<td>${stats.in_circles}</td></tr>
      </tbody></table></div>`
}

// ── столбики по типам ──
function typeBars() {
  const items = CIRCLE_TYPES.map((t) => ({
    t, label: CIRCLE_TYPE_LABELS[t],
    n: [1, 2, 3].reduce((s, l) => s + stats.matrix[t][l], 0),
  })).sort((a, b) => b.n - a.n)
  const max = Math.max(1, ...items.map((i) => i.n))
  return `<div class="bars">` + items.map((i) =>
    `<div class="bar-row"><span class="lbl"><i class="dot" style="background:var(--${TYPE_VAR[i.t]})"></i>${i.label}</span>` +
    `<span class="bar-track" style="background:var(--wash)"><i style="width:${(100 * i.n / max).toFixed(1)}%;background:var(--${TYPE_VAR[i.t]})"></i></span>` +
    `<span class="num">${i.n}</span></div>`
  ).join('') + `</div>`
}

// ── спарклайн по месяцам ──
function spark(months) {
  const last = (months || []).slice(-12)
  if (!last.length) return ''
  const max = Math.max(1, ...last.map((m) => m.days))
  return `<span class="spark">` + last.map((m) =>
    `<i class="${m.days ? '' : 'zero'}" style="height:${Math.max(2, Math.round(28 * m.days / max))}px" title="${m.ym}: ${m.days} д"></i>`
  ).join('') + `</span>`
}

function transitRows(kind) {
  const rows = contacts
    .filter((c) => c.transit === kind)
    .sort((a, b) => b.msgs - a.msgs)
    .slice(0, 12)
  if (!rows.length) return `<p class="sec-note">Никого — за последний год динамика ровная.</p>`
  return `<div class="transit-list">` + rows.map((c) => {
    const level = c.circle_level ? `${c.circle_level}-й круг` : 'вне кругов'
    const when = c.last_at ? c.last_at.slice(0, 7) : '—'
    return `<div class="t-row"><span><span class="t-name">${esc(c.name)}</span>` +
      `<span class="t-meta"> · ${level}${c.circle_type ? ' · ' + CIRCLE_TYPE_LABELS[c.circle_type] : ''}</span></span>` +
      spark(c.months) +
      `<span class="t-nums">${nf(c.msgs)} сообщ. · посл. ${when}</span></div>`
  }).join('') + `</div>`
}

// ── наблюдения ──
function observations() {
  const out = []
  const typed = stats.typed
  const followers = [1, 2, 3].reduce((s, l) => s + stats.matrix.follower[l], 0)
  const partners = [1, 2, 3].reduce((s, l) => s + stats.matrix.partner[l], 0)
  const mentors = [1, 2, 3].reduce((s, l) => s + stats.matrix.mentor[l], 0)

  out.push(`Из <b>${nf(stats.total)}</b> диалогов живыми отношениями оказались <b>${nf(stats.in_circles)}</b>. ` +
    `Остальные — сервис, рассылки и разовые касания: они занимали место в телеге, но не в сети.`)
  if (stats.by_level[3] > stats.by_level[1] + stats.by_level[2]) {
    out.push(`Третий круг (<b>${nf(stats.by_level[3])}</b>) больше первых двух вместе взятых — это нормальная форма сети: ` +
      `ближний контур физически не может быть широким.`)
  }
  if (mentors === 0) {
    out.push(`<b>Наставников не нашлось ни одного.</b> Это не значит, что их нет — это значит, что за советом ` +
      `ты в переписке ни к кому не обращаешься. Самая частая дыра в личной сети.`)
  } else if (mentors < partners / 5) {
    out.push(`Наставников <b>${mentors}</b> против <b>${partners}</b> партнёров. Сеть, из которой почти нечему учиться.`)
  }
  if (followers > partners) {
    out.push(`Последователей (<b>${followers}</b>) больше, чем партнёров (<b>${partners}</b>): ` +
      `ты больше отдаёшь, чем обмениваешься. Это устойчиво ровно до тех пор, пока хватает сил.`)
  }
  if (stats.cooled) {
    out.push(`<b>${plural(stats.cooled, 'связь остыла', 'связи остыли', 'связей остыли')}</b>: плотное общение в прошлом и ` +
      `тишина последние месяцы. Это самый дешёвый источник контактов — возвращать проще, чем заводить.`)
  }
  if (stats.heating) {
    out.push(`<b>${plural(stats.heating, 'связь разгорается', 'связи разгораются', 'связей разгораются')}</b> — свежая плотность без длинной истории. ` +
      `Момент, когда отношения либо закрепляются, либо гаснут.`)
  }
  if (stats.guarded) {
    out.push(`Рамки поверх модели поправили <b>${nf(stats.guarded)}</b> ${plural(stats.guarded, 'вердикт', 'вердикта', 'вердиктов').split(' ')[1]}: ` +
      `там, где разбор смысла разошёлся с фактами частоты, победили факты.`)
  }
  return `<ul class="obs">` + out.map((o) => `<li>${o}</li>`).join('') + `</ul>`
}

// ── список контактов ──
function contactList() {
  const rows = contacts.map((c) => {
    const lvl = c.circle_level ? String(c.circle_level) : 'out'
    const badges = []
    if (c.circle_level) badges.push(`<span class="badge">${c.circle_level}-й круг</span>`)
    else badges.push(`<span class="badge">${c.relationship === 'service' ? 'сервис' : 'вне кругов'}</span>`)
    if (c.circle_type) badges.push(`<span class="badge"><i class="dot" style="background:var(--${TYPE_VAR[c.circle_type]})"></i>${CIRCLE_TYPE_LABELS[c.circle_type]}</span>`)
    if (c.transit === 'cooled') badges.push(`<span class="badge">остыл</span>`)
    if (c.transit === 'heating') badges.push(`<span class="badge">разгорается</span>`)
    if (c.verdict_source === 'manual') badges.push(`<span class="badge">правка вручную</span>`)

    const meta = [
      `${nf(c.msgs)} сообщ.`,
      c.meetings ? `${plural(c.meetings, 'встреча', 'встречи', 'встреч')}` : null,
      c.calls ? `${plural(c.calls, 'звонок', 'звонка', 'звонков')}` : null,
      c.days_since_last != null ? `молчание ${plural(c.days_since_last, 'день', 'дня', 'дней')}` : null,
    ].filter(Boolean).join(' · ')

    const conf = c.confidence != null ? ` <span class="conf">уверенность ${Number(c.confidence).toFixed(1)}</span>` : ''
    return `<article class="c-row" data-lvl="${lvl}" data-type="${c.circle_type || ''}" data-transit="${c.transit || ''}" data-name="${esc((c.name || '').toLowerCase())}">
      <div><div class="c-name">${esc(c.name)}</div><div class="c-meta">${meta}</div></div>
      <div class="c-side"><div class="badges">${badges.join('')}</div></div>
      ${c.reason ? `<div class="c-reason">${esc(c.reason)}${conf}</div>` : ''}
    </article>`
  }).join('\n')
  return rows
}

const html = `<!doctype html>
<html lang="ru"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Круги нетворкинга${owner ? ` — ${esc(owner)}` : ''}</title>
<style>
:root{
  color-scheme: light;
  --page:#f9f9f7; --surface:#fcfcfb; --ink:#0b0b0b; --ink-2:#52514e; --muted:#898781;
  --grid:#e1e0d9; --baseline:#c3c2b7; --ring:rgba(11,11,11,0.10);
  --mentor:#2a78d6; --partner:#eb6834; --follower:#1baf7a; --personal:#eda100;
  --seq-400:#3987e5; --wash:rgba(11,11,11,0.04);
}
@media (prefers-color-scheme: dark){
  :root:not([data-theme="light"]){
    color-scheme: dark;
    --page:#0d0d0d; --surface:#1a1a19; --ink:#fff; --ink-2:#c3c2b7; --muted:#898781;
    --grid:#2c2c2a; --baseline:#383835; --ring:rgba(255,255,255,0.10);
    --mentor:#3987e5; --partner:#d95926; --follower:#199e70; --personal:#c98500;
    --seq-400:#2a78d6; --wash:rgba(255,255,255,0.06);
  }
}
*{box-sizing:border-box}
body{margin:0;background:var(--page);color:var(--ink);font:15px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif}
.wrap{max-width:1060px;margin:0 auto;padding:40px 20px 80px}
.eyebrow{font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:var(--muted);margin:0 0 10px}
h1{font-size:clamp(26px,4vw,36px);line-height:1.15;margin:0 0 10px;text-wrap:balance;font-weight:750}
.sub{color:var(--ink-2);max-width:62ch;margin:0}
.sub b{color:var(--ink)}
h2{font-size:20px;margin:0 0 4px;font-weight:700}
.sec-note{color:var(--muted);font-size:13px;margin:0 0 16px}
section{margin-top:52px}
.hero{display:flex;gap:28px;align-items:stretch;flex-wrap:wrap;margin-top:32px}
.rings-card,.card{background:var(--surface);border:1px solid var(--ring);border-radius:10px;padding:20px}
.rings-card{flex:1 1 380px;display:flex;align-items:center;justify-content:center}
.tiles{flex:1 1 300px;display:grid;grid-template-columns:1fr 1fr;grid-auto-rows:min-content;align-content:center;gap:12px}
.tile{background:var(--surface);border:1px solid var(--ring);border-radius:10px;padding:16px 18px;display:flex;flex-direction:column;justify-content:center}
.tile .v{font-size:30px;font-weight:750;line-height:1.1;font-variant-numeric:tabular-nums}
.tile .k{font-size:12.5px;color:var(--ink-2);margin-top:4px}
.tile .hint{font-size:11.5px;color:var(--muted);margin-top:2px}
svg text{font:12px system-ui,-apple-system,sans-serif;fill:var(--ink-2)}
svg .ring-count{font-weight:700;font-size:14px;fill:var(--ink);font-variant-numeric:tabular-nums}
svg .ring-label{font-size:11px;fill:var(--muted);letter-spacing:.05em;text-transform:uppercase}
table{border-collapse:collapse;width:100%;background:var(--surface)}
.matrix-wrap{overflow-x:auto;border:1px solid var(--ring);border-radius:10px}
.matrix th,.matrix td{padding:10px 14px;text-align:right;font-variant-numeric:tabular-nums;border-top:1px solid var(--grid)}
.matrix thead th{border-top:none;font-size:12px;letter-spacing:.05em;text-transform:uppercase;color:var(--muted);font-weight:600}
.matrix th:first-child,.matrix td:first-child{text-align:left}
.matrix td.cell{position:relative}
.matrix td.cell .fill{position:absolute;inset:3px;border-radius:4px;background:var(--seq-400);opacity:var(--o,0)}
.matrix td.cell span{position:relative}
.matrix td.total,.matrix tr.total-row td{font-weight:700}
.matrix tr.untyped td{color:var(--ink-2)}
.dot{display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:7px}
.bars{display:grid;gap:10px}
.bar-row{display:grid;grid-template-columns:170px 1fr 56px;gap:12px;align-items:center}
.bar-row .lbl{font-size:13.5px}
.bar-track{height:18px;border-radius:4px;position:relative}
.bar-track i{position:absolute;left:0;top:0;bottom:0;border-radius:4px;display:block}
.bar-row .num{font-variant-numeric:tabular-nums;font-weight:650;text-align:right}
.obs{display:grid;gap:10px;margin:0;padding:0;list-style:none;max-width:74ch}
.obs li{padding-left:18px;position:relative;color:var(--ink-2)}
.obs li::before{content:"";position:absolute;left:0;top:.55em;width:7px;height:7px;border-radius:50%;background:var(--baseline)}
.obs b{color:var(--ink)}
.filters{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:14px}
.filters .group{display:flex;gap:6px;flex-wrap:wrap}
.chip{border:1px solid var(--grid);background:var(--surface);color:var(--ink-2);border-radius:999px;padding:5px 13px;font-size:13px;cursor:pointer;font-family:inherit}
.chip:hover{background:var(--wash)}
.chip.on{background:var(--ink);color:var(--page);border-color:var(--ink)}
.search{flex:1 1 180px;min-width:160px;border:1px solid var(--grid);background:var(--surface);color:var(--ink);border-radius:8px;padding:7px 12px;font:inherit;font-size:13.5px}
.count-note{font-size:13px;color:var(--muted);margin:0 0 10px}
.list{display:grid;gap:8px}
.c-row{background:var(--surface);border:1px solid var(--ring);border-radius:10px;padding:12px 16px;display:grid;grid-template-columns:minmax(0,1fr) auto;gap:4px 16px}
.c-row:hover{border-color:var(--baseline)}
.c-name{font-weight:650}
.c-reason{grid-column:1/-1;color:var(--ink-2);font-size:13.5px;border-top:1px dashed var(--grid);padding-top:7px;margin-top:4px}
.conf{color:var(--muted);font-size:12px;white-space:nowrap}
.c-side{text-align:right;display:flex;flex-direction:column;align-items:flex-end;gap:4px}
.badges{display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end}
.badge{font-size:12px;border:1px solid var(--grid);border-radius:999px;padding:2px 10px;color:var(--ink-2);white-space:nowrap}
.badge .dot{width:7px;height:7px;margin-right:5px}
.c-meta{font-size:12px;color:var(--muted);font-variant-numeric:tabular-nums;margin-top:2px}
.more{margin-top:14px;width:100%;padding:10px;border:1px solid var(--grid);border-radius:8px;background:var(--surface);color:var(--ink);font:inherit;font-size:14px;cursor:pointer}
.more:hover{background:var(--wash)}
.transit-list{display:grid;gap:2px}
.t-row{display:grid;grid-template-columns:minmax(140px,1fr) auto auto;gap:4px 18px;align-items:center;padding:8px 0;border-top:1px dashed var(--grid)}
.t-row:first-child{border-top:none}
.t-name{font-weight:600;font-size:13.5px}
.t-meta{font-size:12px;color:var(--muted)}
.spark{display:flex;align-items:flex-end;gap:2px;height:30px}
.spark i{width:7px;border-radius:2px 2px 0 0;background:var(--seq-400);display:block;min-height:2px}
.spark i.zero{background:var(--grid)}
.t-nums{font-size:12.5px;color:var(--ink-2);text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.method{color:var(--ink-2);font-size:13.5px;max-width:74ch}
.method h3{font-size:15px;color:var(--ink);margin:22px 0 6px}
.method code{background:var(--wash);padding:1px 5px;border-radius:4px;font-size:12.5px}
.two{display:grid;grid-template-columns:1fr 1fr;gap:28px}
@media(max-width:760px){.two{grid-template-columns:minmax(0,1fr)}.bar-row{grid-template-columns:130px 1fr 44px}.t-row{grid-template-columns:minmax(0,1fr) auto}.t-nums{grid-column:1/-1;text-align:left;white-space:normal}}
footer{margin-top:64px;padding-top:20px;border-top:1px solid var(--grid);color:var(--muted);font-size:13px}
</style></head>
<body><div class="wrap">

<p class="eyebrow">Аудит связей · личная CRM</p>
<h1>Круги нетворкинга${owner ? ` — ${esc(owner)}` : ''}</h1>
<p class="sub">Личная сеть из переписки в телеграме${stats.total ? `: <b>${nf(stats.total)}</b> диалогов` : ''}.
Круг близости выносит модель по <b>содержанию</b> каждого разговора, а не по частоте — частота врёт в обе стороны:
служба доставки пишет чаще, чем мама. Частотные метрики поданы модели как факты, поверх — жёсткие рамки.
Сервис и транзакции остаются вне кругов. У каждого вердикта есть обоснование.</p>

<div class="hero">
  <div class="rings-card">${rings()}</div>
  <div class="tiles">
    <div class="tile"><div class="v">${nf(stats.in_circles)}</div><div class="k">в кругах</div><div class="hint">живые отношения, не сервис</div></div>
    <div class="tile"><div class="v">${nf(stats.typed)}</div><div class="k">с типом отношения</div><div class="hint">разбор по содержанию</div></div>
    <div class="tile"><div class="v">${nf(stats.by_level[1])}</div><div class="k">в первом круге</div><div class="hint">ближний контур</div></div>
    <div class="tile"><div class="v">${nf(stats.outside)}</div><div class="k">вне кругов</div><div class="hint">тишина, сервис, разовое</div></div>
  </div>
</div>

<section>
  <h2>Матрица аудита: тип × круг</h2>
  <p class="sec-note">Та же сводка, которую в упражнении заполняют руками. «Без типа» — те, у кого переписки не хватило на вердикт о типе.</p>
  ${matrix()}
</section>

<section class="two">
  <div>
    <h2>Типы отношений</h2>
    <p class="sec-note">Кто эти люди тебе — по направлению ценности и инициации.</p>
    ${typeBars()}
  </div>
  <div>
    <h2>Наблюдения</h2>
    <p class="sec-note">Что видно в цифрах.</p>
    ${observations()}
  </div>
</section>

<section>
  <h2>Транзиты: кто остыл, кто разгорается</h2>
  <p class="sec-note">Динамика за 12 месяцев по активным дням переписки. Остывшие деловые связи автоматически понижены в третий круг; «Личная жизнь» от остывания защищена — близкие живут офлайн.</p>
  <div class="two">
    <div><h3 style="font-size:15px;margin:0 0 10px">Остыли</h3>${transitRows('cooled')}</div>
    <div><h3 style="font-size:15px;margin:0 0 10px">Разгораются</h3>${transitRows('heating')}</div>
  </div>
</section>

<section>
  <h2>Контакты по кругам</h2>
  <p class="sec-note">Главное для проверки: читай обоснования и отмечай, где модель ошиблась. Правки — командой <code>/circles правка Имя круг 2</code>.</p>
  <div class="filters">
    <div class="group" data-filter="lvl">
      <button class="chip on" data-v="">Все</button>
      <button class="chip" data-v="1">1-й круг</button>
      <button class="chip" data-v="2">2-й круг</button>
      <button class="chip" data-v="3">3-й круг</button>
      <button class="chip" data-v="out">Вне кругов</button>
    </div>
    <div class="group" data-filter="type">
      ${CIRCLE_TYPES.map((t) => `<button class="chip" data-v="${t}">${CIRCLE_TYPE_LABELS[t]}</button>`).join('')}
    </div>
    <input class="search" type="search" placeholder="поиск по имени" aria-label="Поиск по имени">
  </div>
  <p class="count-note" id="count"></p>
  <div class="list" id="list">
${contactList()}
  </div>
  <button class="more" id="more">Показать ещё</button>
</section>

<section>
  <h2>Методика</h2>
  <div class="method">
    <h3>Круг близости — частота × смысл</h3>
    <p>Частота сама по себе врёт в обе стороны: салон, куда ты ходишь стричься, пишет каждый месяц, а близкий друг —
    четыре раза в год. Поэтому круг выносит модель по <b>содержанию</b>: ей отдают выжимку диалога (начало знакомства
    и свежий хвост) и частотные метрики как факты — активные дни и месяцы, кто инициирует, объём с каждой стороны.</p>
    <p><b>Круг 1</b> — ближний контур: почти ежедневное общение или явная близость (семья, лучшие друзья, ядро команды);
    редкая переписка при явной близости круг не понижает.
    <b>Круг 2</b> — регулярные живые отношения: примерно раз в месяц и с реальным содержанием, не только логистика.
    <b>Круг 3</b> — редкие, но живые: пару раз в год, взаимно.
    <b>Вне кругов</b> — тишина, разовые касания, односторонние рассылки и сервис (запись, бронь, доставка, поддержка),
    даже частый.</p>
    <h3>Рамки поверх модели</h3>
    <p>Переписка почти каждый день (<code>≥${CIRCLE1_MIN_ACTIVE_DAYS_90}</code> активных дней за 90) гарантирует первый круг.
    Меньше <code>${GUARDRAIL_MIN_ACTIVE_MONTHS_24}</code> активных месяцев за 24 и ни одной встречи — не ближе третьего.
    Односторонний диалог при <code>≥${ONE_WAY_MIN_MSGS}</code> сообщениях — рассылка, вне кругов.
    Тишина дольше <code>${COOLING_DEMOTE_TO_3_DAYS}</code> дней роняет из первых двух кругов в третий;
    первый круг требует касания не старше <code>${CIRCLE1_MAX_SILENCE_DAYS}</code> дней.
    <b>Исключение — «Личная жизнь»</b>: семью и близких тишина в телеге не понижает, их близость живёт офлайн.</p>
    <h3>Транзиты</h3>
    <p>Окно W1 — месяцы −12…−4, окно W2 — последние три.
    <b>Остыл</b> — в W1 был плотный месяц (<code>≥${COOL_W1_MIN_PEAK_DAYS}</code> активных дней), в W2 <code>≤${COOL_W2_MAX_DAYS}</code> активных дней.
    <b>Разгорается</b> — в W2 <code>≥${WARM_W2_MIN_DAYS}</code> активных дней при <code>≤${WARM_W1_MAX_DAYS}</code> в W1.</p>
    <h3>Что здесь не считается</h3>
    <p>Группы и каналы, боты, «Избранное» и служебные аккаунты Telegram в сеть не входят. Люди, с которыми меньше трёх
    сообщений за всю историю, разбираются формулой, а не моделью: по двум репликам судить не о чем.</p>
  </div>
</section>

<footer>
  Собрано ${new Date(data.generated_at).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' })}
  скиллами личной CRM. Данные не покидали этот компьютер.
</footer>

</div>
<script>
(function(){
  var PAGE = 60, shown = PAGE;
  var filters = { lvl: '', type: '', q: '' };
  var list = document.getElementById('list');
  var rows = Array.prototype.slice.call(list.children);
  var more = document.getElementById('more');
  var count = document.getElementById('count');

  function matches(r){
    if (filters.lvl && r.dataset.lvl !== filters.lvl) return false;
    if (filters.type && r.dataset.type !== filters.type) return false;
    if (filters.q && r.dataset.name.indexOf(filters.q) === -1) return false;
    return true;
  }
  function render(){
    var n = 0, visible = 0;
    for (var i = 0; i < rows.length; i++){
      var ok = matches(rows[i]);
      if (ok) { visible++; rows[i].style.display = visible <= shown ? '' : 'none'; }
      else rows[i].style.display = 'none';
    }
    count.textContent = visible + ' из ' + rows.length + (visible > shown ? ' · показано ' + shown : '');
    more.style.display = visible > shown ? '' : 'none';
  }
  document.querySelectorAll('.filters .group').forEach(function(g){
    g.addEventListener('click', function(e){
      var b = e.target.closest('.chip'); if (!b) return;
      var key = g.dataset.filter;
      var v = b.dataset.v;
      if (filters[key] === v && v) { filters[key] = ''; b.classList.remove('on'); }
      else {
        filters[key] = v;
        g.querySelectorAll('.chip').forEach(function(c){ c.classList.toggle('on', c === b); });
      }
      if (key === 'type' && !filters.type) g.querySelectorAll('.chip').forEach(function(c){ c.classList.remove('on'); });
      shown = PAGE; render();
    });
  });
  document.querySelector('.search').addEventListener('input', function(e){
    filters.q = e.target.value.trim().toLowerCase(); shown = PAGE; render();
  });
  more.addEventListener('click', function(){ shown += PAGE; render(); });
  render();
})();
</script>
</body></html>
`

writeFileSync(REPORT, html)
console.log(`Отчёт: ${REPORT}`)
console.log('Открой его двойным кликом — это обычный html-файл.')
