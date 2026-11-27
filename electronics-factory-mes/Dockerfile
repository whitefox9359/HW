FROM node:24-slim

WORKDIR /app

COPY package.json ./
COPY src ./src
COPY public ./public

RUN mkdir -p /app/data

ENV NODE_ENV=production
ENV DB_PATH=/app/data/factory.sqlite

EXPOSE 3000

CMD ["node", "src/server.js"]
