# Raifchat

Личная альтернатива ManyChat для Instagram. Человек комментирует ваш пост, и приложение само:

- отвечает ему в комментариях, и/или
- отправляет ему личное сообщение.

Как это работает:

1. Подключаете свой Instagram (профессиональный аккаунт: Бизнес или Автор).
2. Добавляете пост: выбираете из сетки или вставляете ссылку.
3. Выбираете условие: **любой комментарий** или **только если есть слово** (например «цена»).
4. Выбираете действие: **ответ в комментарии**, **личное сообщение** или **оба**, и пишете текст.
5. До **20 активных постов** одновременно на один аккаунт.

Другие люди могут пользоваться приложением: администратор создаёт код приглашения, человек регистрируется с ним и подключает свой Instagram. Каждый видит только свои посты.

## Что внутри

| Часть | Где |
|---|---|
| Интерфейс (React + Vite + Tailwind), на русском | `src/` |
| База данных, правила доступа, лимит 20 постов | `supabase/migrations/` |
| Подключение Instagram, список постов | `supabase/functions/ig-api` |
| Приём комментариев и отправка ответов | `supabase/functions/ig-webhook` |

## Установка (один раз, ~1 час)

### 1. Supabase

1. Создайте новый проект на supabase.com.
2. Впишите его ref в `supabase/config.toml` (`project_id`).
3. Примените базу: `supabase link --project-ref ВАШ_REF && supabase db push`
   (или вставьте файл из `supabase/migrations/` в SQL Editor и выполните).
4. Authentication → URL Configuration → **Site URL** = адрес вашего приложения (например `https://raifalex.github.io/Raifchat/`).

### 2. Приложение Meta

1. developers.facebook.com → **Create app** → сценарий **Manage messaging & content on Instagram**.
2. Instagram → **API setup with Instagram business login**:
   - скопируйте **Instagram app ID** и **Instagram app secret**;
   - в **Set up Instagram business login** → Business login settings → **OAuth redirect URIs** впишите
     `https://ВАШ_REF.supabase.co/functions/v1/ig-api`
   - в **Configure webhooks**:
     - Callback URL: `https://ВАШ_REF.supabase.co/functions/v1/ig-webhook`
     - Verify token: любая придуманная строка (та же, что в `IG_WEBHOOK_VERIFY_TOKEN` ниже)
     - подпишитесь на поле **comments** (и **messages**).

### 3. Секреты и функции

```sh
supabase secrets set IG_APP_ID=... IG_APP_SECRET=... IG_WEBHOOK_VERIFY_TOKEN=придуманная_строка
supabase functions deploy ig-api
supabase functions deploy ig-webhook
```

Порядок важен: сначала функции, потом нажимайте **Verify and save** в настройках вебхука у Meta.

### 4. Интерфейс (бесплатно, GitHub Pages)

Сайт собирается и публикуется автоматически при каждом push в `main` (`.github/workflows/pages.yml`).

Один раз: Settings → Pages → Source: **GitHub Actions**. Адрес: `https://raifalex.github.io/Raifchat/`

В Supabase → Authentication → URL Configuration: Site URL и Redirect URLs = этот адрес.

Откройте сайт и **сразу** зарегистрируйтесь: первый зарегистрированный становится администратором.

### 5. В самом Instagram

Настройки → Сообщения и ответы на истории → Управление сообщениями → **Подключённые инструменты** → разрешите доступ к сообщениям. Без этого личные сообщения не отправятся.

## Ограничения, о которых нужно знать заранее

- **Режим разработки (Development).** Пока приложение Meta не прошло проверку, оно работает только для аккаунтов, добавленных как тестировщики: App roles → Roles → Instagram testers. Человек принимает приглашение в Instagram: Настройки → Сайты и приложения → Приглашения тестировщиков. Для себя и нескольких знакомых этого достаточно.
- **Чтобы давать доступ кому угодно**, приложение нужно перевести в Live: App Review на `instagram_business_manage_comments` и `instagram_business_manage_messages` (Advanced Access) и верификация бизнеса. Это недели, а не часы, и Meta может отказать.
- **Личное сообщение** (private reply): одно на комментарий и только в течение 7 дней после комментария. Это правило Instagram, не приложения.
- **Частота.** У Instagram есть лимит на автоматические сообщения (порядка 200 в час на аккаунт). Для вирусного поста с тысячами комментариев часть ответов упадёт с ошибкой; её будет видно в журнале.
- **Одинаковые ответы** подряд Instagram может пометить как спам. Добавляйте 3-5 вариантов ответа: приложение выбирает случайный.
- **Токен доступа** живёт 60 дней и продлевается автоматически, когда приходят комментарии или вы открываете приложение. Если два месяца не было ни того, ни другого, просто нажмите «Подключить Instagram» заново.

## Локальный запуск

```sh
cp .env.example .env   # заполните значения
npm install
npm run dev
```

## Безопасность

Репозиторий публичный. Поэтому:

- Ключи Instagram (`IG_APP_SECRET` и др.) хранятся только в секретах Supabase, не в коде.
- Файл `.env` в `.gitignore`. В репозитории только `.env.example` с заглушками.
- `VITE_SUPABASE_PUBLISHABLE_KEY` публичный по своей природе (он и так виден в браузере). Защиту данных обеспечивают правила доступа (RLS) в базе: каждый пользователь видит только свои записи, токены Instagram недоступны из браузера вообще.
- Никогда не коммитьте `service_role` ключ Supabase.

## Проверки (CI)

При каждом push в `main` GitHub Actions собирает интерфейс и проверяет типы в серверных функциях (`.github/workflows/ci.yml`).
