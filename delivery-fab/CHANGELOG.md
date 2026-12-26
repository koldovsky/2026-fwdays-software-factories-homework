# Changelog

## 2026-12-25

- The input gate refuses an unclear ticket and prints the hash that a person approves.
- The check line gives `ACCEPTED`, `REJECTED` or `NOT_PROVEN` and writes an evidence file.
- The drill shows that the check line accepts one good version and rejects three planted defects.
- The `deliver` workflow lets Claude build an approved ticket, checks the result on another machine and allows one retry.
- A second agent reviews each candidate that passed the checks. A high finding counts only when a machine can reproduce it.
- An accepted delivery opens a draft pull request with evidence and updates Linear. A release check compares the pull request with the accepted commit.
- A ticket can name a second target, `token-burn-dashboard`, with its own checks and hidden cases.
