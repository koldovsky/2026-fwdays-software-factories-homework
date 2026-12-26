# Контейнер агента: Node і Claude Code. Жодного файла проєкту в ньому немає.
FROM node:24-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202
RUN npm install -g @anthropic-ai/claude-code@2.1.333 && npm cache clean --force
USER node
WORKDIR /home/node
