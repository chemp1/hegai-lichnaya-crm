/**
 * Потоковый разбор экспорта Telegram Desktop (result.json).
 *
 * Зачем не JSON.parse: у активного пользователя экспорт личных чатов — сотни
 * мегабайт, а то и гигабайты. JSON.parse требует весь файл одной строкой в
 * памяти и на таком размере просто падает (лимит строки в V8).
 *
 * Здесь файл читается кусками, а JSON.parse не применяется вообще: значения
 * разбираются вручную. Материализуется только то, что нужно, — объект одного
 * сообщения (сотни байт). Всё остальное пропускается, не занимая памяти.
 *
 * Зависимостей нет — только встроенные модули Node.
 */
import { openSync, readSync, closeSync, statSync } from 'node:fs'
import { StringDecoder } from 'node:string_decoder'

const CH_TAB = 9, CH_LF = 10, CH_CR = 13, CH_SPACE = 32
const CH_QUOTE = 34, CH_COMMA = 44, CH_COLON = 58
const CH_LBRACKET = 91, CH_BACKSLASH = 92, CH_RBRACKET = 93
const CH_LBRACE = 123, CH_RBRACE = 125

/** Курсор по файлу: держит в памяти только текущее окно текста. */
export class Scanner {
  constructor(path, chunkBytes = 4 << 20) {
    this.path = path
    this.fd = openSync(path, 'r')
    this.size = statSync(path).size
    this.buf = Buffer.allocUnsafe(chunkBytes)
    this.decoder = new StringDecoder('utf8')
    this.str = ''
    this.pos = 0
    this.bytesRead = 0
    this.eof = false
  }

  close() {
    try { closeSync(this.fd) } catch { /* уже закрыт */ }
  }

  /** Сколько файла прочитано, 0..1 — для прогресса. */
  progress() {
    return this.size ? this.bytesRead / this.size : 1
  }

