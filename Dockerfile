FROM node:24-slim
WORKDIR /app
COPY package.json ./
COPY server ./server
COPY public ./public
ENV NODE_ENV=production PORT=3000 DB_PATH=/data/citi.db COOKIE_SECURE=true
VOLUME /data
EXPOSE 3000
CMD ["node", "server/server.js"]
