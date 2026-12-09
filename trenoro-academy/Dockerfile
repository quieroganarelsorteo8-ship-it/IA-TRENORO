FROM node:22-alpine
WORKDIR /app
COPY backend/tutor.mjs backend/knowledge.mjs backend/usage.mjs backend/generation.mjs backend/identity.mjs backend/accounts.mjs backend/academy.mjs backend/registry-backup.mjs backend/usage-report.mjs ./backend/
RUN mkdir -p /data /identity /media && chown node:node /data /identity /media
USER node
ENV PORT=8080 KNOWLEDGE_REGISTRY=/data/knowledge.json
EXPOSE 8080
CMD ["node","backend/tutor.mjs"]
