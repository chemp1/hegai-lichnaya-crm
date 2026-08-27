/**
 * Круги нетворкинга: типы, пороги и рамки поверх вердикта модели.
 *
 * Идея упражнения: у каждого есть сеть, но доступа к ней нет — люди
 * рассыпаны по диалогам и в голове не держатся. Аудит связей раскладывает их
 * по двум осям:
 *
 *   круг близости 1..3 — насколько человек близко;
 *   тип отношения     — кто он тебе: наставник, партнёр, последователь, личное.
 *
 * Вне кругов — сервис (запись, доставка, поддержка), односторонние рассылки,
 * разовые касания и полная тишина.
 *
 * Ключевое: круг определяется НЕ частотой. Частота врёт в обе стороны — салон,
 * куда ты ходишь стричься, пишет чаще мамы. Поэтому круг выносит модель по
 * содержанию переписки, а частотные факты подаются ей как факты. Сверху —
 * жёсткие рамки из этого файла, чтобы модель не унесло.
 */

export const CIRCLE_TYPES = ['mentor', 'partner', 'follower', 'personal']

export const CIRCLE_TYPE_LABELS = {
  mentor: 'Наставники',
  partner: 'Партнёры',
  follower: 'Последователи',
  personal: 'Личная жизнь',
}

export const CIRCLE_LEVEL_LABELS = {
  1: '1-й круг',
  2: '2-й круг',
  3: '3-й круг',
}

// ── Рамки поверх вердикта модели ──
/** Общение почти каждый день — это первый круг, что бы ни решила модель. */
export const CIRCLE1_MIN_ACTIVE_DAYS_90 = 45
/** Меньше двух активных месяцев за два года и ни одной встречи — не ближе третьего. */
export const GUARDRAIL_MIN_ACTIVE_MONTHS_24 = 2
/** Одна сторона молчит при таком объёме — это рассылка, а не разговор. */
export const ONE_WAY_MIN_MSGS = 5
/** Тишина дольше — отношения остыли, из 1–2 круга вниз в третий. */
export const COOLING_DEMOTE_TO_3_DAYS = 90
/** Первый круг требует касания не старше этого. */
export const CIRCLE1_MAX_SILENCE_DAYS = 45

// ── Для тех, с кем в телеге почти не переписываются, но встречаются ──
export const CIRCLE3_FALLBACK_WINDOW_DAYS = 548
export const CIRCLE3_FALLBACK_MIN_MEETINGS = 2
export const CIRCLE3_FALLBACK_MIN_EMAILS = 5

// ── Транзиты: кто остыл, кто разгорается ──
export const COOL_W1_MIN_PEAK_DAYS = 8
export const COOL_W2_MAX_DAYS = 2
export const WARM_W2_MIN_DAYS = 10
export const WARM_W1_MAX_DAYS = 5

/** Минимум сообщений, чтобы отдавать диалог модели: по двум репликам судить нечего. */
export const MIN_MSGS_FOR_LLM = 3

/**
 * Прижимает вердикт модели к частотным фактам и к динамике.
 *
 * Исключение по типу personal сделано намеренно: семья и близкие живут офлайн,
 * и тишина в телеге — не мера их близости. Мама пишет четыре месяца из
 * двенадцати, и это не значит, что она в третьем круге.
 */
export function applyCircleGuardrails(llmLevel, inputs, circleType) {
  if (inputs.activeDays90 >= CIRCLE1_MIN_ACTIVE_DAYS_90) return 1
  if (
    inputs.activeMonths24 < GUARDRAIL_MIN_ACTIVE_MONTHS_24 &&
    !inputs.meetingCount
  ) {
    return 3
  }
  if (circleType === 'personal') return llmLevel
  const silence = inputs.daysSinceLastInteraction
  if (silence != null && llmLevel <= 2 && silence > COOLING_DEMOTE_TO_3_DAYS) return 3
  if (silence != null && llmLevel === 1 && silence > CIRCLE1_MAX_SILENCE_DAYS) return 2
  return llmLevel
}

/** Круг для тех, с кем переписки нет: повторные встречи или письма за полтора года. */
export function classifyFallbackCircleLevel({ meetingCount = 0, emailCount = 0, lastInteractionAt, now = new Date() }) {
  if (!lastInteractionAt) return null
  const last = new Date(lastInteractionAt).getTime()
  if (!Number.isFinite(last)) return null
  const fresh = now.getTime() - last <= CIRCLE3_FALLBACK_WINDOW_DAYS * 86_400_000
  if (fresh && (meetingCount >= CIRCLE3_FALLBACK_MIN_MEETINGS || emailCount >= CIRCLE3_FALLBACK_MIN_EMAILS)) return 3
  return null
}

/** Односторонняя переписка — рассылка или холодный питч без ответа. */
export function isOneWay(contact) {
  return contact.msgs >= ONE_WAY_MIN_MSGS && (contact.in === 0 || contact.out === 0)
}

/**
 * Транзит по помесячному ряду: окно W1 — месяцы −12…−4, окно W2 — последние три.
 *   остыл       — был плотный месяц в W1, в W2 почти тишина
 *   разгорается — плотность в W2 без длинной истории
 */
export function transitOf(months, now = new Date()) {
  if (!Array.isArray(months) || !months.length) return null
  const key = (n) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - n, 1)).toISOString().slice(0, 7)
  const w2From = key(2)          // последние 3 месяца, включая текущий
  const w1From = key(12)
  const w1To = key(3)

  let w1Peak = 0
  let w2Days = 0
  let w1Days = 0
  for (const m of months) {
    if (m.ym >= w2From) w2Days += m.days
    else if (m.ym >= w1From && m.ym <= w1To) {
      w1Days += m.days
      if (m.days > w1Peak) w1Peak = m.days
    }
  }
  if (w1Peak >= COOL_W1_MIN_PEAK_DAYS && w2Days <= COOL_W2_MAX_DAYS) return 'cooled'
  if (w2Days >= WARM_W2_MIN_DAYS && w1Days <= WARM_W1_MAX_DAYS) return 'heating'
  return null
}
