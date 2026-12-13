// Variables used by Scriptable.
// icon-color: deep-purple; icon-glyph: moon;
// OurPlace • Введите данные один раз, запустив скрипт в Scriptable.
const prefix = 'app.ourplace.together.'
const get = (k) => (Keychain.contains(prefix + k) ? Keychain.get(prefix + k) : '')
let server = get('worker'),
  token = get('token'),
  page = get('page')
if (config.runsInApp) {
  const dialog = new Alert()
  dialog.title = 'OurPlace'
  dialog.message = 'Ключ выдаётся в настройках комнаты. Используйте только свой Worker.'
  dialog.addTextField('https://имя.workers.dev', server)
  dialog.addSecureTextField(token ? 'Пустое поле сохраняет прежний ключ' : 'Ключ для Scriptable', '')
  dialog.addTextField('Адрес сайта или пусто для приложения', page)
  dialog.addAction('Сохранить')
  dialog.addDestructiveAction('Удалить с телефона')
  dialog.addCancelAction('Отмена')
  const result = await dialog.presentAlert()
  if (result === 1) {
    for (const k of ['worker', 'token', 'page']) if (get(k)) Keychain.remove(prefix + k)
    token = ''
  } else if (result === 0) {
    const endpoint = dialog.textFieldValue(0).trim().replace(/\/$/, '')
    const secret = dialog.textFieldValue(1).trim() || token
    const link = dialog.textFieldValue(2).trim()
    if (
      !/^https:\/\/[\w.-]+$/i.test(endpoint) ||
      !/^([0-9a-f]{64})$/.test(secret) ||
      (link && !/^https:\/\//i.test(link))
    )
      throw Error('Проверьте адреса и ключ')
    if (server && endpoint !== server && !dialog.textFieldValue(1).trim())
      throw Error('Для нового адреса укажите новый ключ')
    server = endpoint
    token = secret
    page = link
    Keychain.set(prefix + 'worker', server)
    Keychain.set(prefix + 'token', token)
    Keychain.set(prefix + 'page', page)
  }
}
const widget = new ListWidget()
widget.setPadding(15, 16, 14, 16)
const gradient = new LinearGradient()
gradient.colors = [new Color('#41283e'), new Color('#1b1825')]
gradient.locations = [0, 1]
widget.backgroundGradient = gradient
widget.url = page ? page.split('#')[0] + '#/home' : 'ourplace://room'
widget.refreshAfterDate = new Date(Date.now() + 30 * 60000)
function text(line, size, color, max = 1) {
  const t = widget.addText(line)
  t.font = Font.semiboldSystemFont(size)
  t.textColor = new Color(color)
  t.lineLimit = max
  t.minimumScaleFactor = 0.8
}
let data,
  problem = 'Запустите скрипт для настройки'
if (server && token) {
  try {
    const req = new Request(server + '/api/widgets/presence')
    req.timeoutInterval = 12
    req.method = 'POST'
    req.headers = { Authorization: 'Bearer ' + token }
    req.onRedirect = () => null
    const snapshot = await req.loadJSON()
    if (req.response.statusCode === 200 && snapshot.at) data = snapshot
    else problem = 'Проверьте срок ключа'
  } catch {
    problem = 'Обновить не удалось'
  }
}
text('OurPlace    ' + (data?.avatar || '✦') + ' ' + (data?.name || ''), 13, '#ffbbd2')
widget.addSpacer()
text(data?.state || problem, 18, '#fff7fb', 2)
if (data?.status) {
  widget.addSpacer(3)
  text(data.status, 13, '#e6d4e7', config.widgetFamily === 'small' ? 1 : 2)
}
widget.addSpacer()
if (data) {
  const stamp = new Date(data.at)
  const formatter = new DateFormatter()
  formatter.dateFormat = 'dd.MM HH:mm'
  const duration = data.since
    ? ' · ' + Math.max(0, Math.floor((data.at - data.since) / 60000)) + ' мин'
    : ''
  text('На ' + formatter.string(stamp) + duration, 11, '#bfb1c6', 2)
} else text('Нет актуальных данных', 11, '#bfb1c6')
if (config.runsInApp) await widget.presentMedium()
Script.setWidget(widget)
Script.complete()
