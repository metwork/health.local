FROM node:24-alpine
WORKDIR /app
RUN mkdir /data && chown node:node /data
COPY backup.mjs archive.mjs server.mjs dashboard.mjs index.html app.js style.css ./
USER node
ENV HOST=0.0.0.0 DB_PATH=/data/health.sqlite
CMD ["node","server.mjs"]
