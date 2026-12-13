FROM node:20-alpine
WORKDIR /app
COPY . .
ENV HOST=0.0.0.0
CMD ["node", "server/server.mjs"]
