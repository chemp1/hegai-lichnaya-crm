/**
 * Где что лежит и как читается. Всё — обычные файлы в папке репозитория,
 * никакой базы: их можно открыть глазами, скопировать и удалить.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// CRM_HOME и CRM_NOW нужны тестам: отдельная папка данных и фиксированная «сегодняшняя» дата.
export const ROOT = process.env.CRM_HOME
  ? resolve(process.env.CRM_HOME)
  : resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
export const now = () => (process.env.CRM_NOW ? new Date(process.env.CRM_NOW) : new Date())
export const DATA_DIR = join(ROOT, 'data')
export const OUT_DIR = join(ROOT, 'out')
export const CORPUS_DIR = join(OUT_DIR, 'corpus')
export const BATCH_DIR = join(OUT_DIR, 'batches')

export const CONTACTS = join(OUT_DIR, 'contacts.jsonl')
export const VERDICTS = join(OUT_DIR, 'verdicts.jsonl')
export const CIRCLES = join(OUT_DIR, 'circles.json')
export const MANUAL = join(OUT_DIR, 'manual.json')
export const QUEUE = join(OUT_DIR, 'queue.json')
export const REPORT = join(OUT_DIR, 'report.html')
export const VOICE = join(ROOT, 'voice.md')

/**
 * Ошибку показываем человеку одной фразой, а не стеком вызовов: эти скрипты
 * запускают люди, которые терминал видят второй раз в жизни.
 */
export function friendlyErrors() {
  const show = (e) => {
    console.error('\n' + (e?.message || String(e)) + '\n')
    process.exit(1)
  }
  process.on('uncaughtException', show)
  process.on('unhandledRejection', show)
}

export function ensureDir(dir) {
  mkdirSync(dir, { recursive: true })
  return dir
}

export function readJsonl(path) {
  if (!existsSync(path)) return []
  const out = []
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const s = line.trim()
    if (s) out.push(JSON.parse(s))
  }
  return out
}

export function writeJsonl(path, rows) {
  ensureDir(dirname(path))
  writeFileSync(path, rows.map((r) => JSON.stringify(r)).join('\n') + (rows.length ? '\n' : ''))
}

export function appendJsonl(path, rows) {
  ensureDir(dirname(path))
  appendFileSync(path, rows.map((r) => JSON.stringify(r)).join('\n') + (rows.length ? '\n' : ''))
}

export function readJson(path, fallback = null) {
  if (!existsSync(path)) return fallback
  try { return JSON.parse(readFileSync(path, 'utf8')) } catch { return fallback }
}

export function writeJson(path, value) {
  ensureDir(dirname(path))
  writeFileSync(path, JSON.stringify(value, null, 2) + '\n')
}

/** Ищет экспорт, если путь не указан явно. */
export function findExport(explicit) {
  if (explicit) {
    if (!existsSync(explicit)) throw new Error(`Файла нет: ${explicit}`)
    return explicit
  }
  const candidates = [join(DATA_DIR, 'result.json')]
  if (existsSync(DATA_DIR)) {
    for (const entry of readdirSync(DATA_DIR, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.endsWith('.json')) candidates.push(join(DATA_DIR, entry.name))
      if (entry.isDirectory()) candidates.push(join(DATA_DIR, entry.name, 'result.json'))
    }
  }
  for (const c of candidates) if (existsSync(c)) return c
  throw new Error(
    'Не нашёл экспорт Telegram.\n' +
    `Положи result.json в папку data/ (${DATA_DIR}) или укажи путь:\n` +
    '  node scripts/import.mjs /путь/к/result.json\n\n' +
    'Как получить экспорт — в файле КАК-НАЧАТЬ.md'
  )
}

/** Аргументы вида --limit=10 и флаги --apply. */
export function parseArgs(argv = process.argv.slice(2)) {
  const flags = new Set()
  const opts = {}
  const positional = []
  for (const a of argv) {
    if (a.startsWith('--')) {
      const [k, v] = a.slice(2).split('=')
      if (v === undefined) flags.add(k)
      else opts[k] = v
    } else positional.push(a)
  }
  return { flags, opts, positional }
}

export const plural = (n, one, few, many) => {
  const mod10 = n % 10, mod100 = n % 100
  if (mod10 === 1 && mod100 !== 11) return `${n} ${one}`
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return `${n} ${few}`
  return `${n} ${many}`
}
