#!/usr/bin/env node
/**
 * Синтетический экспорт Telegram для проверки скриптов (в раздаче не нужен —
 * лежит здесь, чтобы можно было прогнать весь цикл без чужой личной переписки).
 *
 *   node dev/make-fixture.mjs data/result.json          # ~40 диалогов
 *   node dev/make-fixture.mjs /tmp/big.json --big       # ~400 МБ, проверка памяти
 */
import { createWriteStream, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

const out = process.argv[2] || 'data/result.json'
const BIG = process.argv.includes('--big')

let seed = 20260827
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff)
const pick = (arr) => arr[Math.floor(rnd() * arr.length)]
const int = (a, b) => a + Math.floor(rnd() * (b - a + 1))

const NOW = new Date(process.env.FIXTURE_NOW || '2026-08-27T12:00:00Z')
const DAY = 86_400_000

const SMALL_TALK = [
  'привет! как ты?', 'слушай, есть минутка?', 'да, давай', 'ок, договорились',
  'спасибо большое!', 'супер, тогда до связи', 'напомни, пожалуйста, завтра',
  'я посмотрел, выглядит хорошо', 'а что по срокам?', 'давай созвонимся',
]
const WORK = [
  'скинул тебе документы на почту, глянь как будет время',
  'по проекту всё идёт по плану, к пятнице закроем этап',
  'нужен твой совет: выбираем между двумя подрядчиками, оба так себе',
  'я бы на твоём месте начал с малого и посмотрел на реакцию',
  'спасибо, что познакомил с Аней — уже договорились о встрече',
  'можешь глянуть питч-дек? хочу услышать твоё мнение до инвесторов',
  'у нас выросла выручка в два раза за квартал, но команда не тянет',
  'давай в четверг в три, я забронирую переговорку',
]
const PERSONAL = [
  'мам, всё хорошо, не переживай', 'позвони, как сможешь', 'обнимаю!',
  'приедешь на выходных?', 'купил билеты, вылетаем в субботу',
  'сегодня был тяжёлый день, но всё нормально', 'люблю тебя',
  'дети передают привет', 'как здоровье?',
]
const SERVICE = [
  'Ваш заказ №48210 передан в доставку', 'Курьер будет в течение часа',
  'Спасибо за заказ! Оцените, пожалуйста, качество обслуживания',
  'Напоминаем о записи завтра в 15:00', 'Ваш столик забронирован',
]
const BROADCAST = [
  'Друзья! Завтра большой эфир, подключайтесь по ссылке',
  'Открыли набор на новый поток, осталось 5 мест',
  'Напоминаю про вебинар сегодня в 19:00',
  'Выложил новую статью, буду рад обратной связи',
  'Всем привет! Ищем разработчика в команду, репост приветствуется',
]

const ME = { user_id: 777123456, first_name: 'Ирина', last_name: 'Тестова', username: 'testuser', phone_number: '+70000000000' }

/**
 * Профили диалогов — так, чтобы каждый механизм скрипта на чём-то сработал:
 * ближний круг, остывший, разгорающийся, сервис, рассылка, семья без переписки.
 */
