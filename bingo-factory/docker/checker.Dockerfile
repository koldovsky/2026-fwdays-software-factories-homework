# The checker: Node, a browser and Playwright. No Claude Code, no token. The launcher runs it without a network.
FROM mcr.microsoft.com/playwright:v1.66.1-noble
RUN mkdir /opt/checker && cd /opt/checker && PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm install --no-save playwright@1.66.1
ENV HOME=/tmp
USER pwuser
WORKDIR /checks
CMD ["node", "/checks/run.mjs"]
