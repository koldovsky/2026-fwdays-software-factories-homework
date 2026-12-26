# Delivery Fab

A small AI software factory: one ticket in, one checked pull request out.

It can build two targets. `product` is Request Inbox in this repository. `dashboard` is
another repository, `token-burn-dashboard`. The sections below describe `product`; see
"Targets" for the differences.

The factory refuses an unclear ticket. For a clear one, an agent builds the change,
another machine checks it, and a person decides about the merge.

## Commands

Node.js 22.18 or newer 22.x. Run `npm ci` first.

| Command | What it does |
| --- | --- |
| `npm test` | Tests of the factory |
| `npm run typecheck` | Type check |
| `npm run gate -- ABC-1` | Checks the ticket in `tickets/ABC-1/` and prints its hash |
| `npm run check -- --base <sha> --candidate <sha>` | Checks one version of the product and writes the evidence |
| `npm run drill` | Shows that the check line accepts a good version and rejects three planted defects |
| `npm run test:product` | Public tests of the product. They fail until the product has its features |

## Input gate

A ticket is a folder with `ticket.json` and `spec.md`. Copy `tickets/TEMPLATE/` to start.

The gate answers `REFUSED` with every reason, or `READY` with a hash of both files. It
refuses a missing field, a criterion without a check command that exists, a criterion that
the spec does not name, and limits that conflict.

To approve a ticket, a person types this hash when they start the delivery. If somebody
changes one character of the ticket or the spec, the hash changes, and the old approval
stops working.

## Check line

The checks run in this order and stop at the first failure:

1. `scope`: only plain files that the ticket allows changed. For Request Inbox this is `product/src/`.
2. `types`: the type check.
3. `public-tests`: the tests in `product/test/`, which the builder can read.
4. `hidden-tests`: cases that the builder never sees. The result is only a count.
5. `uat`: a short user story from `factory/uat.json`, with real HTTP requests.
6. `ai-review`: only in a delivery, see below.

| Verdict | Meaning | Exit code |
| --- | --- | --- |
| `ACCEPTED` | Every check ran and passed | 0 |
| `REJECTED` | A check ran and found a defect, for example the product stopped during a test | 1 |
| `NOT_PROVEN` | A check could not run or finish | 2 |

Real hidden cases come from the variable `HOLDOUT_CASES`. Without them the verdict is
`NOT_PROVEN`. The cases in `control/holdout.json` are only for the drill.

The product runs in its own process. It gets only `PORT`, it can read only its own source
folder, and it cannot start other processes. This stops mistakes and simple tricks. It is
not a full sandbox for hostile code, because the process can still use the network.

## Delivery

The workflow `deliver` runs on GitHub Actions. To start it, open Actions, choose `deliver`,
and enter the ticket ID and the approved hash. Each job runs on its own machine:

1. `approve` checks the hash. It also refuses a ticket when `product/` changed after its
   base commit. It prepares a folder with only the product and the spec.
2. `build` gives this folder to Claude. The agent can read, search and edit files. It has no
   shell, web access or Git login, and the ticket, factory and planted defects are not on
   its machine.
3. `check` makes one commit from the result and runs the check line.
4. `review` gives the spec, the change and the check results to a second agent, with another
   model and without the builder's messages. Each high finding must give HTTP requests that show
   the defect. The factory sends them to a new service. When the finding is real, the verdict
   is `REJECTED`. A bad or missing review is `NOT_PROVEN`.
   Other findings go into the evidence for the person who merges.
5. After `REJECTED`, there is one more attempt. The agent gets the exact public failure. For
   hidden tests it gets only the count.

6. `finish` writes the final evidence. After `ACCEPTED`, it pushes the exact accepted commit
   and opens a draft pull request. It also moves the Linear issue and leaves a receipt.

After the second attempt, or after `NOT_PROVEN`, the factory stops and a person takes over.
The ticket sets the time and money for each attempt. The factory maximum is 2 attempts, 15
minutes and US$2 for each. Each review adds at most 10 minutes and US$1. Claude can go a little over its money limit, and the cost that it
reports is an estimate.

