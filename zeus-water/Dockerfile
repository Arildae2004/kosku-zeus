FROM node:24-alpine

WORKDIR /app
ENV NODE_ENV=production
ENV PORT=7860

COPY . .

EXPOSE 7860
CMD ["node", "server.mjs"]
