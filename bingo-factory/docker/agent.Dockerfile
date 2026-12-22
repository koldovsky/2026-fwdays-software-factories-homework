# The agent: Claude Code and Node, nothing from this project. The launcher mounts what it may see.
FROM node:24-slim
RUN npm install -g @anthropic-ai/claude-code@2.1.355 && npm cache clean --force
ENV HOME=/tmp DISABLE_AUTOUPDATER=1 CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1
USER node
WORKDIR /work
