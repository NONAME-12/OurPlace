**Главное в rc.2 — iPhone.** Фильмы с ноутбука теперь воспроизводятся на iPhone (iOS 17.1 и новее) через ManagedMediaSource, из браузера и с Windows Host. Push на iPhone больше не отзываются Safari, нажатие на уведомление открывает нужный раздел. Полный экран открывает системный плеер, звук партнёра и видео не требуют повторных нажатий. Windows Host преобразует 10-битный H.264 вместо копирования, которое не проигрывалось. Чат: текст, ссылки и эмодзи.

**Перед установкой** опубликуйте новые правила базы и обновите Worker, порядок в [инструкции обновления](https://github.com/NONAME-12/OurPlace/blob/v2.0.0-rc.2/docs/UPGRADE.md). На iPhone после обновления сайта полностью закройте и снова откройте OurPlace.

Проверено в CI и локально: unit-тесты, Worker, медиапротокол, FFmpeg Host, Pages и воспроизведение через ManagedMediaSource в Chromium с удалённым MediaSource. Испытание на физическом iPhone не проводилось, список шагов в [TESTING.md](https://github.com/NONAME-12/OurPlace/blob/v2.0.0-rc.2/docs/TESTING.md#iphone).

[Установка](https://github.com/NONAME-12/OurPlace/blob/v2.0.0-rc.2/docs/PLATFORMS.md) · [Изменения](https://github.com/NONAME-12/OurPlace/blob/v2.0.0-rc.2/CHANGELOG.md) · [Результаты и ограничения](https://github.com/NONAME-12/OurPlace/blob/v2.0.0-rc.2/IMPLEMENTATION_STATUS.md) · [Версия 1.0](https://github.com/NONAME-12/OurPlace/releases/tag/v1.0.0)
