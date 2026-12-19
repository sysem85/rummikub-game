# Rummikub 魔力橋 Web Game (Single-Player AI & Online Multiplayer)

A full-stack Rummikub web game built with **React (Vite + TypeScript)**, **Node.js (Express + Socket.io)**, and a shared **TypeScript Rules Engine + AI Solver**.

## Features / 功能特色
- **Single-Player Mode (單人打 AI)**: Play instantly against 1–3 AI opponents (Easy / Medium / Hard), runs locally in the browser with zero latency.
- **Online Multiplayer Rooms (多人連線開房)**: Create a room with a 6-character code, copy an invite link (`?room=CODE`), fill empty seats with AI bots, and toggle turn timers (Unlimited / 60s / 90s / 120s).
- **Official Standard Rules (標準官方規則)**:
  - 106 tiles (4 colors × 1–13 × 2 + 2 Jokers), 14 starting tiles per player
  - 30-point initial meld (破冰 30 分) strictly from hand without touching table sets
  - Full board manipulation after initial meld (extending, splitting runs, borrowing tiles, Joker swaps)
  - Live set validation, Hint solver, Undo/Reset turn, Sort by Number / Color, official end-of-round scoring
- **Bilingual UI (繁英雙語)**: Instant toggle between 繁體中文 (香港) and English.
- **Dual Controls**: Supports both **Drag & Drop** and **Click-to-Select / Click-to-Place** (desktop & mobile friendly).

---

## Local Development / 本機啟動

Requires **Node.js 18+**.

```bash
npm install
npm run dev
```

- Frontend: `http://localhost:5173`
- Backend (Socket.io): `http://localhost:3001`

Run unit tests for the rules engine & AI:
```bash
npm test
```

Production build & run:
```bash
npm run build
npm start
```

---

## Free Cloud Deployment / 免費雲端部署（俾朋友直接開 Link 玩）

### Option A: Render.com (Recommended — Free, Single Link for Both Frontend & Multiplayer)
1. Push this Git repository to **GitHub**.
2. Go to [render.com](https://render.com) → **New +** → **Blueprint** (or **Web Service**).
3. Connect your GitHub repo — Render automatically detects `render.yaml`:
   - **Build Command**: `npm install && npm run build`
   - **Start Command**: `npm start`
   - **Plan**: Free
4. Deploy! Share the generated `https://your-app.onrender.com` link with friends to create/join rooms.

### Option B: Vercel (Frontend) + Render (Backend)
1. Deploy the backend on Render (same as above) and copy its URL (e.g. `https://rummikub-api.onrender.com`).
2. Import the repo into **Vercel** with Root Directory set to `client`, and add environment variable:
   - `VITE_SERVER_URL=https://rummikub-api.onrender.com`

### Option C: Docker (Railway / Fly.io / Self-host)
```bash
docker build -t rummikub-game .
docker run -p 3001:3001 rummikub-game
```
