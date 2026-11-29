# Codex Account Profiles — отчёт о совместимости с Windows

Этот отчёт описывает сборку до независимого ревью. Результаты финального кандидата приведены в [RELEASE_READINESS_RU.md](RELEASE_READINESS_RU.md).

## Исходная версия и ветка

- Версия 0.5.3, исходный коммит `af36747cb9854fcd5278da860d381a0ed60fba0d`.
- Локальная ветка `fix/windows-compatibility`. `origin` указывает на форк `dsm2201/codex-account-profiles`. Добавлен `upstream` для `tahaluh/codex-account-profiles`.
- Для коммитов использована действующая конфигурация Git. Настройки автора и лицензия MIT сохранены.
- Номер расширения и VSIX — `0.5.4`. Предлагаемый ярлык будущего GitHub Release — `v0.5.3-winfix.1`.

## Диагностика и исправления

| Дефект | Сведения из ручной диагностики владельца | Реализация |
| --- | --- | --- |
| `spawn codex ENOENT` | PowerShell видел npm-обёртки. Добавление каталога с настоящим EXE в PATH временно помогло. | Общий resolver ищет EXE в PATH и в стандартных раскладках платформенного npm-пакета. При наличии встроенного EXE он предпочтительнее JavaScript-bootstrap. При отсутствии CLI возвращается инструкция по восстановлению. |
| Тайм-аут `account/read` | `initialize` ответил за 202 мс, ответ `account/read` пришёл через 10 780 мс от начала прогона. Изменение тайм-аута до 60 секунд позволило завершить импорт. | Запросы аккаунта используют настройку `codexAccountProfiles.accountRequestTimeoutSeconds` от 1 до 300 секунд, по умолчанию 60. На `initialize` отводится 15 секунд. Импорт текущего профиля можно отменить. При выходе из запроса снимаются обработчики отмены и таймер, закрываются потоки и ожидается завершение дочернего процесса. |
| Гонка добавления | Проверки каждые две секунды пересекались с проверкой при закрытии терминала. Прототип с одним запросом сохранил два отдельных профиля после перезапуска. | Для каждого входа есть одна выполняющаяся проверка и однократная финализация. Закрытие терминала ждёт текущую проверку. Если она не увидела логин, выполняется одна завершающая проверка. Запись профиля начинается после подтверждения имени. Записи через один VS Code extension host сериализуются, файл реестра заменяется атомарно. Если обновление файла реестра после сохранения профиля не удалось, профиль остаётся доступен для восстановления при следующей активации. |
| `spawn EINVAL` в Native Integration | Прямой запуск `.cmd` из Node завершался ошибкой. C#-прототип с передачей потоков прошёл `initialize` и запуск интерфейса. | Для Windows x64 пакет содержит EXE. Сохранённое значение `chatgpt.cliExecutable` восстанавливается при отключении. Устаревшие пути этой интеграции мигрируют при активации. |
| Консольные окна | В прототипе окна исчезли при прямом запуске EXE с `windowsHide: true`. Один запуск интерфейса занял около 20,3 секунды. | `spawnCodex` по умолчанию задаёт `windowsHide: true`. EXE имеет GUI-подсистему и запускает дочерний процесс с `CREATE_NO_WINDOW`. |

В GitHub Issue #1 описан сбой после включения интеграции на Windows с путём к лаунчеру без расширения `.exe`. Патч устраняет этот способ запуска. Точную первопричину на машине автора Issue предстоит подтвердить. Node.js документирует `EINVAL` для прямого запуска `.cmd` без оболочки. [Upstream Issue #1](https://github.com/tahaluh/codex-account-profiles/issues/1) · [Node.js security release](https://nodejs.org/uk/blog/vulnerability/april-2024-security-releases-2)

В JS-прокси проверены два отдельных ограничения. `readLimits` ограничивает весь короткий quota probe десятью секундами и трактует отсутствие ответа как отсутствие оценки. `spawnBackend` даёт 15 секунд на запуск бэкенда или восстановление диалога. Измерение медленного `account/read` относится к клиенту расширения, поэтому эти два ограничения сохранены. Сквозной синтетический тест покрывает восстановление бэкенда после завершения и аварийного выхода.

## Архитектура Windows-launcher

