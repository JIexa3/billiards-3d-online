# 🏆 Grand Game Club Online — Бильярд 3D, Шахматы, Карты «Дурак»

Единый мультиплеерный игровой клуб для браузера (ПК, мульти-мониторные системы и смартфоны iOS/Android):

1. **🏠 Главный портал (`index.html`)** — выбор игры, общий никнейм, мгновенный вход по 5-буквенному коду комнаты и живой список открытых столов по всем 3 играм.
2. **🎱 Бильярд 3D (`billiards.html`)** — WebGL 3D физика и винт битка, до 8 игроков по командам (`Scotch` / `Streak`), дисциплины `8-Ball`, `9-Ball`, `Русская пирамида` (со «свояками») и `Свободный`, американские и узкие русские лузы, защита курсора на 2+ мониторах.
3. **♟️ Шахматы (`chess.html`)** — все правила ФИДЕ (рокировка, взятие на проходе, превращение пешки, пат, мат, троекратное повторение, правило 50 ходов), часы Блиц/Рапид, 4 уровня ИИ (Alpha-Beta), онлайн с другом + зрители, игра вдвоём на одном экране.
4. **🃏 Карты «Дурак» (`durak.html`)** — Подкидной и Переводной Дурак, колоды 36 и 52 карты, от 2 до 6 игроков, командный режим `2×2`, умные ИИ-боты и анти-чит сериализация скрытых карт на сервере.

---

## 🚀 Быстрый запуск локально

```bash
npm install
npm start
# Откройте http://localhost:3000
```

---

## ⚡ Миграция с Render Free на быстрый сервер без засыпаний

В репозитории уже подготовлены готовые конфигурации для быстрого переноса:

### 1. VPS (Timeweb Cloud / Aeza / Selectel / Hetzner — минимальный пинг 5–18 мс, 24/7)
```bash
git clone https://github.com/JIexa3/billiards-3d-online.git
cd billiards-3d-online
npm ci --omit=dev
npm install -g pm2
pm2 start ecosystem.config.js
pm2 save && pm2 startup
```
Или через Docker:
```bash
docker build -t grand-game-club .
docker run -d --name game-club --restart unless-stopped -p 3000:3000 grand-game-club
```

### 2. Railway.app (авто-деплой из GitHub в 1 клик, регион Europe West)
1. Зайдите на `railway.app` → **New Project** → **Deploy from GitHub repo** → выберите `billiards-3d-online`.
2. Railway автоматически подхватит `railway.json` и `Dockerfile` (с проверкой `/healthz` и поддержкой WebSockets `/ws`).

### 3. Fly.io (регион `waw` Варшава / `fra` Франкфурт, без сна)
```bash
fly launch --copy-config --no-deploy
fly deploy
```
