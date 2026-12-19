# 🐼 Rummikub 魔力橋樂園 (Kids Cartoon Edition)

A kid-friendly cartoon Rummikub web game with **Single-Player AI** and **Online Multiplayer Rooms**, built for **100% Cloudflare Workers + Durable Objects** (single URL, zero cold-start sleep, works on Cloudflare's Free plan!).

## ✨ Features / 功能特色
- **卡通童趣風格**：立體積木牌面、顏色小圖示（♥／💧／★／🐾）方便小朋友認色、原創 SVG 微笑小丑 Joker、10 款動物頭像（🐼 🦊 🐰 🦁 🐸 🦄…）
- **生動動畫與音效**：出牌彈跳動畫、抽牌金光飛入、選牌跳動、AI 思考氣泡、破冰／勝出滿天彩帶煙花、內建可愛積木音效（可一鍵靜音 🔊/🔇）
- **即時 Emoji 互動**：牌枱內置 Emoji 快捷列（👏 🎉 😂 😮 🤔 ❤️ 🔥 💪），多人連線即時同步飄出氣泡，單人模式 AI 亦會俾反應
- **單人打 AI + 多人開房**：支援 1–3 個 AI（簡單／中等／困難）、6 位房號開房、一鍵複製邀請連結（`?room=CODE`）、多人房加 AI 補位、可開關回合限時
- **繁體中文／English 雙語切換**，支援 Drag & Drop 及多選點放雙操作

---

## 💻 Local Development / 本機開發

Requires **Node.js 18+**.

```bash
npm install
npm run dev
```

- Frontend (Vite): `http://localhost:5173`
- Backend (Cloudflare Worker + Durable Object local emulator): `http://localhost:8787`

Run unit tests for rules engine & AI:
```bash
npm test
```

---

## ☁️ Deploy to Cloudflare Workers (Free Plan) / 免費部署去 Cloudflare

### 方法 1：一條指令 CLI 部署（最快）
```bash
npm install
npx wrangler login
npm run deploy
```
部署完成後，Wrangler 會給你一個網址（例如 `https://rummikub-game.<your-subdomain>.workers.dev`），直接發俾朋友／小朋友開 link 就玩得！

### 方法 2：GitHub 自動部署（Cloudflare Dashboard）
1. 將呢個 Git repository Push 上 **GitHub**。
2. 登入 [Cloudflare Dashboard](https://dash.cloudflare.com/) → **Workers & Pages** → **Create** → **Import a repository**。
3. 揀你嘅 GitHub repo：
   - **Build command**：`npm run build`
   - **Deploy command**：`npx wrangler deploy`
4. 完成！以後每次 `git push` 都會自動更新上線。