Set the repository variable `FACTORY_STOP` to `1` to stop the factory. Each job looks at it
before it starts. To stop a job that already runs, cancel the run.

To test the factory without AI, choose a planted defect as the builder and `fixture` as the
reviewer. The first attempt then delivers this defect, and the second attempt delivers the
good fixture. To test the real reviewer, choose the builder `other-case-is-repeat` and the
reviewer `claude`. The checks without AI miss this defect, so the review must find it.

| Secret | Used by |
| --- | --- |
| `CLAUDE_CODE_OAUTH_TOKEN` | The agent steps |
| `HOLDOUT_CASES` | The check step |
| `LINEAR_API_KEY` | The Linear steps. Without it, the run only prints the receipt |
| `HOLDOUT_CASES_DASHBOARD` | The check step of a dashboard ticket |
| `DASHBOARD_TOKEN` | `approve` and `finish` of a dashboard ticket. Fine-grained: only that repository, contents and pull requests |

GitHub lets a workflow open pull requests only when this setting is on: Settings, Actions,
General, "Allow GitHub Actions to create and approve pull requests". When it is off, the
factory pushes the branch and shows a link to open the pull request by hand.

## Release and rollback

The factory never merges. Before a person merges, they compare the pull request with the
evidence:

```sh
gh run download <run number> --name delivery-evidence --dir .local/release
npm run release-check -- --evidence .local/release/evidence.json \
  --head "$(gh pr view <pull request number> --json headRefOid --jq .headRefOid)"
```

The check refuses a commit that is not the accepted one, a verdict other than `ACCEPTED`, a
test run without AI, and a run that was not started by hand. The evidence names the GitHub
account and the event that started the run. This does not prove which person or program used
the account. GitHub Free has no branch protection for private repositories, so this
check is a step that people follow, not a lock.

After the merge, the person moves the Linear issue to `Agent Done`. To roll back, use the
button "Revert" on the merged pull request and start the service again. The data is only in
memory, so there is nothing else to restore.

## Targets

`factory/targets.ts` names each target with its repository, Node.js version, files and
commands. A ticket can set `target` and, for another repository, must set `allowedFiles`.
A ticket never gives a command. A ticket without `target` means `product`.

For `dashboard`:

- `approve` gets the source at the `baseCommit` of the ticket. The build job gets only
  `app/`, `lib/`, `test/`, two configuration files and the spec.
- The checks are `scope`, `types`, `format`, `lint`, `public-tests`, `build`,
  `hidden-tests`, `uat` and `ai-review`. The packages come from the base commit.
- A case can hold `files`, which are invented data. The factory writes them to a new folder
  and starts the built page with this data and `TOKEN_BURN_DEMO=synthetic`.
- The hidden cases come from `HOLDOUT_CASES_DASHBOARD`. The control cases are in
  `control/holdout-dashboard.json`.
- `finish` pushes the accepted commit to a `factory/` branch in the dashboard and opens a
  draft pull request there. A person merges it.

The dashboard code runs without the permission mode of Node.js and can use the network, and
GitHub runners let a process become root. So the hidden cases are not fully safe from
hostile code. The checked code is also not isolated from the checker: it runs in the job
that writes the evidence. So before a push, `finish` checks again, with Git only, that the
commit is one commit on the base and changes only the files that the ticket allows. The token for the dashboard is only in `approve` and `finish`, which do not run
dashboard code or an agent.

The planted defect for this target is the builder `dashboard-only-first-border`. No good
version of the fix exists in this repository, so both attempts deliver the defect.

## Folders

| Path | Content |
| --- | --- |
| `product/` | Request Inbox: source and public tests |
| `tickets/` | One folder for each ticket |
| `factory/` | Scripts, prompts and their tests |
| `control/` | The good fixture and the planted defects |
