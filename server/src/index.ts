import cors from 'cors';
import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server } from 'socket.io';
import type {
  AIDifficulty,
  CreateRoomPayload,
  JoinRoomPayload,
  RoomActionResult,
  RoomSettings,
  Tile,
  TileSet,
} from '@rummikub/shared';
import { RoomManager } from './roomManager.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3001);
const CLIENT_ORIGIN = process.env.CLIENT_ORIGIN || '*';

const app = express();
app.use(cors({ origin: CLIENT_ORIGIN === '*' ? true : CLIENT_ORIGIN.split(',') }));
app.use(express.json());

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'rummikub-server', timestamp: Date.now() });
});

// Serve built React client in production (single-service deploy on Render/Railway/Docker)
const clientDistPath = path.resolve(__dirname, '../../client/dist');
if (fs.existsSync(clientDistPath)) {
  app.use(express.static(clientDistPath));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/socket.io') || req.path.startsWith('/api')) {
      return next();
    }
    res.sendFile(path.join(clientDistPath, 'index.html'));
  });
}

const httpServer = http.createServer(app);
const io = new Server(httpServer, {
  cors: {
    origin: CLIENT_ORIGIN === '*' ? true : CLIENT_ORIGIN.split(','),
    methods: ['GET', 'POST'],
  },
});

const rooms = new RoomManager(io);

io.on('connection', (socket) => {
  socket.on(
    'room:create',
    (payload: CreateRoomPayload, cb?: (res: RoomActionResult) => void) => {
      const res = rooms.createRoom(
        socket.id,
        payload?.playerName ?? 'Player',
        payload?.settings,
        payload?.avatar
      );
      cb?.(res);
    }
  );

  socket.on(
    'room:join',
    (payload: JoinRoomPayload, cb?: (res: RoomActionResult) => void) => {
      const res = rooms.joinRoom(
        socket.id,
        payload?.roomCode ?? '',
        payload?.playerName ?? 'Player',
        payload?.avatar
      );
      cb?.(res);
    }
  );

  socket.on(
    'room:settings',
    (settings: Partial<RoomSettings>, cb?: (res: RoomActionResult) => void) => {
      cb?.(rooms.updateSettings(socket.id, settings));
    }
  );

  socket.on(
    'room:addAI',
    (payload: { difficulty?: AIDifficulty }, cb?: (res: RoomActionResult) => void) => {
      cb?.(rooms.addAI(socket.id, payload?.difficulty ?? 'medium'));
    }
  );

  socket.on(
    'room:removeAI',
    (payload: { aiId: string }, cb?: (res: RoomActionResult) => void) => {
      cb?.(rooms.removeAI(socket.id, payload?.aiId));
    }
  );

  socket.on('room:start', (cb?: (res: RoomActionResult) => void) => {
    cb?.(rooms.startGame(socket.id));
  });

  socket.on(
    'game:commit',
    (
      payload: { table: TileSet[]; hand: Tile[] },
      cb?: (res: RoomActionResult) => void
    ) => {
      cb?.(rooms.commitTurn(socket.id, payload?.table ?? [], payload?.hand ?? []));
    }
  );

  socket.on('game:draw', (cb?: (res: RoomActionResult) => void) => {
    cb?.(rooms.drawTile(socket.id));
  });

  socket.on('game:emoji', (payload: { emoji: string }) => {
    if (payload?.emoji) rooms.sendEmoji(socket.id, payload.emoji);
  });

  socket.on('room:leave', () => {
    rooms.leaveRoom(socket.id);
  });

  socket.on('disconnect', () => {
    rooms.leaveRoom(socket.id);
  });
});

httpServer.listen(PORT, () => {
  console.log(`[rummikub-server] listening on http://localhost:${PORT}`);
});
