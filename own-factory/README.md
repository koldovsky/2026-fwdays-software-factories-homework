# own-factory

A small software factory around one task: GG-01, a guard for git commands ([task card](task-card.md)).
A model proposes a change. The controller decides what happens with it, from gate results only.

## Reproduce the refusal

You need Git, Node.js 22.13 or later and a running Docker engine. No packages, keys or paid calls.
Run the commands from the repository root.

```sh
node own-factory/factory.mjs demo
```

The first start downloads the Node image that `policy.json` pins by digest. The command judges three control versions:

| Version | What it does | Expected result |
|---|---|---|
| `control/defect/` | looks for `git` and `push` only side by side | `REJECTED`, `GATE_REGRESSION`, cases G1 and G2 |
| `control/defect-overblock/` | looks for `push` anywhere after `git` | `REJECTED`, `GATE_REGRESSION`, case G2 |
| `control/fixed/` | splits the command into words first | `ACCEPTED` |

The exit code is 0 only when all three results are as expected. Open `own-factory/runs/demo/index.html` to see them.
To compare a stored candidate with its report, run `node own-factory/factory.mjs verify <run>`.
To see the stop, create the file `own-factory/STOP` and run the demo again. Then remove the file.

## How a candidate is judged

1. The candidate folder is copied once. Its digest covers the path, size and SHA-256 of every file.
2. The gates run in this order and stop at the first failure: boundary, structure, public, regression, holdout.
3. Candidate code runs only in a container. The controller sends inputs, gets answers and compares full values itself.
4. The report holds the verdict, one reason code, the gate counts and the digests of the rules.

| Verdict | Meaning |
|---|---|
| `ACCEPTED` | every gate is full; the release still waits for a person |
| `REJECTED` | the candidate failed a gate |
| `NOT_EARNED` | no decision about the candidate: a stop, a limit or an incomplete check |
| `BLOCKED` | the work was not allowed to start or to continue |

There are two oracles. `published` is the public and regression cases; everyone can read them. `private` adds the
holdout, which is never in this repository. A private run without the holdout file gives `NOT_EARNED`.

## Limits of trust

- **The maker runs on the host, not in a container.** Claude Code with `--restricted` confines its file tools to a
  disposable folder. It has no shell, web or MCP tool. The records in `runs/probe/` show a refused read and a refused
  write outside that folder. This is a boundary of the tool, not of the operating system.
- **User-level instructions do not reach the maker.** With `--restricted --safe-mode` the session did not know the
  user's `CLAUDE.md`. The same question without the two flags quoted the file, so the check can see it.
- **The container bounds the candidate only.** It has no network and one read-only mount. It shares the kernel of the
  Docker host.
- **The structure gate is a text check.** It refuses the known ways to reach the host, but a text check is never
  complete. An accepted file is not proven safe to run outside the container: read the diff first.
- **Names are not authenticated.** An approval is a name next to a digest.
- **The cost is what Claude Code reports.** Under a subscription it is an estimate at API prices, not a bill.
- **`verify` finds a changed candidate, not a rewritten history.** Someone who can change the reports, the snapshots and
  the commits together can change the evidence.

## Tests

```sh
node --test own-factory/test/*.test.mjs
```

The sandbox tests start real containers.
