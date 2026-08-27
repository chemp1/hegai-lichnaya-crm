/**
 * Мелочи разбора экспорта Telegram: текст сообщения, свои/чужие, отсев ботов
 * и сервисных аккаунтов.
 *
 * Правила отсева — те же, по которым Павел считает свои круги на платформе:
 * свои аккаунты, служебные id Telegram и боты отношениями не являются.
 */

/** Служебные аккаунты Telegram: коды, уведомления, Replies. */
export const SERVICE_TG_IDS = new Set(['777000', '333000', '42777', '489000', '93372553'])

const SERVICE_NAME_RE = /verification codes|telegram|^replies$/i

/** Типы чатов, из которых считаем личную сеть. Всё остальное — мимо. */
export const PERSONAL_CHAT_TYPES = new Set(['personal_chat'])

/**
 * Текст сообщения. В экспорте `text` бывает строкой, а бывает массивом кусков
 * (ссылки, упоминания, форматирование) — и тогда строкой его брать нельзя.
 */
export function messageText(msg) {
  if (Array.isArray(msg?.text_entities) && msg.text_entities.length) {
    return msg.text_entities.map((e) => (typeof e === 'string' ? e : e?.text || '')).join('')
  }
  const t = msg?.text
  if (typeof t === 'string') return t
  if (Array.isArray(t)) return t.map((p) => (typeof p === 'string' ? p : p?.text || '')).join('')
  return ''
}

/** Чем сообщение было, если текста нет: фото, голосовое, кружок, файл. */
export function messageKind(msg) {
  if (msg?.media_type === 'voice_message') return 'голосовое'
  if (msg?.media_type === 'video_message') return 'кружок'
  if (msg?.media_type === 'sticker') return 'стикер'
  if (msg?.media_type === 'animation') return 'гифка'
  if (msg?.photo) return 'фото'
  if (msg?.file || msg?.file_name) return 'файл'
  if (msg?.location_information) return 'геопозиция'
  if (msg?.contact_information) return 'контакт'
  if (msg?.poll) return 'опрос'
  return null
}

/** Отправитель: 'user123456' у обычных сообщений, actor_id у служебных. */
export function senderId(msg) {
  const raw = msg?.from_id ?? msg?.actor_id
  return raw == null ? null : String(raw)
}

export function isServiceMessage(msg) {
  return msg?.type === 'service'
}

/** Звонок — это тоже касание, и довольно весомое. */
export function callSeconds(msg) {
  if (msg?.action !== 'phone_call') return null
  const d = Number(msg?.duration_seconds || 0)
  return Number.isFinite(d) ? d : 0
}

/** Стоит ли вообще разбирать этот чат. */
export function chatIsPersonal(chat, ownUserId) {
  if (!PERSONAL_CHAT_TYPES.has(chat?.type)) return false
  const id = chat?.id == null ? null : String(chat.id)
  if (!id) return false
  if (ownUserId && id === String(ownUserId)) return false
  if (SERVICE_TG_IDS.has(id)) return false
  if (chat?.name && SERVICE_NAME_RE.test(String(chat.name))) return false
  return true
}

/** Причина отсева — чтобы импорт объяснял, что выбросил и почему. */
export function skipReason(chat, ownUserId) {
  if (chat?.type === 'bot_chat') return 'бот'
  if (chat?.type === 'saved_messages') return 'избранное'
  if (chat?.type && chat.type !== 'personal_chat') return 'группа или канал'
  const id = chat?.id == null ? null : String(chat.id)
  if (ownUserId && id === String(ownUserId)) return 'свой аккаунт'
  if (id && SERVICE_TG_IDS.has(id)) return 'служебный аккаунт Telegram'
  if (chat?.name && SERVICE_NAME_RE.test(String(chat.name))) return 'служебный аккаунт Telegram'
  return 'без имени'
}

/** '2026-08-14T10:00:00' | unixtime → Date. */
export function messageDate(msg) {
  if (msg?.date_unixtime) {
    const n = Number(msg.date_unixtime)
    if (Number.isFinite(n) && n > 0) return new Date(n * 1000)
  }
  if (msg?.date) {
    const d = new Date(msg.date)
    if (!Number.isNaN(d.getTime())) return d
  }
  return null
}

export const dayKey = (d) => d.toISOString().slice(0, 10)
export const monthKey = (d) => d.toISOString().slice(0, 7)