const PEOPLE = [
  { name: 'Мама', kind: 'personal', months: [[24, 0]], perMonth: [3, 8], mine: 0.5, note: 'редко, но родная' },
  { name: 'Анна Ким', kind: 'personal', months: [[18, 0]], perMonth: [30, 60], mine: 0.5 },
  { name: 'Дмитрий Соколов', kind: 'work', months: [[20, 0]], perMonth: [25, 50], mine: 0.5, note: 'ядро команды' },
  { name: 'Игорь Лебедев', kind: 'work', months: [[24, 0]], perMonth: [8, 16], mine: 0.45 },
  { name: 'Ольга Титова', kind: 'work', months: [[22, 4]], perMonth: [20, 40], mine: 0.5, note: 'остыла' },
  { name: 'Сергей Волков', kind: 'work', months: [[18, 5]], perMonth: [15, 30], mine: 0.4, note: 'остыл' },
  { name: 'Марина Гусева', kind: 'work', months: [[3, 0]], perMonth: [25, 45], mine: 0.5, note: 'разгорается' },
  { name: 'Кирилл Ершов', kind: 'work', months: [[2, 0]], perMonth: [20, 35], mine: 0.45, note: 'разгорается' },
  { name: 'Наталья Белова', kind: 'work', months: [[24, 0]], perMonth: [1, 3], mine: 0.5, note: 'пара раз в год' },
  { name: 'Артём Зайцев', kind: 'work', months: [[24, 12]], perMonth: [4, 9], mine: 0.5, note: 'связь оборвалась' },
  { name: 'Виктор Панов', kind: 'mentor', months: [[24, 0]], perMonth: [2, 5], mine: 0.7, note: 'спрашиваю совета' },
  { name: 'Елена Морозова', kind: 'mentor', months: [[16, 1]], perMonth: [3, 6], mine: 0.65 },
  { name: 'Роман Дьяков', kind: 'follower', months: [[10, 0]], perMonth: [4, 10], mine: 0.25, note: 'просит помощи' },
  { name: 'Юлия Савина', kind: 'follower', months: [[8, 0]], perMonth: [3, 8], mine: 0.3 },
  { name: 'Никита Орлов', kind: 'follower', months: [[6, 2]], perMonth: [2, 6], mine: 0.3 },
  { name: 'Доставка Вкусно', kind: 'service', months: [[12, 0]], perMonth: [6, 14], mine: 0.1 },
  { name: 'Клиника Здоровье', kind: 'service', months: [[14, 0]], perMonth: [2, 5], mine: 0.15 },
  { name: 'Барбершоп на Мира', kind: 'service', months: [[20, 0]], perMonth: [1, 3], mine: 0.2 },
  { name: 'Andrey Broadcast', kind: 'broadcast', months: [[14, 0]], perMonth: [3, 7], mine: 0 },
  { name: 'Мария Рассылкина', kind: 'broadcast', months: [[10, 0]], perMonth: [2, 5], mine: 0 },
  { name: 'Ирина Тестова', kind: 'self' },
]

// добор до сорока — обычные редкие знакомые
const EXTRA_NAMES = [
  'Алексей Ким', 'Дарья Носова', 'Тимур Асланов', 'Вера Ильина', 'Глеб Романов',
  'Софья Крылова', 'Максим Дорохов', 'Полина Ершова', 'Егор Литвинов', 'Алиса Ткач',
  'Руслан Гафаров', 'Ксения Бунина', 'Денис Хабаров', 'Инна Ларина', 'Пётр Васнецов',
  'Лиза Чайкина', 'Матвей Гроза', 'Ника Соболева', 'Влад Тихонов', 'Жанна Пирогова',
]
for (const name of EXTRA_NAMES) {
  PEOPLE.push({ name, kind: 'work', months: [[int(6, 24), int(0, 8)]], perMonth: [1, 6], mine: 0.4 + rnd() * 0.2 })
}

function bodyFor(kind, mine) {
  if (kind === 'personal') return pick(PERSONAL)
  if (kind === 'service') return mine ? pick(['спасибо', 'да, подтверждаю', 'хорошо']) : pick(SERVICE)
  if (kind === 'broadcast') return pick(BROADCAST)
  if (kind === 'mentor') return mine ? pick([...WORK, 'подскажи, как бы ты поступил?', 'очень ценю твой опыт']) : pick(WORK)
  if (kind === 'follower') return mine ? pick(['посмотрю на неделе', 'напиши подробнее']) : pick([...WORK, 'можно к вам на консультацию?', 'помогите, пожалуйста, советом'])
  return rnd() < 0.5 ? pick(SMALL_TALK) : pick(WORK)
}

