# Conundrum React

Веб-приложение для генерации и прохождения обучающих головоломок на основе загруженного текста (кроссворд, филворд, ребус) с поддержкой LTI и PDF-экспорта. Данные преподавателей, головоломок и попыток хранятся локально в SQLite.

## Что умеет проект

- Генерация игровых заданий из пользовательского документа (`/api/generate-game`).
- Поддержка нескольких режимов отображения (кроссворд, филворд, ребус).
- Пересчёт раскладки кроссворда (`/api/recalculate-game-layout`).
- Экспорт задания в PDF (`/api/generate-pdf`).
- Регистрация/вход преподавателей по JWT + httpOnly-cookie, управление своими головоломками и просмотр аналитики.
- Публичный запуск головоломки по `share_id` и сохранение попыток учеников без авторизации.
- LTI-интеграция: запуск из LMS, определение ролей, отправка оценки, сохранение параметров генерации.

## Стек

**Frontend**
- React (Vite)
- React Router
- Nginx (раздача статики и проксирование)

**Backend**
- Node.js + Express
- SQLite (`better-sqlite3`), файл `server/data/conundrum.db`
- JWT (`jsonwebtoken`), bcryptjs, cookie-parser
- Multer (загрузка файлов)
- PDFKit
- OAuth / LTI middleware

**Инфраструктура**
- Docker / Docker Compose
- Разделение на 2 контейнера: `client` и `server`
- Healthcheck для каждого сервиса

## Структура репозитория

```text
.
├── client/                 # React-приложение
├── server/                 # Express API + SQLite + LTI + генерация PDF
│   ├── db/                 # схема БД и репозитории
│   ├── controllers/        # AuthController, PuzzleController, GameController
│   ├── middleware/         # аутентификация и LTI
│   ├── routes/             # API-роуты
│   └── data/               # локальный SQLite-файл (не коммитится)
├── docker-compose.yml      # Оркестрация контейнеров
└── README.md
```

## База данных

По умолчанию используется локальный SQLite: файл создаётся автоматически при первом запуске (`server/data/conundrum.db`, включается `journal_mode = WAL` и `foreign_keys = ON`), путь можно переопределить переменной `DB_PATH`. Таблицы: `users`, `puzzles`, `puzzle_attempts`, `lti_configurations`.

> **Важно для Render и других контейнеров с ephemeral FS:** файл внутри образа живёт только до рестарта/редеплоя. После рестарта пользователи и пазлы исчезают, а старые токены в браузере дают `401 Unauthorized`. Для рабочего деплоя используйте внешнюю базу. Клиент при `401 Unauthorized` очищает токен и предлагает войти заново, но уже потерянные данные без постоянного хранилища не восстанавливаются.

### Внешняя база (libSQL / Turso)

Задайте `TURSO_DATABASE_URL` (или `DATABASE_URL` с префиксом `libsql://`/`https://`) и `TURSO_AUTH_TOKEN`. Сервер подключится через `@libsql/client`, создаст таблицы при старте и будет работать с тем же SQL, что и локальный SQLite. Локальный режим включается, когда этих переменных нет.

1. Создайте базу в Turso: `turso db create conundrum`.
2. Получите URL и токен: `turso db show conundrum --url`, `turso db tokens create conundrum`.
3. Пропишите `TURSO_DATABASE_URL=libsql://...` и `TURSO_AUTH_TOKEN=...` в переменных окружения Render (и/или в `server/.env` для локального запуска).
4. Перезапустите сервер — схема применится автоматически.

Подойдёт и любой совместимый с libSQL хостинг, доступный по `https://`. Токен и URL должны быть именно у сервера: в клиент они не попадают.

## Переменные окружения

### 1) Корневой `.env` (для сборки client в docker-compose)

```env
VITE_API_URL=
VITE_BASE_URL=http://localhost
```

`VITE_API_URL` можно оставить пустым только там, где `/api` проксируется (Vite dev server или nginx в Docker). Для GitHub Pages укажите абсолютный адрес бэкенда без завершающего слеша, например `https://api.example.com`; иначе POST-запросы к статическому хостингу вернут `405 Not Allowed`. Значение читается через `import.meta.env.VITE_API_URL` во всех клиентских запросах.

### 2) `server/.env`

