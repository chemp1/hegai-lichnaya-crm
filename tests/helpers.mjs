// Общие помощники тестов: отдельная папка данных на каждый прогон, фиксированная дата.
import { mkdtempSync, mkdirSync, copyFileSync, readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

export const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const FIXTURE = join(REPO, 'tests', 'fixtures', 'result.json')
export const NOW = '2026-08-27T12:00:00Z'

export function makeHome() {
  const home = mkdtempSync(join(tmpdir(), 'pcrm-'))
  mkdirSync(join(home, 'data'))
  copyFileSync(FIXTURE, join(home, 'data', 'result.json'))
  return home
}

export function run(home, script, ...args) {
  const r = spawnSync(process.execPath, [join(REPO, 'scripts', script), ...args], {
    env: { ...process.env, CRM_HOME: home, CRM_NOW: NOW },
    encoding: 'utf8',
  })
  return { code: r.status, out: r.stdout, err: r.stderr }
}

export const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'))

/** Вердикты «модели» для вымышленных людей: вместо настоящего Claude в тестах. */
const KIND = {
  'Мама': ['personal', 1], 'Анна Ким': ['personal', 1], 'Дмитрий Соколов': ['partner', 1],
  'Игорь Лебедев': ['partner', 2], 'Ольга Титова': ['partner', 1], 'Сергей Волков': ['partner', 1],
  'Марина Гусева': ['partner', 2], 'Кирилл Ершов': ['partner', 2], 'Наталья Белова': ['partner', 3],
  'Артём Зайцев': ['partner', 1], 'Виктор Панов': ['mentor', 2], 'Елена Морозова': ['mentor', 2],
  'Роман Дьяков': ['follower', 2], 'Юлия Савина': ['follower', 2], 'Никита Орлов': ['follower', 3],
}
export function writeVerdicts(home) {
  const bdir = join(home, 'out', 'batches')
  for (const f of readdirSync(bdir).filter((f) => /^batch-\d+\.json$/.test(f))) {
    const b = readJson(join(bdir, f))
    const list = b.contacts.map((c) => {
      const k = KIND[c.name]
      if (/Доставка|Клиника|Барбершоп/.test(c.name)) {
        return { id: c.id, relationship: 'service', circle_type: null, circle_level: null, confidence: 0.9, reason: 'сервис' }
      }
      return { id: c.id, relationship: 'relation', circle_type: k ? k[0] : 'partner', circle_level: k ? k[1] : 3, confidence: 0.7, reason: 'тестовый вердикт' }
    })
    writeFileSync(join(home, 'out', 'verdicts', f), JSON.stringify(list))
  }
}
