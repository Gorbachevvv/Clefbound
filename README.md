# Clefbound 1.5.0 для Windows x64

[![Windows CI](https://github.com/Gorbachevvv/Clefbound/actions/workflows/ci.yml/badge.svg)](https://github.com/Gorbachevvv/Clefbound/actions/workflows/ci.yml)

Локальный тренажёр фортепиано с USB-MIDI, падающими нотами, двумя объёмными кистями и пятью шагами занятия «Соединить руки».

[Первые два такта](docs/РУКОВОДСТВО.md) · [Как движутся руки](docs/РУКИ.md) · [Базовые проверки 1.1](docs/REPORT.md) · [Движение интерфейса](docs/MOTION.md) · [Видеопример 1.1](docs/evidence/technique.mp4)

[Выпуски для Windows](https://github.com/Gorbachevvv/Clefbound/releases) · [Сборка, CI/CD и выпуск обновлений](docs/RELEASE.md) · [Лицензия GPLv3](LICENSE)

## Язык и обновления

Выберите язык в правом верхнем углу главного экрана или в **Настройки → Приложение**. Доступны русский, английский, немецкий, испанский, французский, итальянский, португальский (Бразилия), польский, украинский, японский и китайский (упрощённый). При первом запуске используется язык системы, для остальных языков — английский. Выбор сохраняется в профиле. Переводы встроены в программу.

Начиная с 1.5.0 Clefbound при запуске проверяет последний стабильный выпуск в GitHub Releases. Проверку можно отключить или запустить вручную в **Настройки → Приложение**. Программа не отправляет в GitHub файлы MIDI и историю. Занятия работают без сети.

После появления новой версии вернитесь на главный экран, нажмите на её номер и подтвердите установку с перезапуском. Для portable скачайте новый ZIP и перенесите папку userdata. Версии до 1.5.0 нужно обновить вручную.

## Управление уроком

- Нажмите **Ноты** слева под названием пьесы или **S / Ы**, чтобы показать партитуру над падающими нотами. Текущий такт подсвечен, курсор идёт по строке. Щёлкните ноту на стане, чтобы перейти к её вступлению. В разделе **Настройки → Вид** можно выбрать [графитовый](docs/evidence/sheet-graphite.png) или [светлый](docs/evidence/sheet-paper.png) фон.
- Перемещайтесь по треку колесом над падающими нотами. Вверх — вперёд, вниз — назад. Потяните ноту к клавиатуре, чтобы приблизиться к её вступлению. Shift замедляет перемотку в пять раз. На паузе щелчок по ноте открывает её для правки.
- Названия «До, Ре, Ми» или «C, D, E» переключаются в **Настройки → Вид**. Зелёные ноты исполняет левая рука, голубые — правая.
- В «Показе» и «Разборе» можно включить 3D-руки в разделе **Настройки → Вид**. В режиме «В темпе» руки скрыты. Номера пальцев настраиваются отдельно.
- Ноты чёрных клавиш уже и падают по тёмным полосам. Полосы можно отключить в **Настройки → Вид**.
- Стрелки у края поля показывают, когда нажать, сменить или отпустить правую педаль. На паузе наведите указатель на метку, чтобы узнать точное время. Отключить подсказки можно в **Настройки → Вид → Метки педали из MIDI**.
- **F11** или кнопка справа вверху разворачивает окно на весь экран. Esc сначала закрывает меню или отменяет перемотку, затем выходит из полного экрана.
- На паузе нажмите лупу справа от шкалы и выберите «Уместить фрагмент» или «Все 88 клавиш». Для правки аппликатуры нажмите название пьесы и выберите «Изменить аппликатуру».

## Запуск

Распакуйте весь архив Clefbound_1.5.0_x64-portable.zip в доступную для записи папку. Запустите Clefbound.exe рядом с Clefbound.portable и resources. Второй способ — установщик Clefbound_1.5.0_x64-setup.exe для текущего пользователя. Обе сборки требуют установленного [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/) и WebGL2. Установщик пропускает загрузку WebView2. После установки среды можно заниматься без сети.

Играйте мышью на экранной клавиатуре или подключите инструмент USB-MIDI. Откройте «Две линии» или свой .mid/.midi. Выделите два такта и нажмите «Соединить руки». Для озвучки внешней клавиатуры на компьютере включите «Настройки → MIDI и звук → Озвучивать мои нажатия на ПК». «Настройки → Тембр» позволяет выбрать встроенный инструмент, VST3 x64 или выход на отдельное приложение. Для Pianoteq 9 достаточно установленного плагина.

У переносной версии настройки, история и аппликатура находятся в userdata рядом с программой. У установленной версии используется %LOCALAPPDATA%/local.clefbound.studio. При обновлении закройте окно и сохраните userdata. Переносная и установленная версии сами не синхронизируют прогресс. Для повторного запуска с определённым файлом можно передать полный путь как первый аргумент. Исходный MIDI открывается для чтения.

## Сборка

Нужны Windows x64, MSVC с рабочей нагрузкой «Разработка классических приложений на C++», Windows SDK, Node.js 24 с npm, Python 3.11+ с py.exe, PowerShell и Rust x86_64-pc-windows-msvc с rustfmt и clippy. Проверено с Node 24.15, npm 11.12, Rust 1.101.0, Python 3.13, PowerShell 7, MSVC 14.51.36231 и Windows SDK 10.0.26100. Используйте короткий путь без прав администратора. Первая сборка загружает зависимости и средства NSIS. Версии пакетов фиксируют Cargo.lock и package-lock.json.

Из корня распакованных исходников в PowerShell

```powershell
.\scripts\build.ps1
```

При отсутствии Rust можно выполнить ` .\scripts\build.ps1 -FetchRust` с локальным инструментарием в .tools. Для следующей сборки с уже установленными зависимостями есть флаг -UseExistingNodeModules. Итоговые ZIP, NSIS и SHA256SUMS.txt появятся в out. Сборка проверяет PE x64, отклоняет тестовые команды и использует список разрешённых файлов. Пользовательские папки не упаковываются. [Сборка Tauri под Windows](https://v2.tauri.app/distribute/windows-installer/).

## Проверки

```powershell
. .\scripts\env.ps1
npm.cmd ci
npm.cmd run check
npm.cmd test
cargo.exe fmt --manifest-path src-tauri/Cargo.toml --check
cargo.exe test --locked --manifest-path src-tauri/Cargo.toml
cargo.exe clippy --locked --all-targets --manifest-path src-tauri/Cargo.toml -- -D warnings
cargo.exe clippy --locked --all-targets --features test-input --manifest-path src-tauri/Cargo.toml -- -D warnings
```

Один вызов `.\scripts\build.ps1 -CheckOnly` повторяет эти проверки. Для запуска из исходников после подготовки окружения выполните `npm.cmd run tauri -- dev`. Релиз использует только встроенный фронтенд.

После обычной сборки на разблокированном рабочем столе с Chrome либо Edge

```powershell
.\scripts\qa.ps1 -Benchmark
```

Для отдельного прогона с уже установленными доверенными плагином и драйвером

```powershell
.\scripts\qa.ps1 -ReuseTestBuild -Instrument 'Pianoteq 9' -Driver 'Focusrite USB ASIO' -Benchmark
```

Для проверки передачи настроек между тремя экземплярами Pianoteq 9 укажите путь к установленному плагину. Тест меняет громкость в памяти, проверяет предпрослушивание и загружает сохранённое состояние в новый экземпляр без вывода звука.

```powershell
$env:CLEFBOUND_TEST_VST3 = 'C:\Program Files\Common Files\VST3\Pianoteq 9\Pianoteq 9.vst3'
cargo.exe test --locked --manifest-path src-tauri/Cargo.toml --features test-input --lib pianoteq_preset -- --ignored
```

Тесты открывают изолированные окна и воспроизводят короткие учебные примеры. Используются профили .local/runs, тестовый двоичный файл .local/optimized-input.exe с функцией test-input и независимая релизная сборка. Сценарий VST3 специально завершает дочерний процесс своей контрольной копии для проверки восстановления. Проверка содержимого NSIS использует установленный 7-Zip, если он доступен. Для браузерной части можно задать переменную CHROME_PATH. Для подготовки новых записей нужны FFmpeg в PATH либо Python-пакет imageio-ffmpeg.

```powershell
. .\scripts\env.ps1
cargo.exe run --locked --manifest-path src-tauri/Cargo.toml --example scene_export
node.exe scripts/anatomy.mjs
node.exe scripts/poses.mjs --capture
node.exe scripts/inspect-hands.mjs poses 3000 --profile
node.exe scripts/showcase.mjs
py.exe -3 scripts/encode.py technique docs/evidence/technique.mp4 1
py.exe -3 scripts/encode.py transfer docs/evidence/transfer-slow.mp4 0.25
node.exe scripts/delivery-check.mjs
```

Упражнения уже есть в tests/midi и src-tauri/resources. Их генератор — scripts/exercises.mjs. Исходная сетка для сборки уже сконвертирована в src/scene/hand.glb. Только для повторной сверки с пользовательским архивом распакуйте его в .local/hand-reference с подпапками source и textures. Понадобятся NumPy и SciPy.

```powershell
node.exe scripts/hand-source.mjs
py.exe -3 scripts/hand.py
node.exe scripts/verify-hand.mjs
node.exe scripts/inspect-hands.mjs poses 3000 --take
```

## Структура и права

- src-tauri/src содержит импорт, транспорт, оценку, звук, MIDI, хранение и отдельный процесс VST3. Папка src/scene содержит геометрию, кисти и отрисовку, src/ui — компоненты занятия. В lab находятся стенды для сравнения и проверки.
- [FreePats Upright Piano KW](https://freepats.zenvoid.org/Piano/acoustic-grand-piano.html) поставляется по CC0. Inter и нотный шрифт Bravura распространяются по OFL. Уведомления о библиотеках находятся в [ThirdParty.txt](src-tauri/resources/ThirdParty.txt) и licenses. Внешние плагины, их лицензии, состояния и ASIO-драйверы в комплект не входят.
- Модели рук и карты материалов принадлежат автору Clefbound. Право на распространение в составе проекта подтверждено.
