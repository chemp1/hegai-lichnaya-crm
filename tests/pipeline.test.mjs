import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { REPO, makeHome, run, readJson, writeVerdicts } from './helpers.mjs'

const lines = (p) => readFileSync(p, 'utf8').trim().split('\n').map((l) => JSON.parse(l))

test('генератор вымышленного экспорта детерминирован и совпадает с лежащим в репозитории', () => {
  const out = join(tmpdir(), `fixture-${process.pid}.json`)
  const r = spawnSync(process.execPath, [join(REPO, 'dev', 'make-fixture.mjs'), out], { encoding: 'utf8' })
  assert.equal(r.status, 0)
  assert.equal(readFileSync(out, 'utf8'), readFileSync(join(REPO, 'tests', 'fixtures', 'result.json'), 'utf8'))
})

test('import: личные диалоги берутся, боты, группы, избранное и служебные аккаунты отсеиваются', () => {
  const home = makeHome()
  const r = run(home, 'import.mjs')
  assert.equal(r.code, 0, r.err)
  const rows = lines(join(home, 'out', 'contacts.jsonl'))
  const names = rows.map((x) => x.name)
  assert.equal(rows.length, 40)
  for (const bad of ['BotFather', 'Telegram', 'Чат сообщества']) assert.ok(!names.includes(bad), bad)
  const mama = rows.find((x) => x.name === 'Мама')
  assert.ok(mama.msgs > 0 && mama.in > 0 && mama.out > 0)
  assert.equal(mama.msgs, mama.in + mama.out)
  assert.equal(readJson(join(home, 'out', 'me.json')).name, 'Ирина Тестова')
  assert.ok(existsSync(join(home, 'out', 'corpus')))
})

test('import: понятная ошибка, если экспорта нет', () => {
  const home = makeHome()
  writeFileSync(join(home, 'data', 'result.json'), '<html>не json</html>')
  const r = run(home, 'import.mjs')
  assert.notEqual(r.code, 0)
  assert.match(r.err, /экспорт|JSON|похож/i)
})

test('prepare: партии по десять, выжимка не длиннее лимита, рассылки закрыты формулой', () => {
  const home = makeHome()
  run(home, 'import.mjs')
  const r = run(home, 'prepare.mjs')
  assert.equal(r.code, 0, r.err)
  const bdir = join(home, 'out', 'batches')
  const files = readdirSync(bdir).filter((f) => /^batch-\d+\.json$/.test(f))
  assert.ok(files.length >= 3)
  let total = 0
  for (const f of files) {
    const b = readJson(join(bdir, f))
    assert.ok(b.contacts.length <= 10)
    total += b.contacts.length
    for (const c of b.contacts) assert.ok(c.corpus.length <= 6100, `${c.name}: ${c.corpus.length}`)
  }
  const pass1 = readJson(join(home, 'out', 'pass1.json'))
  const rows = lines(join(home, 'out', 'contacts.jsonl'))
  const rassylka = rows.find((x) => x.name === 'Мария Рассылкина')
  assert.equal(pass1[rassylka.id].relationship, 'service')
  assert.equal(total + Object.keys(pass1).length, rows.length)
})

test('prepare: в партиях для модели нет телефона, юзернейма и id владельца', () => {
  const home = makeHome()
  run(home, 'import.mjs')
  run(home, 'prepare.mjs')
  const bdir = join(home, 'out', 'batches')
  const all = readdirSync(bdir).map((f) => readFileSync(join(bdir, f), 'utf8')).join('\n')
  for (const secret of ['+70000000000', 'testuser', '777123456']) assert.ok(!all.includes(secret), secret)
  // честная проверка того, что УХОДИТ: имя контакта и текст реплик
  assert.ok(all.includes('Анна Ким'))
})

test('apply: рамки поправляют модель, сервис остаётся вне кругов, матрица сходится', () => {
  const home = makeHome()
  run(home, 'import.mjs'); run(home, 'prepare.mjs'); writeVerdicts(home)
  const r = run(home, 'apply.mjs')
  assert.equal(r.code, 0, r.err)
  const { stats, contacts } = readJson(join(home, 'out', 'circles.json'))
  const by = (n) => contacts.find((c) => c.name === n)
  assert.equal(by('Доставка Вкусно').circle_level, null)
  assert.equal(by('Анна Ким').circle_level, 1)                         // пишут почти каждый день
  assert.equal(by('Ольга Титова').circle_level, 3)                     // 120 дней тишины: модель сказала 1, рамка опустила
  assert.equal(by('Мама').circle_type, 'personal')
  assert.equal(by('Ольга Титова').transit, 'cooled')
  assert.equal(by('Кирилл Ершов').transit, 'heating')
  assert.ok(stats.guarded >= 1)
  const sum = Object.values(stats.matrix).flatMap((m) => Object.values(m)).reduce((a, b) => a + b, 0)
  assert.equal(sum, stats.in_circles)
})

test('set-circle: ручная правка переживает повторный apply', () => {
  const home = makeHome()
  run(home, 'import.mjs'); run(home, 'prepare.mjs'); writeVerdicts(home); run(home, 'apply.mjs')
  const r = run(home, 'set-circle.mjs', 'Игорь Лебедев', '--level=1', '--type=mentor', '--reason=проверка')
  assert.equal(r.code, 0, r.err + r.out)
  run(home, 'apply.mjs')
  const c = readJson(join(home, 'out', 'circles.json')).contacts.find((x) => x.name === 'Игорь Лебедев')
  assert.equal(c.circle_level, 1)
  assert.equal(c.circle_type, 'mentor')
  assert.equal(c.verdict_source, 'manual')
})

test('report, queue, samples: работают на вымышленных данных; отчёт без внешних адресов', () => {
  const home = makeHome()
  run(home, 'import.mjs'); run(home, 'prepare.mjs'); writeVerdicts(home); run(home, 'apply.mjs')
  assert.equal(run(home, 'report.mjs').code, 0)
  const html = readFileSync(join(home, 'out', 'report.html'), 'utf8')
  assert.ok(html.includes('Анна Ким'))
  assert.ok(!/(src|href)\s*=\s*["']https?:/i.test(html), 'отчёт ссылается на внешний адрес')
  assert.ok(!/<script[^>]+src=/i.test(html))
  const q = run(home, 'queue.mjs', '--limit=10')
  assert.equal(q.code, 0, q.err)
  const queue = readJson(join(home, 'out', 'queue.json'))
  assert.ok(queue.items.length > 0 && queue.items.length <= 10)
  const s = run(home, 'samples.mjs')
  assert.equal(s.code, 0, s.err)
  assert.ok(existsSync(join(home, 'out', 'voice-samples.md')))
})

test('в коде скриптов нет сетевых вызовов', () => {
  const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(d, e.name)) : e.name.endsWith('.mjs') ? [join(d, e.name)] : [])
  const bad = /node:(https?|net|tls|dgram|dns|child_process|worker_threads)|\bfetch\s*\(|XMLHttpRequest|WebSocket|require\(/
  for (const f of walk(join(REPO, 'scripts'))) {
    assert.ok(!bad.test(readFileSync(f, 'utf8')), `${f} содержит сетевой или процессный вызов`)
  }
})
