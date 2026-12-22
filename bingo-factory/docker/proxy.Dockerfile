# The only way out of the agent's network. Allows the hosts in ALLOWED_HOSTS and refuses the rest.
FROM node:24-slim
COPY --chmod=644 proxy.mjs /proxy.mjs
USER node
CMD ["node", "/proxy.mjs"]
