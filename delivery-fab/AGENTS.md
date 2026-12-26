# Delivery Fab

A small AI software factory that runs on GitHub Actions. It builds Request Inbox in
`product/`, or a small change in another repository that `factory/targets.ts` names. Read `README.md` first.

- Commands: `npm test`, `npm run typecheck`. Node.js runs the TypeScript files directly.
- Add no runtime dependency. Factory scripts stay under 1,150 lines in total, without tests.
- Write simple technical English. Prefer deleting to adding.
- One pull request per story. The owner merges.
- Never put secrets or hidden test cases in code, logs or pull requests.
- Never copy code or data of another target into this repository. Tests use invented targets.
- Pin GitHub Actions to a commit SHA. Never use `pull_request_target`.
- Pass ticket text through files or environment variables, never inside a shell line.
