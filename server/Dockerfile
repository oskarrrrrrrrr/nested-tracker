# Build from the top of the repo:  docker build -f server/Dockerfile .
FROM node:24-alpine
LABEL org.opencontainers.image.source=https://github.com/oskarrrrrrrrr/nested-tracker
WORKDIR /app
COPY server/server.js server/auth.js ./
COPY server/public ./public
COPY app ./public
ENV NODE_ENV=production DATA_DIR=/data
USER node
EXPOSE 3000
HEALTHCHECK --interval=60s --timeout=5s CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1
CMD ["node", "server.js"]
