# Test images for run.mjs. The two checkers run every real check, then lose all or one line of the report.
FROM factory-checker AS no-report
CMD ["sh", "-c", "node /checks/run.mjs > /dev/null"]
FROM factory-checker AS short-report
CMD ["sh", "-c", "node /checks/run.mjs | node -e \"const r = JSON.parse(require('fs').readFileSync(0)); r.results.pop(); console.log(JSON.stringify(r))\""]
# Stands in for Claude Code and delivers the correct version.
FROM factory-agent AS good-agent
COPY fixtures/fixed /good
COPY evidence/controls/claude /usr/local/bin/claude