```env
PORT=5000
NODE_ENV=production

# CORS / сессии / JWT
# Можно перечислить несколько origin через запятую: https://one.example,https://two.example
# Для GitHub Pages обязательно добавьте https://<user>.github.io
ALLOWED_ORIGINS=http://localhost
SESSION_SECRET=<strong-session-secret>
JWT_SECRET=<optional-jwt-secret>          # если не задан — используется SESSION_SECRET
CLIENT_URL=http://localhost
DB_PATH=/app/data/conundrum.db             # опционально, локальный режим

# Внешняя БД (включается вместо DB_PATH, если задан сетевой URL)
TURSO_DATABASE_URL=libsql://<db>.turso.io
TURSO_AUTH_TOKEN=<turso-token>

# LTI 1.1
LTI_KEY=<lti-consumer-key>
LTI_SECRET=<lti-consumer-secret>

# AI / генерация: PRIMARY (ProxyAPI) → FALLBACK (OpenRouter)
PRIMARY_API_URL=https://api.proxyapi.ru/v1/chat/completions
PRIMARY_API_KEY=<proxyapi-key>
PRIMARY_MODEL=deepseek/deepseek-v4-flash
# По умолчанию для ProxyAPI reasoning выключается (reasoning_effort=none):
# без этого deepseek-v4-flash надолго задумывается над ребусами и ловит таймаут.
# low/medium/high — включить reasoning, off — не отправлять поле вовсе.
# PRIMARY_REASONING_EFFORT=none
FALLBACK_API_URL=https://openrouter.ai/api/v1/chat/completions
FALLBACK_API_KEY=<openrouter-key>
FALLBACK_MODEL=google/gemma-4-31b-it:free
# PRIMARY_API_URL можно заменить на https://api.deepseek.com/chat/completions
# или другой OpenAI-совместимый прокси без правок кода.
# Если PRIMARY_API_KEY не задан, используется только FALLBACK.
# Порядок можно поменять: AI_PRIMARY_PROVIDER=fallback
# Картинки ребусов — цветные Noto Emoji: модель отдаёт эмодзи,
# PNG 512x512 берётся по code point. Iconify и API-ключи не нужны.
```

Проверка первичного провайдера одним запросом (ключ не выводится в лог):

```bash
node server/scripts/check-ai-provider.js
```

## Запуск через Docker Compose (рекомендуется)

```bash
docker compose up -d --build
```

После запуска:
- Frontend: `http://localhost`
- Backend healthcheck: `http://localhost/api/health` (через прокси)  
  (внутри контейнера backend слушает `5000`)

Полезные команды:

```bash
# Логи
docker compose logs -f

# Остановка
docker compose down
```

## Локальный запуск без Docker

### Backend

```bash
cd server
npm ci
npm start
```

### Frontend

```bash
cd client
npm ci
npm start
```

## API

### Аутентификация

- `POST /api/auth/register` — `{email,password,username,occupation?,gender?}` → `{token,user}` (201).
- `POST /api/auth/login` — `{email,password}` → `{token,user}`.
- `GET /api/auth/me` — текущий пользователь по Bearer-токену или cookie `conundrum_token`.
- `POST /api/auth/profile` — `{username?,occupation?,gender?}` → `{user}`.
- `POST /api/auth/logout` — очищает cookie `conundrum_token` → `{success:true}`.

### Головоломки и аналитика (требуется авторизация)

- `GET /api/puzzles` — список своих головоломок с `attempt_count` и `avg_score`.
- `POST /api/puzzles` — создание `{name,game_type,game_data,tags?}`; доступно и без авторизации (гостевая головоломка).
- `GET /api/puzzles/:id` — головоломка по id (только владелец).
- `PUT /api/puzzles/:id` — обновление name/game_type/game_data/tags (только владелец).
- `DELETE /api/puzzles/:id` — удаление вместе с попытками (только владелец).
- `GET /api/puzzles/:id/analytics` — попытки, средний балл, уникальные ученики и самые частые ошибочные слова.

### Публичный запуск (без авторизации)

- `GET /api/play/:shareId` — головоломка по короткому `share_id`.
- `POST /api/play/:shareId/attempt` — `{student_name,score,duration_sec,wrong_words}` → сохранённая попытка (201).

### LTI и прочее

- `GET /api/lti/config/:resourceLinkId` — сохранённые `generation_params` (требуется авторизация).
- `PUT /api/lti/config/:resourceLinkId` — `{generationParams}` → `{success:true}` (только преподаватель LTI).
- `POST /api/generate-game` — генерация игры по загруженному файлу.
- `POST /api/recalculate-game-layout` — перерасчёт layout кроссворда.
- `POST /api/track-activity` — трекинг активности.
- `POST /api/generate-pdf` — формирование PDF.
- `POST /api/lti/submit-score` — отправка результата в LMS через LTI.
- `GET /api/health` — проверка состояния backend.
- `POST /lti/launch` — LTI launch с редиректом в клиент.

### Настройка Moodle (LTI 1.1)

- Consumer key / secret: `LTI_KEY` и `LTI_SECRET` в `server/.env`.
- Launch URL: `https://<ваш-хост>/lti/launch` (именно без `/api`; nginx проксирует этот путь на backend).
- `CLIENT_URL` — публичный адрес клиента. Для GitHub Pages можно указать `https://<пользователь>.github.io` — подпапка репозитория добавится автоматически; либо задать полный адрес с путём. Для нестандартного деплоя используйте `CLIENT_BASE_PATH=/<путь>`.
- Роли: `Instructor`/`Teacher`/`Administrator`/`ContentDeveloper`/`TeachingAssistant` открывают форму настройки задания, `Learner` — режим решения. Изменить конфигурацию задания может только преподаватель.
- Оценка отправляется в `lis_outcome_service_url` из launch-запроса; данные outcome встроены в JWT, поэтому отправка работает даже если браузер блокирует сторонние cookie внутри iframe.

## Тесты

```bash
# backend
cd server && npm test

# frontend
cd client && npm test
```
