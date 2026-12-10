# Эксплуатация на Selectel

[Расходы](https://budget.135-106-167-202.sslip.io) работают на Selectel (`135.106.167.202`) в отдельном проекте Docker Compose `life-budget`. Caddy в `deploy-caddy-1` обращается к `budget-app:4173` по сети `deploy_default`. SQLite хранится на `life-budget_budget_data`.

## Локальный запуск собранной версии

Используйте Node.js из `.node-version`, выполните `npm ci` и `npm run build`. Для `BUDGET_ORIGIN` укажите `http://127.0.0.1:4173`, для `BUDGET_DATABASE` — путь к отдельному тестовому файлу. Сгенерируйте ключ сеанса командой `openssl rand -hex 32`. Команда `node scripts/password-hash.ts` читает пароль из stdin и возвращает значение для `BUDGET_PASSWORD_HASH`. Передайте переменные через локальный файл окружения с правами `0600` и запустите `node --env-file=.env src/server/index.ts`.

## Выпуск

Пуш в `main` запускает [GitHub Actions](../.github/workflows/verify.yml). После `npm run verify` GitHub передаёт серверу SHA. Запуск из интерфейса Actions доступен для текущего `main`.

На VPS `/usr/local/sbin/life-budget-release` — установленная копия [скрипта выпуска](../deploy/release.sh). Ключ Actions ограничен командой `deploy <SHA>`. У checkout `/root/life-budget` свой ключ для чтения GitHub. Закрытые ключи, проверенные host keys и данные пользователей хранятся вне Git, а значения `DEPLOY_SSH_KEY` и `DEPLOY_KNOWN_HOSTS` передаются Actions через Secrets. Файл окружения приложения остаётся в `/etc/life-budget.env` с правами `0600`. Для новой установки используйте [шаблон](../deploy/.env.example).

Скрипт сверяет SHA с GitHub `main`, создаёт и проверяет резервную копию, обновляет checkout и только сервис `life-budget`. Сверка [healthz](https://budget.135-106-167-202.sslip.io/healthz) подтверждает развёрнутую ревизию. При сбое автоматически откатывается образ с совместимой схемой. Оператор обновляет установленную копию скрипта командой `install -m 0755 deploy/release.sh /usr/local/sbin/life-budget-release`. Для ручного выпуска он запускает этот файл с SHA из GitHub `main`.

Первый выпуск требует блока [Caddyfile.budget](../deploy/Caddyfile.budget) в действующем Caddyfile. Сохраните копию исходного файла, проверьте итоговый файл через `caddy validate`, примените через `caddy reload`. Файл смонтирован как bind mount отдельного файла, поэтому обновляйте содержимое с сохранением inode. После reload проверьте HTTPS для «Расходов», Notes и Vocabulary. При следующих выпусках маршрут Caddy трогать не нужно.

## Копии, восстановление и откат

Перед выпуском экспортируйте `BUDGET_RELEASE` запущенного коммита, `RESTIC_REPOSITORY` и `RESTIC_PASSWORD_FILE`, затем выполните `deploy/backup.sh`. Скрипт создаёт согласованную онлайн-копию SQLite, проверяет целостность и передаёт её в Restic. Рабочие данные и пробные копии держите вне Git. Для первого выпуска используется зашифрованный репозиторий `/root/life-budget-backups` на VPS с ключом `/etc/life-budget-backup.key`. Для защиты от потери VPS нужен отдельный репозиторий Restic в приватном Selectel S3. Копию ключа храните отдельно от сервера.

Для проверки выгрузите `restic dump latest budget.sqlite` в отдельный файл. Проверьте его командой `node scripts/database.ts verify <копия>` и откройте изолированным экземпляром приложения. При восстановлении расчистите сеансы и назначьте новое поколение командой `node scripts/database.ts reseed <копия>` до запуска сервиса с восстановленной базой. Клиент с предыдущим поколением предложит сверить данные по [правилам обмена](architecture.md).

Если обновление не прошло health-check и схема совместима, запустите предыдущий образ по SHA с `up -d --no-build --wait`. При несовместимой схеме остановите запись только в «Расходы», сохраните текущую базу отдельно и перед восстановлением сверяйте записи, созданные после копии. В резервную копию входят покупки, которые уже принял сервер.
