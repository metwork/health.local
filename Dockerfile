FROM node:24-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && mkdir /data && chown node:node /data
COPY . .
RUN node scripts/build.mjs --check
USER node
ENV HOST=0.0.0.0 DB_PATH=/data/health.sqlite
CMD ["node","server.mjs"]
