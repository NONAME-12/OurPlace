import { _electron, expect, test, type Browser, type Page } from '@playwright/test'
import { statSync, writeFileSync } from 'node:fs'
const base = 'http://127.0.0.1:5183/'
const roomDb = 'http://127.0.0.1:9100/rooms/main/'
const ns = '?ns=demo-ourplace-e2e-default-rtdb'
async function clean() {
  // Only the dedicated loopback emulator used by this test suite.
  for (const path of [
    'controls',
    'catalog',
    'mediaHost',
    'hostWire',
    'hostWatch',
    'cast',
    'hostHistory',
    'availability',
    'revoked',
    'movie',
    'clock',
    'history',
    'invites',
    'signals',
    'chat',
    'game',
    'presence',
    'plans',
    'memories',
    'watchlist',
  ]) {
    const res = await fetch(roomDb + path + '.json' + ns, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer owner' },
    })
    expect(res.ok).toBeTruthy()
  }
}
async function login(browser: Browser, n: number, width = 1440) {
  const ctx = await browser.newContext({
    viewport: { width, height: 900 },
    permissions: ['camera', 'microphone'],
  })
  const page = await ctx.newPage()
  page.on('dialog', (d) => d.accept())
  page.on('pageerror', (e) => console.error('Browser exception:', e.message))
  await page.goto(base)
  await page.getByRole('button', { name: 'Войти как участник ' + n }).click()
  await expect(page.getByRole('link', { name: 'Открыть кинотеатр' })).toBeVisible()
  return { ctx, page }
}
const film = (p: Page) => p.getByLabel('Фильм', { exact: true }).filter({ visible: true })
const position = (p: Page) => film(p).evaluate((el) => (el as HTMLVideoElement).currentTime)
async function cinema(p: Page) {
  await p.getByRole('link', { name: 'Открыть кинотеатр' }).click()
}
async function seek(p: Page, t: number) {
  const slider = p.getByRole('slider', { name: 'Позиция фильма' })
  await slider.fill(String(t))
  await slider.dispatchEvent('pointerup')
}
test.beforeEach(clean)
test('T09 — десять минут общего просмотра 1080p', async ({ browser }) => {
  test.setTimeout(720000)
  const a = await login(browser, 1, 1080),
    b = await login(browser, 2, 1080)
  try {
    await Promise.all([cinema(a.page), cinema(b.page)])
    await a.page.getByLabel('Локальный видеофайл').setInputFiles('.local/media/long.mp4')
    await b.page.getByRole('button', { name: 'Готов к просмотру' }).click()
    await a.page.getByRole('button', { name: 'Воспроизвести', exact: true }).click()
    await expect.poll(() => position(b.page), { timeout: 35000 }).toBeGreaterThan(1)
    // Sample directly on each media clock to avoid counting Playwright transport latency as drift.
    for (const [name, page] of [
      ['host', a.page],
      ['viewer', b.page],
    ] as const) {
      page.on('console', (msg) => {
        if (msg.text().startsWith('T09 ')) console.log(name, msg.text())
      })
    }
    const start = Date.now() + 2000
    const collect = (p: Page) =>
      p.evaluate(async (start) => {
        const video = document.querySelector<HTMLVideoElement>('video[aria-label="Фильм"]')!
        const points = []
        let maxTask = 0
        const observer = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) maxTask = Math.max(maxTask, entry.duration)
        })
        observer.observe({ type: 'longtask' })
        for (let n = 0; n <= 300; n++) {
          const due = start + n * 2000
          await new Promise((resolve) => setTimeout(resolve, Math.max(0, due - Date.now())))
          const ranges = video.buffered
          points.push({
            at: Date.now(),
            time: video.currentTime,
            paused: video.paused,
            buffered: ranges.length ? ranges.end(ranges.length - 1) : 0,
            state: video.readyState,
            maxTask,
            dropped: video.getVideoPlaybackQuality().droppedVideoFrames,
            info: document.querySelector('[data-testid="buffer"]')?.textContent,
            error: video.error?.code,
          })
          if (n % 15 === 0 || (video.paused && n % 5 === 0))
            console.log('T09 ' + JSON.stringify(points.at(-1)))
        }
        observer.disconnect()
        return points
      }, start)
    const [first, second] = await Promise.all([collect(a.page), collect(b.page)])
    const samples = first.map((p, i) => Math.abs(p.time - second[i].time - (p.at - second[i].at) / 1000))
    const end = second.at(-1)!.time
    const result = {
      end,
      count: samples.length,
      max: Math.max(...samples),
      mean: samples.reduce((a, b) => a + b, 0) / samples.length,
      p95: samples.sort((a, b) => a - b)[Math.floor(samples.length * 0.95)],
      paused: [...first, ...second].filter((p) => p.paused).length,
    }
    writeFileSync('.local/soak-samples.json', JSON.stringify({ first, second }))
    console.log('T09', result)
    writeFileSync('.local/soak.json', JSON.stringify(result))
    expect(end).toBeGreaterThan(599)
    expect(result.max).toBeLessThanOrEqual(0.5)
  } finally {
    await a.ctx.close()
    await b.ctx.close()
  }
})
test('Два аккаунта, приглашение, чат, звонок, медиа и отзыв устройств', async ({ browser }) => {
  const a = await login(browser, 1),
    b = await login(browser, 2)
  try {
    const A = a.page,
      B = b.page
    await expect(A.getByText('Партнер онлайн', { exact: true })).toBeVisible()
    await A.screenshot({ path: '.local/home.png' })
    await A.getByLabel('Сообщение', { exact: true }).fill('Тестовый киновечер')
    await A.getByLabel('Отправить сообщение').click()
    await expect(B.getByText('Тестовый киновечер', { exact: true })).toBeVisible()
    await A.getByRole('button', { name: 'Позвать к себе' }).first().click()
    await A.getByRole('button', { name: 'Отправить приглашение' }).click()
    await B.getByRole('button', { name: 'Присоединиться' }).click()
    await cinema(A)
    for (const p of [A, B]) {
      await p.getByRole('button', { name: 'Микрофон', exact: true }).click()
      await expect(p.getByRole('button', { name: 'Микрофон', exact: true })).toHaveAttribute(
        'aria-pressed',
        'true',
      )
      const camera = p.getByRole('button', { name: 'Камера', exact: true })
      await camera.click()
      await expect(camera).toHaveAttribute('aria-pressed', 'true')
    }
    await expect
      .poll(() =>
        B.getByLabel('Звук партнера', { exact: true }).evaluate((el) =>
          ((el as HTMLVideoElement).srcObject as MediaStream)
            ?.getAudioTracks()
            .some((t) => t.readyState === 'live' && !t.muted),
        ),
      )
      .toBeTruthy()
    for (const p of [A, B]) {
      await expect
        .poll(() =>
          p
            .getByLabel('Звук партнера', { exact: true })
            .evaluate((el) =>
              ((el as HTMLVideoElement).srcObject as MediaStream)
                ?.getVideoTracks()
                .some((t) => t.readyState === 'live' && !t.muted),
            ),
        )
        .toBeTruthy()
      await expect(p.getByRole('alert')).toHaveCount(0)
    }
    await expect
      .poll(async () => {
        const response = await fetch(roomDb + 'signals.json' + ns, {
          headers: { Authorization: 'Bearer owner' },
        })
        return response.json()
      })
      .toBeNull()
    await A.getByLabel('Локальный видеофайл').setInputFiles('.local/media/tail.mp4')
    await B.getByRole('button', { name: 'Готов к просмотру' }).click()
    await expect(B.getByRole('button', { name: 'Готов к просмотру' })).toHaveCount(0)
    await expect
      .poll(
        async () =>
          Number(/Буфер зрителя ([\d.]+)/.exec(await A.getByTestId('buffer').innerText())?.[1]),
        { timeout: 35000 },
      )
      .toBeGreaterThan(10)
    await A.getByRole('button', { name: 'Воспроизвести', exact: true }).click()
    await expect.poll(() => position(B)).toBeGreaterThan(1)
    const av = await film(B).evaluate((el) => {
      const v = el as HTMLVideoElement & { webkitAudioDecodedByteCount?: number }
      return {
        width: v.videoWidth,
        decodedAudio: v.webkitAudioDecodedByteCount,
        frames: v.getVideoPlaybackQuality().totalVideoFrames,
        buffer: v.buffered.end(0),
      }
    })
    expect(av.width).toBe(640)
    expect(av.frames).toBeGreaterThan(0)
    expect(av.decodedAudio).toBeGreaterThan(0)
    expect(av.buffer).toBeLessThan(175)
    const bytes = await A.getByTestId('buffer').innerText()
    console.log(
      'Старт до полной передачи:',
      bytes,
      'из',
      statSync('.local/media/tail.mp4').size,
      'байт;',
      av,
    )
    await expect.poll(async () => Math.abs((await position(A)) - (await position(B)))).toBeLessThan(0.5)
    await A.getByRole('button', { name: 'Пауза', exact: true }).click()
    await expect.poll(() => film(B).evaluate((v) => (v as HTMLVideoElement).paused)).toBe(true)
    await seek(A, 146)
    await expect.poll(() => position(B), { timeout: 30000 }).toBeCloseTo(146, 0)
    await seek(A, 18)
    await expect.poll(() => position(B), { timeout: 30000 }).toBeCloseTo(18, 0)
    await A.getByLabel('Управлять вместе').check()
    await B.getByRole('button', { name: 'Воспроизвести', exact: true }).click()
    await expect.poll(() => position(B), { timeout: 25000 }).toBeGreaterThan(19)
    await B.screenshot({ path: '.local/cinema.png' })
    await A.getByRole('button', { name: 'Закрыть фильм' }).click()
    await expect(B.getByRole('heading', { name: 'Что посмотрим?' })).toBeVisible()
    await A.getByTitle('Завершить звонок', { exact: true }).click()
    await expect(A.getByText('Устройства выключены')).toBeVisible()
    await B.getByRole('link', { name: 'Настройки', exact: true }).click()
    await B.getByRole('button', { name: 'Выйти из аккаунта' }).click()
    await expect(B.getByRole('heading', { name: 'С возвращением' })).toBeVisible()
    await expect(A.getByText('Партнер офлайн', { exact: true })).toBeVisible()
  } finally {
    await a.ctx.close()
    await b.ctx.close()
  }
})
test('Смена источника, fMP4, отмена предыдущего поколения и повторное подключение зрителя', async ({
  browser,
}) => {
  const a = await login(browser, 1),
    b = await login(browser, 2)
  try {
    await Promise.all([cinema(a.page), cinema(b.page)])
    const A = a.page,
      B = b.page
    await A.getByLabel('Локальный видеофайл').setInputFiles('.local/media/unsupported.mp4')
    await expect(A.getByRole('alert')).toContainText('H.264')
    await A.getByLabel('Закрыть сообщение').click()
    await A.getByLabel('Локальный видеофайл').setInputFiles({
      name: 'invalid.mp4',
      mimeType: 'video/mp4',
      buffer: Buffer.from('invalid'),
    })
    await expect(A.getByRole('alert')).toBeVisible()
    await A.getByLabel('Закрыть сообщение').click()
    for (const name of ['front', 'fragmented']) {
      await A.getByLabel('Локальный видеофайл').setInputFiles('.local/media/' + name + '.mp4')
      await expect(B.getByRole('heading', { name: name + '.mp4' })).toBeVisible()
      await B.getByRole('button', { name: 'Готов к просмотру' }).click()
      await A.getByRole('button', { name: 'Воспроизвести', exact: true }).click()
      try {
        await expect.poll(() => position(B), { timeout: 30000 }).toBeGreaterThan(0.5)
      } catch (error) {
        for (const page of [A, B])
          console.log(
            'Состояние плеера',
            await page.evaluate(() => {
              const v = document.querySelector<HTMLVideoElement>('video[aria-label="Фильм"]')!
              return [
                document.querySelector('[data-testid="movie-status"]')?.textContent,
                document.querySelector('[data-testid="buffer"]')?.textContent,
                v.readyState,
                v.currentTime,
                v.error?.code,
                v.buffered.length && [v.buffered.start(0), v.buffered.end(0)],
              ]
            }),
          )
        throw error
      }
      await seek(A, 154)
      await seek(A, 33)
      await expect.poll(() => position(B), { timeout: 25000 }).toBeGreaterThan(34)
      expect(await position(B)).toBeLessThan(43)
      await A.getByRole('button', { name: 'Пауза', exact: true }).click()
      await expect.poll(() => film(B).evaluate((el) => (el as HTMLVideoElement).paused)).toBe(true)
    }
    await B.reload()
    await B.getByRole('button', { name: 'Готов к просмотру' }).click()
    await expect.poll(() => position(B), { timeout: 25000 }).toBeGreaterThan(32)
    await A.getByRole('button', { name: 'Воспроизвести', exact: true }).click()
    await expect.poll(() => position(B), { timeout: 25000 }).toBeGreaterThan(36)
    await expect.poll(async () => Math.abs((await position(A)) - (await position(B)))).toBeLessThan(0.5)
    await A.getByRole('button', { name: 'Закрыть фильм' }).click()
    await A.getByRole('button', { name: 'История', exact: true }).click()
    await expect(A.getByText('fragmented.mp4', { exact: true })).toBeVisible()
  } finally {
    await a.ctx.close()
    await b.ctx.close()
  }
})
test('Сетевой провал передачи, барьер и ручная пауза', async ({ browser }) => {
  const a = await login(browser, 1),
    b = await login(browser, 2)
  try {
    const A = a.page,
      B = b.page
    await Promise.all([cinema(A), cinema(B)])
    // Delay only real outbound SCTP data in this isolated browser. RTDB and
    // return buffer reports stay usable, just as on a saturated upload.
    await A.evaluate(() => {
      const original = RTCDataChannel.prototype.send
      const controls = window as Window & { holdFilm?: (hold: boolean) => void }
      let holding = false
      const queue: (() => void)[] = []
      controls.holdFilm = (hold) => {
        holding = hold
        if (!hold) for (const send of queue.splice(0)) send()
      }
      RTCDataChannel.prototype.send = function (this: RTCDataChannel, value: string | ArrayBuffer) {
        const send = () => Reflect.apply(original, this, [value])
        if (holding && this.label === 'ourplace-film-v1') queue.push(send)
        else send()
      } as typeof original
    })
    const hold = (active: boolean) =>
      A.evaluate((v) => (window as Window & { holdFilm?: (v: boolean) => void }).holdFilm!(v), active)
    await A.getByLabel('Локальный видеофайл').setInputFiles('.local/media/front.mp4')
    await B.getByRole('button', { name: 'Готов к просмотру' }).click()
    await expect
      .poll(
        async () =>
          Number(/Буфер зрителя ([\d.]+)/.exec(await A.getByTestId('buffer').innerText())?.[1]),
        { timeout: 25000 },
      )
      .toBeGreaterThanOrEqual(11)
    await hold(true)
    await A.getByRole('button', { name: 'Воспроизвести', exact: true }).click()
    await expect.poll(() => position(B)).toBeGreaterThan(6)
    await expect
      .poll(() => film(B).evaluate((el) => (el as HTMLVideoElement).paused), { timeout: 15000 })
      .toBe(true)
    const stalled = await position(B)
    await expect.poll(() => film(A).evaluate((el) => (el as HTMLVideoElement).paused)).toBe(true)
    await hold(false)
    await expect.poll(() => position(B), { timeout: 25000 }).toBeGreaterThan(stalled + 1)
    await A.getByRole('button', { name: 'Пауза', exact: true }).click()
    await seek(A, 100)
    await expect.poll(() => position(B), { timeout: 20000 }).toBeCloseTo(100, 0)
    await expect.poll(() => film(B).evaluate((el) => (el as HTMLVideoElement).paused)).toBe(true)
    console.log(
      'Оба продолжали воспроизведение 6 с, остановились на',
      stalled.toFixed(2),
      'с и автоматически продолжили после восстановления',
    )
  } finally {
    await a.ctx.close()
    await b.ctx.close()
  }
})
test('Общая партия, правка сообщения и приватные записи', async ({ browser }) => {
  const a = await login(browser, 1),
    b = await login(browser, 2)
  try {
    const A = a.page,
      B = b.page
    await A.getByLabel('Сообщение', { exact: true }).fill('До вечера')
    await A.getByLabel('Отправить сообщение').click()
    await A.getByLabel('Редактировать сообщение').click()
    await A.getByLabel('Сообщение', { exact: true }).fill('Уже здесь')
    await A.getByLabel('Сохранить сообщение').click()
    await expect(B.getByText('Уже здесь')).toBeVisible()
    await A.getByLabel('Удалить сообщение').click()
    await expect(B.getByText('Уже здесь')).toHaveCount(0)
    for (const p of [A, B]) await p.getByRole('link', { name: 'Игры', exact: true }).click()
    await A.getByRole('button', { name: 'Предложить партию' }).click()
    await B.getByRole('button', { name: 'Принять партию' }).click()
    for (const [p, i] of [
      [A, 1],
      [B, 4],
      [A, 2],
      [B, 5],
      [A, 3],
    ] as const)
      await p.getByLabel('Клетка ' + i).click()
    await expect(B.getByText('Победа X')).toBeVisible()
    await B.getByRole('button', { name: 'Предложить реванш' }).click()
    await A.getByRole('button', { name: 'Принять партию' }).click()
    await expect(B.getByText('Ваш ход')).toBeVisible()
    for (const p of [A, B]) await p.getByRole('link', { name: 'Воспоминания', exact: true }).click()
    await B.getByRole('button', { name: 'Добавить' }).click()
    await B.getByRole('textbox', { name: 'Текст' }).fill('Тест совместной записи')
    await B.getByRole('button', { name: 'Сохранить', exact: true }).click()
    await expect(A.getByText('Тест совместной записи', { exact: true })).toBeVisible()
  } finally {
    await a.ctx.close()
    await b.ctx.close()
  }
})
test('Мобильная навигация, сохранение плана, защита второй вкладки', async ({ browser }) => {
  const { page, ctx } = await login(browser, 1, 390)
  try {
    await page.getByRole('button', { name: 'Еще' }).click()
    await page.getByRole('link', { name: 'Планы', exact: true }).click()
    await page.getByRole('button', { name: 'Добавить' }).click()
    await page.getByRole('textbox', { name: 'Название' }).fill('Прогулка')
    await page.getByRole('button', { name: 'Сохранить', exact: true }).click()
    await expect(page.getByRole('article').getByText('Прогулка', { exact: true })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    await page.screenshot({ path: '.local/mobile.png' })
    const tab = await ctx.newPage()
    await tab.goto(base + '#/cinema')
    await expect(tab.getByText(/Медиа управляются в первой вкладке/)).toBeVisible()
    await expect(tab.getByRole('button', { name: 'Открыть файл' })).toBeDisabled()
    await page.close()
    await expect(tab.getByRole('button', { name: 'Открыть файл' })).toBeEnabled({ timeout: 22000 })
  } finally {
    await ctx.close()
  }
})
test('Независимый вход без устройств, ожидание и перенос голоса', async ({ browser }) => {
  const a = await login(browser, 1),
    b = await login(browser, 2),
    phone = await login(browser, 1, 412)
  try {
    const A = a.page,
      B = b.page,
      P = phone.page
    for (const p of [A, B]) {
      await p.getByRole('button', { name: 'Войти в комнату' }).click()
      for (const name of ['Микрофон', 'Камера'])
        await expect(p.getByRole('button', { name, exact: true })).toHaveAttribute(
          'aria-pressed',
          'false',
        )
    }
    await expect(B.getByText('Голос подключён')).toBeVisible()
    await A.getByRole('button', { name: 'Микрофон', exact: true }).click()
    await expect(A.getByRole('button', { name: 'Микрофон', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await P.goto(base + '#/devices')
    await P.getByRole('button', { name: 'Перенести голос сюда' }).click()
    await expect(A.getByRole('button', { name: 'Микрофон', exact: true })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
    await expect(P.getByRole('button', { name: 'Микрофон', exact: true })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
    await P.getByLabel('Статус', { exact: true }).selectOption('wait')
    await P.getByLabel('Подпись').fill('Пью чай')
    await P.getByRole('button', { name: 'Сохранить статус' }).click()
    await expect(B.getByText(/Жду тебя · Пью чай/).first()).toBeVisible()
    await A.close()
    await expect(B.getByText('Голос подключён')).toBeVisible()
    await P.close()
    await expect(B.getByText('Партнер офлайн')).toBeVisible()
    await expect(B.getByText(/Жду тебя · Пью чай/).first()).toBeVisible()
  } finally {
    await Promise.all([a.ctx.close(), b.ctx.close(), phone.ctx.close()])
  }
})
test('Windows Host — два зрителя, управление с телефона и голос', async ({ browser }) => {
  test.setTimeout(180000)
  const host = await _electron.launch({
    args: ['host/main.cjs', '--disable-gpu', '--no-sandbox'],
    env: { ...process.env, OURPLACE_HOST_TEST: '1' },
  })
  const desk = await host.firstWindow()
  desk.on('pageerror', (e) => console.error('host page', e.message))
  try {
    await desk.getByRole('button', { name: 'Войти как участник 1' }).click()
    await expect(desk.getByText('Хост в сети')).toBeVisible({ timeout: 35000 })
    const a = await login(browser, 1, 412),
      b = await login(browser, 2, 430)
    try {
      const A = a.page,
        B = b.page
      for (const p of [A, B]) {
        await cinema(p)
        await p.getByRole('button', { name: 'Микрофон', exact: true }).click()
        await expect(p.getByRole('button', { name: 'Микрофон', exact: true })).toHaveAttribute(
          'aria-pressed',
          'true',
        )
      }
      await A.getByPlaceholder('Поиск по библиотеке').fill('tail')
      await A.locator('.cover').filter({ hasText: 'tail' }).first().click()
      await A.getByRole('button', { name: 'Запустить с ноутбука' }).click()
      for (const p of [A, B])
        await p.getByRole('button', { name: 'Смотреть на этом устройстве' }).click()
      const time = (p: Page) =>
        p.getByLabel('Фильм с ноутбука').evaluate((v) => (v as HTMLVideoElement).currentTime)
      await expect.poll(() => time(B), { timeout: 45000 }).toBeGreaterThan(1)
      await expect.poll(() => time(A)).toBeGreaterThan(1)
      await expect
        .poll(() =>
          B.getByLabel('Звук партнера', { exact: true }).evaluate((el) =>
            ((el as HTMLVideoElement).srcObject as MediaStream)?.getAudioTracks().some((t) => !t.muted),
          ),
        )
        .toBeTruthy()
      await A.getByRole('button', { name: 'Приостановить хост' }).click()
      const slider = A.getByLabel('Позиция на хосте')
      await slider.fill('120')
      await slider.dispatchEvent('pointerup')
      await expect.poll(() => time(B), { timeout: 25000 }).toBeCloseTo(120, 0)
      await A.getByRole('button', { name: 'Продолжить с хоста' }).click()
      await expect.poll(() => time(A), { timeout: 25000 }).toBeGreaterThan(121)
      console.log(
        'Хост',
        await A.getByTestId('cast-status').innerText(),
        await B.getByTestId('cast-status').innerText(),
      )
      await A.getByRole('button', { name: 'Остановить хост', exact: true }).click()
      await expect(B.getByLabel('Фильм с ноутбука')).toHaveCount(0)
      await A.getByLabel('Преобразовать в H.264').check()
      await A.getByLabel('Начать без партнёра').check()
      await A.getByRole('button', { name: 'Запустить с ноутбука' }).click()
      await A.getByRole('button', { name: 'Смотреть на этом устройстве' }).click()
      await expect.poll(() => time(A), { timeout: 35000 }).toBeGreaterThan(1)
      await expect(A.getByTestId('cast-status')).toContainText('encode')
      await A.getByRole('button', { name: 'Остановить хост', exact: true }).click()
      await expect(A.getByLabel('Фильм с ноутбука')).toHaveCount(0)
    } catch (e) {
      console.log('Host', await desk.locator('body').innerText())
      for (const p of [a.page, b.page]) console.log('Viewer', await p.locator('body').innerText())
      throw e
    } finally {
      await a.ctx.close()
      await b.ctx.close()
    }
  } finally {
    await host.close()
  }
})
