# Agent and checker containers

Two containers and a launcher. The **agent** writes code with Claude Code. The **checker** runs hidden checks on that code. The launcher (`factory.mjs`) runs on your machine, outside both, and alone decides the verdict.

The task is [AI Bullsh*t Bingo](task/task.md): requirements, word list and contract.

## Start

You need Docker or OrbStack running, and Node 22 or newer. Run everything in this folder.

```sh
node factory.mjs build       # build the images
node factory.mjs selftest    # test isolation, STOP and defect rejection; no model, no token
node factory.mjs check ../bingo-app      # run the hidden checks on the accepted game
sh evidence/scripted-agent/run.sh        # test the attempt limit, STOP and approval; no model, no token
```

Recorded results are in [evidence/](evidence/README.md). The accepted game is in [bingo-app/](../bingo-app), copied from run `a1-28d0a583` without changes. To play it, run `node factory.mjs preview ../bingo-app` and open http://localhost:4180.

## Subscription token

1. Run `claude setup-token` and sign in. It prints a long-lived token. Do not paste it into a chat or commit it.
2. Save it outside the repository. This asks for the token without showing it:

```sh
mkdir -p ~/.config/factory
(umask 077; read -rs T; printf 'CLAUDE_CODE_OAUTH_TOKEN=%s\n' "$T" > ~/.config/factory/agent.env)
```

## Run the agent

```sh
node factory.mjs approve --by="Your Name"   # approves the task and the hidden checks
node factory.mjs run                        # agent, then checker, at most 2 attempts
touch STOP                                  # from another terminal: kills the running container
```

Results are in `runs/<attempt>/`: the code, the agent's log and `report.json`. `ACCEPTED` means only that the checks passed. Nothing is released automatically.

See a version in your browser with `node factory.mjs preview runs/<attempt>/src`.

## Hidden checks

`checks/cases.json` lists 22 checks. Each name starts with the requirement it covers.

1. **Rules gate:** 1,000 repeatable shuffles and every combination of up to three rows, columns or diagonals.
2. **Browser gate:** the real page in Chromium. It starts only when the rules gate passes.

`fixtures/` holds a correct version and known defects. `fixtures/expected.json` lists the exact checks each defect must fail, and `selftest` proves it.

| Known defect | Caught by |
| --- | --- |
| Words repeat on a board | rules |
| A diagonal counts as a BINGO | rules |
| Five marks across two rows count | rules |
| Splash missing for columns, rules correct | browser only |

## What each container gets

| | Agent | Checker |
| --- | --- | --- |
| `src/` copy | read and write | read only |
| `task/` | read only | not mounted |
| `checks/` | not mounted | read only |
| Token | yes | no |
| Network | only `api.anthropic.com`, through a proxy | none |

Limits are in `config.json`: attempts, minutes, estimated dollars, allowed hosts, allowed files and the one allowed command.

## Known limits

- The game: words are about 9.5 px high on a phone 390 px wide, and two tabs in one browser share one board.
- The token is inside the agent container. The proxy stops it being sent anywhere except the model's address.
- The dollar limit is Claude Code's estimate, also on a subscription. Agent runs use your subscription limits.
- Deleting `runs/` resets the attempt count.
- The approval records a name. It does not prove identity.
- Containers are not virtual machines. Do not use this for code you believe is malicious.

## After any change to the task or checks

The old approval stops working. Run `selftest`, then `approve` again.