function messagesFor(person, chatId, startId) {
  const msgs = []
  let id = startId
  const [fromAgo, toAgo] = person.months[0]
  for (let mAgo = fromAgo; mAgo >= toAgo; mAgo--) {
    const count = person.kind === 'service' || person.kind === 'broadcast'
      ? int(person.perMonth[0], person.perMonth[1])
      : int(person.perMonth[0], person.perMonth[1])
    for (let i = 0; i < count; i++) {
      const at = new Date(NOW - (mAgo * 30 + int(0, 29)) * DAY - int(0, 20) * 3600_000)
      if (at > NOW) continue
      const mine = rnd() < person.mine
      const text = bodyFor(person.kind, mine)
      msgs.push({
        id: id++,
        type: 'message',
        date: at.toISOString().slice(0, 19),
        date_unixtime: String(Math.floor(at.getTime() / 1000)),
        from: mine ? `${ME.first_name} ${ME.last_name}` : person.name,
        from_id: mine ? `user${ME.user_id}` : `user${chatId}`,
        text,
        text_entities: [{ type: 'plain', text }],
      })
    }
  }
  msgs.sort((a, b) => Number(a.date_unixtime) - Number(b.date_unixtime))
  // пара звонков в близких диалогах
  if (person.kind === 'personal' || person.kind === 'work') {
    for (let i = 0; i < int(0, 3); i++) {
      const at = new Date(NOW - int(1, 400) * DAY)
      msgs.push({
        id: id++,
        type: 'service',
        date: at.toISOString().slice(0, 19),
        date_unixtime: String(Math.floor(at.getTime() / 1000)),
        actor: person.name,
        actor_id: `user${chatId}`,
        action: 'phone_call',
        duration_seconds: int(60, 3600),
      })
    }
  }
  return msgs
}

mkdirSync(dirname(out), { recursive: true })
const ws = createWriteStream(out)
const w = (s) => new Promise((res) => (ws.write(s) ? res() : ws.once('drain', res)))

await w('{\n')
await w(' "about": "Синтетический экспорт для проверки скриптов",\n')
await w(` "personal_information": ${JSON.stringify(ME)},\n`)
await w(' "contacts": {"about":"", "list": [{"first_name":"Виктор","last_name":"Панов","phone_number":"+70000000001","date":"2024-01-01T00:00:00"}]},\n')
await w(' "chats": {\n  "about": "",\n  "list": [\n')

let nextId = 1
let chatId = 100200300
let first = true

async function writeChat(chat) {
  await w((first ? '' : ',\n') + '   ' + JSON.stringify(chat))
  first = false
}

for (const person of PEOPLE) {
  chatId += int(1000, 9999)
  if (person.kind === 'self') {
    await writeChat({ name: null, type: 'saved_messages', id: ME.user_id, messages: [] })
    continue
  }
  const msgs = messagesFor(person, chatId, nextId)
  nextId += msgs.length + 5
  await writeChat({ name: person.name, type: 'personal_chat', id: chatId, messages: msgs })
}

// боты, группы и служебный аккаунт — должны быть отсеяны импортом
await writeChat({ name: 'BotFather', type: 'bot_chat', id: 93372553, messages: [{ id: nextId++, type: 'message', date: '2026-01-01T10:00:00', date_unixtime: '1767258000', from: 'BotFather', from_id: 'user93372553', text: '/start' }] })
await writeChat({ name: 'Telegram', type: 'personal_chat', id: 777000, messages: [{ id: nextId++, type: 'message', date: '2026-05-01T10:00:00', date_unixtime: '1777629600', from: 'Telegram', from_id: 'user777000', text: 'Login code: 12345' }] })
await writeChat({ name: 'Чат сообщества', type: 'private_supergroup', id: -4700000001, messages: [{ id: nextId++, type: 'message', date: '2026-06-01T10:00:00', date_unixtime: '1780308000', from: 'Кто-то', from_id: 'user555', text: 'всем привет' }] })

if (BIG) {
  // объём ради проверки памяти: много длинных диалогов
  const filler = 'а'.repeat(400)
  for (let k = 0; k < 300; k++) {
    chatId += 7
    const msgs = []
    for (let i = 0; i < 3000; i++) {
      const at = new Date(NOW - int(1, 700) * DAY)
      msgs.push({
        id: nextId++,
        type: 'message',
        date: at.toISOString().slice(0, 19),
        date_unixtime: String(Math.floor(at.getTime() / 1000)),
        from: `Балласт ${k}`,
        from_id: `user${chatId}`,
        text: `${filler} ${i}`,
      })
    }
    await writeChat({ name: `Балласт ${k}`, type: 'personal_chat', id: chatId, messages: msgs })
  }
}

await w('\n  ]\n },\n')
await w(' "left_chats": {"about":"", "list": []}\n')
await w('}\n')
ws.end()
await new Promise((res) => ws.on('close', res))
console.log(`Готово: ${out}`)