1. VS Code размещает EXE в каталоге с хешем бинарника, а путь к исполняемому файлу VS Code записывает в соседнюю конфигурацию. Уже запущенный EXE остаётся доступен при замене сборки.
2. Launcher читает этот путь, устанавливает `ELECTRON_RUN_AS_NODE` для процесса VS Code и передаёт JavaScript-обёртке абсолютный путь к каталогу данных. Параметры преобразуются в Windows command line по правилам CRT. `CreateProcessW` получает абсолютный путь к программе и ограниченный список наследуемых дескрипторов.
3. Дочерний процесс получает копии дескрипторов stdin, stdout и stderr напрямую. Это сохраняет байты, EOF и разделение диагностики и JSON-RPC без потоков копирования. Launcher возвращает код выхода дочернего процесса.
4. Дочерний процесс добавляется в Windows Job Object при создании. Закрытие job завершает потомков, в том числе при принудительном завершении EXE.
5. VS Code получает актуальный `extensionPath` через `vscode.extensions.getExtension("openai.chatgpt")` при активации и изменениях списка расширений. JS-обёртка считывает актуальный путь из реестра при запуске. Смена версии Codex обновляет путь без сборки launcher. При отсутствии встроенного CLI доступны установленные нативные варианты и совместимый npm-bootstrap. На Linux и macOS VS Code запускает общий JS-launcher.

## Проверки

| Прогон | Результат |
| --- | --- |
| Baseline из архива исходного коммита, Windows x64, Node.js 24.14.1, npm 11.11.0 | 86 тестов. 70 прошли, 15 упали, 1 пропущен. Двенадцать сценариев лаунчера и один RPC-тест зависели от POSIX-заглушек. Два теста проверяли POSIX-семантику симлинков или прав доступа. |
| Ветка с исправлениями, `npm.cmd test` | 97 тестов. 96 прошли, 0 упали, 1 пропущен. Пропущен сценарий запуска команд POSIX shell. |
| Дополнительный прогон с установленным `Code.exe` в режиме Electron Node | 5 из 5 прошли. Включены вызов через EXE реальной JS-обёртки проекта с синтетическим сервером, STDIO, код выхода, завершение дерева процессов и модели изменения настройки. |
| Зависимости | `npm ci --offline` после фиксации lockfile, TypeScript, C# и упаковка прошли. `npm audit --omit=dev` вернул 0 замечаний. Полный аудит дал 11 замечаний в существующих зависимостях сборки, из них 7 high и 4 moderate. |

Регрессии покрывают Unicode и пробелы в путях, буквальную передачу аргументов, отсутствующий CLI, приоритет актуального встроенного EXE над npm-bootstrap, быстрый и 10,78-секундный ответ, независимый тайм-аут инициализации, отсутствие ответа, отмену, конкурентные события авторизации, повторную регистрацию того же ID, переключение синтетического бэкенда и откат настроек. Старый тест на POSIX-сигнал сохраняет проверку `SIGTERM` на POSIX и проверяет факт завершения процесса перед запуском следующего бэкенда на Windows.

## Сборка и артефакт

Сборка выполнялась через штатный x64-компилятор .NET Framework. Для повторной сборки на Windows x64 нужны Node.js 22+ и компилятор из Windows .NET Framework.

```powershell
npm.cmd ci
npm.cmd test
npm.cmd run package -- --target win32-x64
```

- Готовый файл — [tahaluh-codex-account-switcher-win32-x64-0.5.4.vsix](tahaluh-codex-account-switcher-win32-x64-0.5.4.vsix) в корне репозитория.
- Размер 132 615 байт. SHA-256 `a54d6379d090f508c9ec37ac801f04cb770c9888b419427ab9db8b66dd5b79ea`.
- Проверены все 46 записей архива, манифест `win32-x64` с версией `0.5.4`, PE x64 с GUI-подсистемой, лицензия и скомпилированная логика входа. В архиве отсутствуют CMD-лаунчер, файлы профилей или настроек, история, логи, тесты, исходники C# и зависимости разработки.
- Команды воспроизводят функциональную сборку. Временные метки и идентификаторы штатного компилятора и упаковщика могут менять хеш повторно собранного файла.

## Ревью безопасности и ограничения

