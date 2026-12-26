# ExoLive TikTok LIVE Bridge (AGPL-3.0-only Sidecar)

Microservicio aislado licenciado bajo **AGPL-3.0-only** que encapsula [`tiktok-live-connector`](https://github.com/zerodytrash/TikTok-Live-Connector) en un proceso independiente del backend comercial `@exolive/api`.

## ¿Por qué existe este sidecar?

`tiktok-live-connector` y `tiktok-live-proto` utilizan la licencia **AGPL-3.0-only**. Importarlos directamente dentro de `@exolive/api` obligaría a abrir el código fuente de todo el servidor SaaS. Al ejecutarlo como proceso independiente comunicándose exclusivamente por HTTP + NDJSON autenticado:

- Este directorio (`services/tiktok-bridge/`) puede publicarse abiertamente bajo **AGPL-3.0-only**.
- `@exolive/api` y el resto de ExoLive V2 permanecen **100% libres de dependencias AGPL** y pueden mantenerse cerrados/comerciales.

## Uso local / producción

```bash
cd services/tiktok-bridge
npm install --omit=dev
TIKTOK_BRIDGE_HOST=127.0.0.1 \
TIKTOK_BRIDGE_PORT=8165 \
TIKTOK_BRIDGE_SECRET=tu-secreto-interno \
node server.mjs
```

Y en el `.env` de `@exolive/api`:

```env
TIKTOK_BRIDGE_URL=http://127.0.0.1:8165
TIKTOK_BRIDGE_SECRET=tu-secreto-interno
```

## Protocolo HTTP

- `GET /health` → `{ ok: true, service: "exolive-tiktok-bridge", license: "AGPL-3.0-only", activeStreams }`
- `GET /stream/:username` (con header `Authorization: Bearer <TIKTOK_BRIDGE_SECRET>`) → flujo `application/x-ndjson` con eventos `{ type, payload }`.