  #fill() {
    if (this.eof) return false
    const n = readSync(this.fd, this.buf, 0, this.buf.length, null)
    if (n === 0) {
      this.eof = true
      this.str += this.decoder.end()
      return false
    }
    this.bytesRead += n
    this.str += this.decoder.write(this.buf.subarray(0, n))
    return true
  }

  /** Отрезает уже прочитанный хвост, чтобы окно не росло. */
  compact() {
    if (this.pos > (1 << 20)) {
      this.str = this.str.slice(this.pos)
      this.pos = 0
    }
  }

  ensure(n = 1) {
    while (this.str.length - this.pos < n) {
      if (!this.#fill()) return false
    }
    return true
  }

  peek() {
    return this.ensure(1) ? this.str.charCodeAt(this.pos) : -1
  }

  skipWs() {
    for (;;) {
      const c = this.peek()
      if (c === CH_SPACE || c === CH_TAB || c === CH_LF || c === CH_CR) this.pos++
      else return c
    }
  }

  expect(code, what) {
    const c = this.skipWs()
    if (c !== code) {
      throw new Error(
        `Файл не похож на экспорт Telegram: ждали ${what || String.fromCharCode(code)}, ` +
        `нашли ${c === -1 ? 'конец файла' : JSON.stringify(String.fromCharCode(c))} ` +
        `(байт ~${this.bytesRead})`
      )
    }
    this.pos++
  }

  /** Строка JSON. collect=false — пройти мимо, ничего не собирая. */
  parseString(collect) {
    this.expect(CH_QUOTE, 'строку')
    let out = collect ? '' : null
    let start = this.pos
    for (;;) {
      if (!this.ensure(1)) throw new Error('Файл оборвался внутри строки — экспорт скачался не полностью?')
      const c = this.str.charCodeAt(this.pos)
      if (c === CH_QUOTE) {
        if (collect) out += this.str.slice(start, this.pos)
        this.pos++
        return out
      }
      if (c === CH_BACKSLASH) {
        if (collect) out += this.str.slice(start, this.pos)
        this.pos++
        if (!this.ensure(1)) throw new Error('Файл оборвался внутри строки')
        const e = this.str.charCodeAt(this.pos)
        this.pos++
        if (collect) {
          switch (e) {
            case 110: out += '\n'; break            // n
            case 116: out += '\t'; break            // t
            case 114: out += '\r'; break            // r
            case 98: out += '\b'; break             // b
            case 102: out += '\f'; break            // f
            case 117: {                             // u — \uXXXX
              this.ensure(4)
              out += String.fromCharCode(parseInt(this.str.slice(this.pos, this.pos + 4), 16))
              this.pos += 4
              break
            }
            default: out += String.fromCharCode(e)   // " \ /
          }
        } else if (e === 117) {
          this.ensure(4)
          this.pos += 4
        }
        start = this.pos
        continue
      }
      this.pos++
    }
  }

  /** true/false/null или число. Токены короткие — собираем посимвольно. */
  #parseLiteralOrNumber(collect) {
    let text = ''
    for (;;) {
      if (!this.ensure(1)) break
      const c = this.str.charCodeAt(this.pos)
      // конец скалярного значения — разделитель или пробел
      if (c === CH_COMMA || c === CH_RBRACE || c === CH_RBRACKET ||
          c === CH_SPACE || c === CH_TAB || c === CH_LF || c === CH_CR) break
      if (collect) text += this.str[this.pos]
      this.pos++
    }
    if (!collect) return undefined
    if (text === 'true') return true
    if (text === 'false') return false
    if (text === 'null') return null
    const n = Number(text)
    return Number.isNaN(n) ? text : n
  }

  /** Любое значение JSON. collect=false — пройти мимо. */
  parseValue(collect) {
    const c = this.skipWs()
    if (c === CH_LBRACE) return this.#parseObject(collect)
    if (c === CH_LBRACKET) return this.#parseArray(collect)
    if (c === CH_QUOTE) return this.parseString(collect)
    if (c === -1) throw new Error('Файл оборвался — экспорт скачался не полностью?')
    return this.#parseLiteralOrNumber(collect)
  }

  #parseObject(collect) {
    this.expect(CH_LBRACE, '{')
    const out = collect ? {} : undefined
    if (this.skipWs() === CH_RBRACE) { this.pos++; return out }
    for (;;) {
      const key = this.parseString(collect)
      this.expect(CH_COLON, ':')
      const val = this.parseValue(collect)
      if (collect) out[key] = val
      const c = this.skipWs()
      this.pos++
      if (c === CH_COMMA) continue
      if (c === CH_RBRACE) return out
      throw new Error(`Ждали , или } (байт ~${this.bytesRead})`)
    }
  }

  #parseArray(collect) {
    this.expect(CH_LBRACKET, '[')
    const out = collect ? [] : undefined
    if (this.skipWs() === CH_RBRACKET) { this.pos++; return out }
    for (;;) {
      const val = this.parseValue(collect)
      if (collect) out.push(val)
      const c = this.skipWs()
      this.pos++
      if (c === CH_COMMA) continue
      if (c === CH_RBRACKET) return out
      throw new Error(`Ждали , или ] (байт ~${this.bytesRead})`)
    }
  }

  /** Элементы массива по одному, без сборки всего массива в памяти. */
  *iterateArray(collect = true) {
    this.expect(CH_LBRACKET, '[')
    if (this.skipWs() === CH_RBRACKET) { this.pos++; return }
    for (;;) {
      yield this.parseValue(collect)
      const c = this.skipWs()
      this.pos++
      if (c === CH_COMMA) { this.compact(); continue }
      if (c === CH_RBRACKET) return
      throw new Error(`Ждали , или ] (байт ~${this.bytesRead})`)
    }
  }
}

/**
 * Проходит по экспорту и зовёт колбэки. Ничего не копит.
 *
 * @param {string} path — путь к result.json
 * @param {object} handlers
 * @param {(info: object) => void} [handlers.onMeta]     — personal_information
 * @param {(list: object[]) => void} [handlers.onContacts] — contacts.list
 * @param {(chat: object) => (msg: object) => void} handlers.onChat
 *        вызывается на каждый чат (мета без сообщений) и возвращает приёмник сообщений;
 *        вернёт null — чат пропускается без разбора сообщений
 * @param {(chat: object) => void} [handlers.onChatEnd]
 */
