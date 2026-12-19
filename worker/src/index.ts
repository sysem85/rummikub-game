import { RummikubRoom } from './roomDO';

export { RummikubRoom };

interface Env {
  ASSETS: Fetcher;
  RUMMIKUB_ROOM: DurableObjectNamespace<RummikubRoom>;
}

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generateRoomCode(): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += CODE_CHARS[bytes[i] % CODE_CHARS.length];
  }
  return code;
}

function corsHeaders(origin: string | null): HeadersInit {
  return {
    'Access-Control-Allow-Origin': origin || '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin');

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }

    if (url.pathname === '/api/health') {
      return Response.json(
        { ok: true, service: 'rummikub-cloudflare-worker', timestamp: Date.now() },
        { headers: corsHeaders(origin) }
      );
    }

    if (url.pathname === '/api/rooms' && request.method === 'POST') {
      const roomCode = generateRoomCode();
      return Response.json({ ok: true, roomCode }, { headers: corsHeaders(origin) });
    }

    const wsMatch = url.pathname.match(/^\/api\/room\/([A-Za-z0-9]{4,8})\/ws$/);
    if (wsMatch) {
      const roomCode = wsMatch[1].toUpperCase();
      const id = env.RUMMIKUB_ROOM.idFromName(roomCode);
      const stub = env.RUMMIKUB_ROOM.get(id);

      const forwarded = new Request(request, {
        headers: new Headers([
          ...request.headers.entries(),
          ['X-Room-Code', roomCode],
        ]),
      });
      return stub.fetch(forwarded);
    }

    // Serve static frontend assets (React SPA)
    return env.ASSETS.fetch(request);
  },
};