- Нативный запуск не использует оболочку. Входные аргументы с кавычками, обратными слешами, служебными символами и Unicode проверены на реальном EXE. stdout остаётся доступен JSON-RPC, диагностика EXE идёт в stderr.
- Временные файлы записываются эксклюзивно рядом с целевым файлом и переименовываются после закрытия. На POSIX выставляются права владельца, Windows использует ACL каталога пользовательского хранилища. VSIX и Git проверены по спискам файлов. Тесты использовали синтетические профили, без чтения содержимого реальных `auth.json`, токенов и истории.
- Патч использует штатные ограничения Windows и Node.js. Механизмы переключения при квоте, политики повторов, системные настройки, PATH пользователя и установленная конфигурация расширений не изменялись.
- Очередь реестра действует внутри одного VS Code extension host. Она закрывает гонку между polling и закрытием терминала и потерю обновлений при нескольких операциях в одном host. Независимые окна VS Code по-прежнему используют отдельные экземпляры VS Code Memento. Одновременное редактирование реестра в таких окнах отдельно не подтверждено.
- При холодном старте официальный Codex может запросить launcher до активации Codex Account Profiles. В этом случае первый запуск использует последний сохранённый доступный путь. Следующие запуски используют обновлённый путь после активации.
- Наследуемый npm-bootstrap остаётся резервом при неизвестной структуре npm-пакета. Проверка Job Object относится к процессам, запущенным через Windows EXE. Для прямых RPC из extension host проверено завершение непосредственно запущенного процесса.
- В этой работе не проверены GUI-интеграция с рабочим профилем, визуальное отсутствие окон, обновление официального расширения в уже открытом VS Code, Windows ARM64/x86 и полные прогоны на Linux/macOS. Отдельный `npm run test:native` с настоящим CLI и историей не запускался. Сквозной Windows-прогон использовал синтетический сервер.

## Изменённые файлы и коммиты

- Разрешение и запуск CLI — `bin/codex-process.js`, `bin/codex-account-profiles`.
- Исходники расширения — `src/accountStore.ts`, `src/codexClient.ts`, `src/extension.ts`, `src/fsUtils.ts`, `src/loginCompletion.ts`, `src/nativeLauncher.ts`.
- Скомпилированный JS — `dist/accountStore.js`, `dist/codexClient.js`, `dist/extension.js`, `dist/fsUtils.js`, `dist/loginCompletion.js`, `dist/nativeLauncher.js`.
- Launcher и упаковка — `native/WindowsLauncher.cs`, `native/build-windows.js`, `package.json`, `package-lock.json`, `.gitignore`, `.vscodeignore`.
- Тесты — `test/codexClient.test.js`, `test/codexProcess.test.js`, `test/fakeCodex.js`, `test/launcherIntegration.test.js`, `test/launcherRegression.test.js`, `test/loginCompletion.test.js`, `test/nativeLauncher.test.js`, `test/resetRpc.test.js`, `test/resetTracker.test.js`, `test/sharedHome.test.js`.
- Документация — `README.md`, `CHANGELOG.md`, `REPORT_WINCOMPAT_RU.md`.

| Коммит | Описание |
| --- | --- |
| `22bd333` | fix: resolve native Windows Codex executables |
| `b3639cd` | fix: support slow and cancellable account RPCs |
| `f623a24` | fix: add Windows native integration and serialize profile registration |
| `58e5d34` | test: exercise the Windows launcher and concurrent login events |
| `cd7f8bb` | docs: document Windows x64 packaging and rollback |

## Готовность к публикации

Ветка, Windows x64 VSIX и текст PR готовы к ревью. Для ручной проверки остаются установка в отдельном экземпляре VS Code, включение и восстановление исходной настройки, просмотр окна и журналов запуска, проверка обновления Codex и открытия синтетической истории. Этот VSIX сохраняет upstream ID для совместимости с профилями и откатом. Форк не публиковался в Marketplace. Установленная рабочая версия не обновлялась. Push, GitHub Release и создание PR ожидают отдельного подтверждения владельца.

## Draft pull request

**Fix Windows Native Integration and profile verification**

This patch replaces the Windows Native Integration batch launcher with a packaged x64 EXE. It uses the existing JavaScript proxy and passes standard streams through to the child, preserves argument boundaries and exit codes, and ties the process tree to a Windows Job Object. The patch addresses the launcher failure described in [upstream issue #1](https://github.com/tahaluh/codex-account-profiles/issues/1).

- Resolve native Codex executables from global npm layouts or the current official VS Code extension. Refresh the bundled CLI path when VS Code reports extension changes.
- Give account RPCs a configurable 60-second default deadline and a separate initialization timeout. Terminate the RPC child on timeout or cancellation.
- Share login verification between polling and terminal close. Commit each verified profile once, retain committed profiles on launcher-registry write failure, and preserve the prior user-level Codex CLI setting for rollback.

Windows x64 validation passed 96 automated tests with one POSIX shell test skipped. Five additional checks passed using VS Code's Electron executable in Node mode and a synthetic server. The x64 VSIX was built and its manifest and executable were inspected. GUI validation with the official extension and other architectures remains outstanding.
