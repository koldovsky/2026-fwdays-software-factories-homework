# own-factory

A small software factory around one task: GG-01, a guard for git commands ([task card](task-card.md)).
A model proposes a change. The controller decides what happens with it, from gate results only.

## Recorded runs

Both runs used the same requirement, oracle, policy, factory code and image: the field `digests` is equal in both
reports. The records are in `runs/gg-01-00b3a3bedaa3-925885160255/`.

| Run | Candidate | Result |
|---|---|---|
| A, the known defect: `20261230T123934Z-22058784` | `e76351ca77f1` | `REJECTED`, `GATE_REGRESSION`: public 9/9, cases G1 and G2 failed |
| B, the change of the maker: `20261230T123939Z-840869d3` | `639911501d70` | `ACCEPTED`: regression 2/2, holdout 24/24, review 1/1, 71 cents |
| The stop file: `20261230T124640Z-c29ada4f` | none | `NOT_EARNED`, `STOP`: the maker was not called |

The version of run B is in `target/` since commit `87414e2`. It is not released. It misses some dangerous
forms, and for a command such as `timeout 60 git push` it is weaker than the base: see the [proof pack](proof-pack.md).
The holdout is private, so you cannot repeat run B. You can check its records:

```sh
node own-factory/factory.mjs verify 20261230T123939Z-840869d3 --commit 87414e2
node own-factory/factory.mjs trace GG-01
```

You can also judge both recorded candidates with the published cases. The first command prints `UNSTABLE`, because run A
fails at least one case. The second prints `STABLE`.

```sh
node own-factory/factory.mjs repeat own-factory/runs/gg-01-00b3a3bedaa3-925885160255/20261230T123934Z-22058784/snapshot 1
node own-factory/factory.mjs repeat own-factory/runs/gg-01-00b3a3bedaa3-925885160255/20261230T123939Z-840869d3/snapshot 1
```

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

## Prove the guards

```sh
node own-factory/factory.mjs prove
```

For each principle of the course, `guards/<principle>.mjs` holds a control fault and the outcome that has to follow.
The command makes a temporary copy of the repository, applies the fault and starts the real `factory.mjs` there. A stop
for another reason counts as a failure. Only the paid program is replaced: `guards/scripted-claude.mjs` stands in for
Claude Code. The run is free and takes less than a minute. The records are in `runs/prove/`.

- A guard of the kind `refusal` shows that the controller stopped. A guard of the kind `observation` shows a value.
- Each guard states its own limit in the field `limit`.
- `prove --live` also runs the paid cases: the real reviewer on a known defect and on the control reference.
- `NOT IMPLEMENTED` means that this factory has no mechanism for the principle.

## How a candidate is judged

1. Admission comes first. It checks the approval of the requirement, the approval of the rules by their owner, a case for
   every requirement, the plan on the card, the tools of each role and the queue of accepted changes.
2. The candidate folder is copied once. Its digest covers the path, size and SHA-256 of every file. A file that has no
   place in the product is named in the report and not stored, because the evidence is public.
3. The gates run in this order and stop at the first failure: boundary, structure, public, regression, holdout, review.
4. Candidate code runs only in a container. The controller sends inputs, gets answers and compares full values itself.
5. The reviewer is a second session without tools. It gives counterexamples. The controller runs each one twice against
   the candidate and once against the control reference. The candidate is refused when it is wrong at least once and the
   reference is right.
6. Each gate leaves a record in `gates/`. Without a full record of every gate for this digest there is no acceptance.
7. The report holds the verdict, one reason code, the gate counts and the digests of the rules. `chain.json` links the
   requirement, the diff, the gates, the review and the verdict. `trace GG-01` prints this chain.
8. A release is a separate command. It reads the evidence again. The person names the full digest of the candidate. Only
   a change of text on top of a released version needs no named person.

| Verdict | Meaning |
|---|---|
| `ACCEPTED` | every gate is full; the release still waits for a person |
| `REJECTED` | the candidate failed a gate |
| `NOT_EARNED` | no decision about the candidate: a stop, a limit or an incomplete check |
| `BLOCKED` | the work was not allowed to start or to continue |

A run that crashed has no report. The dashboard shows it as `NOT_EARNED UNFINISHED` with an unknown cost.

There are two oracles. `published` is the public and regression cases; everyone can read them. `private` adds the
holdout, which is never in this repository. A private run without the holdout file gives `NOT_EARNED`. The demo uses the
published oracle and has no review gate, because a review is a paid call.

## Limits of trust

- **The maker runs on the host, not in a container.** Claude Code with `--restricted` confines its file tools to a
  disposable folder. It has no shell, web or MCP tool. The records in `runs/probe/` show a refused read and a refused
  write outside that folder. This is a boundary of the tool, not of the operating system.
- **User-level instructions do not reach the maker.** With `--restricted --safe-mode` the session did not know the
  user's `CLAUDE.md`. A control session without the two flags quoted the file, but
  that session is not in `runs/probe/`.
- **The container bounds the candidate only.** It has no network and one read-only mount. It shares the kernel of the
  Docker host.
- **The structure gate is a text check.** It refuses the known ways to reach the host, but a text check is never
  complete. An accepted file is not proven safe to run outside the container: read the diff first.
- **Names are not authenticated.** An approval is a name next to a digest. The owner, the person who starts a run and the
  person who releases are the same one here.
- **The control reference can overrule the reviewer.** A finding counts only when the reference gives the expected answer.
  A gap that the reference shares with the candidate stays unconfirmed.
- **The product is a classifier, not protection for a terminal.** It does not see an action in a script, a shell variable
  or a git alias. It reads `sudo git push` as data of another program and allows it.
- **The guards use a scripted maker.** They show what the controller does, not what a model does. The probes, the live
  cases and the real runs show the model.
- **The cost is what Claude Code reports.** Under a subscription it is an estimate at API prices, not a bill.
- **`verify` finds a changed candidate, not a rewritten history.** Someone who can change the reports, the snapshots and
  the commits together can change the evidence.

## Tests

```sh
node --test own-factory/test/*.test.mjs
```

The sandbox tests start real containers. The unit tests cover the modules in `lib/`, except `prove`, `fixture` and
`probe`. The command `prove` covers the controller.
