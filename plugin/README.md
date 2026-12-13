# jev-browser

MCP-сервер (stdio): `open`, `look`, `do`, `task`, `wait`. Один файл `server/Mcp.mjs`, нужен только Node 24+
и Chrome с отладочным портом `http://127.0.0.1:9222`.

## Пересборка

Исходники в `../src`. После правок: `pnpm plugin:build`, проверка запуска: `pnpm plugin:check`.

## Подключение

Все команды — из корня репозитория, абсолютных путей нет.

| Среда | Как | Откуда берётся путь |
|---|---|---|
| Claude Code | `claude plugin marketplace add .`, затем `claude plugin install jev-browser@jev-local` | `${CLAUDE_PLUGIN_ROOT}` в `.mcp.json` |
| Codex | `codex plugin marketplace add .`, плагин `jev-browser` ставится в приложении | `./server/Mcp.mjs` и `"cwd": "."` в `codex.mcp.json`, от папки плагина |
| DeepSeek Harness | запись из `dsh.patch.yml` в `cordis.patch.yml` профиля | `npx -y github:gordilovvv/jev-chrome`, путь не нужен |
| Любой другой MCP-клиент | команда `npx -y github:gordilovvv/jev-chrome http://127.0.0.1:9222` | то же |

Вместо `.` можно указать `gordilovvv/jev-chrome`, тогда клон не нужен.

Выключить: `claude plugin disable jev-browser`; в Codex — `enabled = false` у плагина.

## Данные

- Сервер запущен из папки проекта с исходниками: логи в `../logs`, ключ из `../.env` (`TYPESAFE_API_KEY`).
- Сервер запущен из копии (кэш плагинов, npx): всё в `~/.jev-browser` (`logs/`, `.env`).
- `JEV_BROWSER_DATA=<папка>` задаёт место явно.
