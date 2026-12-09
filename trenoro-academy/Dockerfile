FROM node:22-alpine
WORKDIR /app
COPY backend/tutor.mjs backend/knowledge.mjs backend/usage.mjs backend/generation.mjs ./backend/
RUN mkdir -p /data && chown node:node /data
USER node
ENV PORT=8080 KNOWLEDGE_REGISTRY=/data/knowledge.json
EXPOSE 8080
CMD ["node","backend/tutor.mjs"]
