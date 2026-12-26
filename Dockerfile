# syntax=docker/dockerfile:1
FROM node:24-slim
WORKDIR /app

COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund

COPY server.mjs ./

ENV NODE_ENV=production
ENV TIKTOK_BRIDGE_HOST=0.0.0.0
ENV TIKTOK_BRIDGE_PORT=8165

EXPOSE 8165
CMD ["node", "server.mjs"]