export function streamTelegramExport(path, handlers) {
  const s = new Scanner(path)
  try {
    s.expect(CH_LBRACE, '{')
    if (s.skipWs() === CH_RBRACE) { s.pos++; return }
    for (;;) {
      const key = s.parseString(true)
      s.expect(CH_COLON, ':')
      if (key === 'chats') {
        streamChatsSection(s, handlers)
      } else if (key === 'personal_information' && handlers.onMeta) {
        handlers.onMeta(s.parseValue(true))
      } else if (key === 'contacts' && handlers.onContacts) {
        const v = s.parseValue(true)
        handlers.onContacts(Array.isArray(v?.list) ? v.list : [])
      } else {
        s.parseValue(false)
      }
      s.compact()
      const c = s.skipWs()
      s.pos++
      if (c === CH_COMMA) continue
      if (c === CH_RBRACE || c === -1) return
      throw new Error(`Ждали , или } на верхнем уровне (байт ~${s.bytesRead})`)
    }
  } finally {
    s.close()
  }
}

function streamChatsSection(s, handlers) {
  s.expect(CH_LBRACE, '{')
  if (s.skipWs() === CH_RBRACE) { s.pos++; return }
  for (;;) {
    const key = s.parseString(true)
    s.expect(CH_COLON, ':')
    if (key === 'list') {
      s.expect(CH_LBRACKET, '[')
      if (s.skipWs() === CH_RBRACKET) { s.pos++ }
      else {
        for (;;) {
          streamOneChat(s, handlers)
          s.compact()
          const c = s.skipWs()
          s.pos++
          if (c === CH_COMMA) continue
          if (c === CH_RBRACKET) break
          throw new Error(`Ждали , или ] в списке чатов (байт ~${s.bytesRead})`)
        }
      }
    } else {
      s.parseValue(false)
    }
    const c = s.skipWs()
    s.pos++
    if (c === CH_COMMA) continue
    if (c === CH_RBRACE) return
    throw new Error(`Ждали , или } в секции chats (байт ~${s.bytesRead})`)
  }
}

/**
 * Один чат. Ключи идут в порядке name/type/id/messages, но полагаться на
 * порядок нельзя: приёмник сообщений запрашивается лениво, при первой встрече
 * ключа messages, а если messages пришли раньше меты — сообщения копятся
 * буфером и отдаются в конце.
 */
function streamOneChat(s, handlers) {
  s.expect(CH_LBRACE, '{')
  const chat = {}
  let sink = null
  let pending = null
  let asked = false

  const askSink = () => {
    if (asked) return sink
    asked = true
    sink = handlers.onChat(chat) || null
    return sink
  }

  if (s.skipWs() === CH_RBRACE) { s.pos++; return }
  for (;;) {
    const key = s.parseString(true)
    s.expect(CH_COLON, ':')
    if (key === 'messages') {
      // мета уже разобрана? — спрашиваем приёмник и стримим; иначе буферизуем
      const haveMeta = chat.type !== undefined || chat.id !== undefined
      const target = haveMeta ? askSink() : null
      if (haveMeta && !target) {
        s.parseValue(false)                      // чат не интересен — пропускаем целиком
      } else if (target) {
        for (const msg of s.iterateArray(true)) target(msg)
      } else {
        pending = []
        for (const msg of s.iterateArray(true)) pending.push(msg)
      }
    } else {
      chat[key] = s.parseValue(true)
    }
    const c = s.skipWs()
    s.pos++
    if (c === CH_COMMA) continue
    if (c === CH_RBRACE) break
    throw new Error(`Ждали , или } внутри чата (байт ~${s.bytesRead})`)
  }

  const target = askSink()
  if (pending && target) for (const msg of pending) target(msg)
  if (handlers.onChatEnd) handlers.onChatEnd(chat)
}
