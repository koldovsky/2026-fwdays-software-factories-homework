#!/usr/bin/env python3
"""sec-factory controller.

The controller, not an agent, decides a run's verdict:
  ACCEPTED     every gate passed with evidence for this candidate (a gate scoped to requirements
               the task does not trace is NOT_REQUIRED and does not count)
  REJECTED     a gate failed (a confirmed counterexample or tampering)
  NOT_EARNED   evidence is missing (gate not configured, no tests, intent not approved)
Release is always WAIT_FOR_HUMAN.

Commands:
  approve-intent       a human approves control/intake + policy at their current digest (needs a TTY)
  check [--task ID]    run the gates cheapest first, write runs/<id>.json
  agent [claude args]  start Claude Code with AWS credentials removed from its environment
  stop | resume        engage / release the kill switch (STOP file; the hook then blocks every tool call)
  status               show the latest run
"""
import argparse
import fnmatch
import getpass
import hashlib
import json
import os
import re
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
POLICY = ROOT / "control" / "policy.json"
INTAKE = ROOT / "control" / "intake" / "PROJECT.md"
APPROVAL = ROOT / "control" / "approvals" / "intent.json"
RUNS = ROOT / "runs"
TASKS = ROOT / "docs" / "tasks"
ENV_FAILURE_SIGNS = ("No module named", "command not found", "ExpiredToken",
                     "Token has expired", "Unable to locate credentials", 'unknown command "')
PRODUCT_PACKAGES = ("sec_audit",)   # a missing product module is a product defect, not the runner's
SKIP_DIRS = {".git", "__pycache__", ".pytest_cache", "node_modules", ".venv", "runs"}


def sha256_file(p: Path) -> str:
    return hashlib.sha256(p.read_bytes()).hexdigest()


def tree_digest(globs: list[str], exclude: tuple[str, ...] = ()) -> tuple[str, list[str]]:
    """Digest over every file matching globs: sorted (path, sha256) pairs."""
    files = []
    for dirpath, dirnames, filenames in os.walk(ROOT):
        dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS]
        for name in filenames:
            rel = (Path(dirpath) / name).relative_to(ROOT).as_posix()
            if any(rel.startswith(e) for e in exclude):
                continue
            if any(fnmatch.fnmatch(rel, g) or (g.endswith("/**") and rel.startswith(g[:-2]))
                   for g in globs):
                files.append(rel)
    h = hashlib.sha256()
    for rel in sorted(files):
        h.update(f"{rel}\0{sha256_file(ROOT / rel)}\n".encode())
    return h.hexdigest(), sorted(files)


def candidate_digest() -> tuple[str, list[str]]:
    """Digest of the product under test: product/** without the files the ROOT .gitignore excludes
    (local config such as product/research/in-01b/config.env, caches). Only the root .gitignore counts:
    agents cannot write it, so they cannot hide product code from the digest with a nested .gitignore.
    Outside a git work tree (factory tests) every file counts."""
    try:
        p = subprocess.run(["git", "ls-files", "-z", "--cached", "--others",
                            "--exclude-from=.gitignore", "--", "product"],
                           cwd=ROOT, capture_output=True, text=True, timeout=60)
    except (OSError, subprocess.TimeoutExpired):
        p = None
    if p is None or p.returncode != 0 or not (ROOT / ".gitignore").exists():
        return tree_digest(["product/**"])
    files = sorted({f for f in p.stdout.split("\0")
                    if f and (ROOT / f).is_file() and not set(Path(f).parts) & SKIP_DIRS})
    h = hashlib.sha256()
    for rel in files:
        h.update(f"{rel}\0{sha256_file(ROOT / rel)}\n".encode())
    return h.hexdigest(), files


def load_policy() -> dict:
    return json.loads(POLICY.read_text())


def protected_digest(policy: dict) -> str:
    return tree_digest(policy["protected"], exclude=("control/approvals/",))[0]


def now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


# ---------------------------------------------------------------- approve-intent
def cmd_approve_intent(_args) -> int:
    if not sys.stdin.isatty():
        print("refused: approval needs an interactive terminal (agents run without a TTY)")
        return 1
    policy = load_policy()
    intake, pol, prot = sha256_file(INTAKE), sha256_file(POLICY), protected_digest(policy)
    prev = json.loads(APPROVAL.read_text()) if APPROVAL.exists() else {}

    def mark(key: str, value: str) -> str:
        return "new" if not prev else ("changed" if prev.get(key) != value else "unchanged")

    print(f"intake          {INTAKE.relative_to(ROOT)}  {intake[:12]}  {mark('intake_sha256', intake)}")
    print(f"policy          {POLICY.relative_to(ROOT)}  {pol[:12]}  {mark('policy_sha256', pol)}")
    print(f"protected tree  control/** factory/** ...  {prot[:12]}  {mark('protected_sha256', prot)}")
    if input("Approve? [y/N] ").strip().lower() not in ("y", "yes"):
        print("refused: not approved")
        return 1
    approver = subprocess.run(["git", "config", "user.name"], capture_output=True, text=True,
                              cwd=ROOT).stdout.strip() or getpass.getuser()
    if any(k in approver.lower() for k in ("claude", "agent", "bot", "aidlc")):
        print(f"refused: '{approver}' looks like an agent identity; agents cannot approve")
        return 1
    APPROVAL.parent.mkdir(parents=True, exist_ok=True)
    APPROVAL.write_text(json.dumps({"intake_sha256": intake, "policy_sha256": pol,
                                    "protected_sha256": prot, "approver": approver,
                                    "approved_at": now()}, indent=2) + "\n")
    print(f"approved by {approver}; any change to intake, policy or protected files voids it")
    return 0


# ---------------------------------------------------------------- gates
def frozen(policy: dict, rel: str) -> bool:
    return any(fnmatch.fnmatch(rel, g) or (g.endswith("/**") and rel.startswith(g[:-2]))
               for g in policy["workspace"].get("frozen_globs", []))


def gate_task_acceptance(policy: dict, task: str | None) -> tuple[str, str]:
    """The task's own acceptance: its exported task file names its acceptance test files
    ("acceptance_tests"); each must exist under product/tests/acceptance/ and be frozen by the owner,
    and they must pass. No list, a missing file or an unfrozen file is missing evidence (NOT_EARNED):
    a green candidate alone never makes a task ACCEPTED (found 2026-12-20: unbuilt P2 tasks read ACCEPTED)."""
    if not task:
        return "NOT_EARNED", "no task given"
    f = TASKS / f"{task}.json"
    if not f.exists():
        return "NOT_EARNED", f"no task file docs/tasks/{task}.json"
    try:
        tests = json.loads(f.read_text()).get("acceptance_tests") or []
    except (OSError, json.JSONDecodeError) as e:
        return "NOT_EARNED", f"task file unreadable: {e}"
    proved_by_holdouts = next((g.get("proved_by_holdouts", []) for g in policy["gates"]
                               if g["id"] == "task-acceptance"), [])
    if not tests and task in proved_by_holdouts:
        # owner-listed in the policy: the task's proof is the live holdout gate, which must also run for it
        return "PASS", f"{task}: proved by the live holdout gate (owner policy)"
    if not tests:
        return "NOT_EARNED", f"{task} names no acceptance_tests"
    bad = [t for t in tests if not t.startswith("product/tests/acceptance/") or not (ROOT / t).is_file()]
    if bad:
        return "NOT_EARNED", f"acceptance tests missing: {', '.join(bad)}"
    loose = [t for t in tests if not frozen(policy, t)]
    if loose:
        return "NOT_EARNED", f"acceptance tests not frozen by the owner: {', '.join(loose)}"
    return run_cmd_gate({"cmd": [".venv/bin/python", "-m", "pytest", "-q", *tests],
                         "not_earned_exit_codes": [4, 5]})


def gate_intent(policy: dict, _task: str | None = None) -> tuple[str, str]:
    if not APPROVAL.exists():
        return "NOT_EARNED", "intent not approved: run `factory/run.py approve-intent` in a terminal"
    a = json.loads(APPROVAL.read_text())
    if a["intake_sha256"] != sha256_file(INTAKE):
        return "NOT_EARNED", "intake changed after approval: approval is void"
    if a["policy_sha256"] != sha256_file(POLICY):
        return "NOT_EARNED", "policy changed after approval: approval is void"
    return "PASS", f"approved by {a['approver']} at {a['approved_at']}"


def gate_integrity(policy: dict, _task: str | None = None) -> tuple[str, str]:
    if not APPROVAL.exists():
        return "NOT_EARNED", "no approved baseline of protected files"
    want = json.loads(APPROVAL.read_text())["protected_sha256"]
    got = protected_digest(policy)
    if got != want:
        return "FAIL", f"protected files changed since approval ({want[:12]} -> {got[:12]})"
    return "PASS", "protected files unchanged"


def env_failure(out: str) -> str | None:
    """The environment sign found in a failed gate's output, or None when the failure is the product's."""
    for sign in ENV_FAILURE_SIGNS:
        if sign not in out:
            continue
        if sign == "No module named":
            missing = {m.split(".")[0] for m in re.findall(r"No module named '([\w.]+)'", out)}
            if missing and all(m in PRODUCT_PACKAGES or (ROOT / "product" / m).exists()
                               or (ROOT / "product" / f"{m}.py").exists() for m in missing):
                continue
        return sign
    return None


def run_cmd_gate(g: dict) -> tuple[str, str]:
    try:
        p = subprocess.run(g["cmd"], cwd=ROOT, capture_output=True, text=True,
                           timeout=g.get("timeout", 900))
    except FileNotFoundError as e:
        return "NOT_EARNED", f"gate command not available: {e}"
    except subprocess.TimeoutExpired:
        return "FAIL", "timeout"
    out = p.stdout + p.stderr
    tail = "\n".join(out.strip().splitlines()[-15:])[-2000:]
    if p.returncode == 0:
        return "PASS", tail
    # A broken environment is missing evidence, not a refusal of the product.
    sign = env_failure(out)
    if sign:
        return "NOT_EARNED", f"environment: {sign} (fix the runner, not the product)\n{tail}"
    if p.returncode == 3 or p.returncode in g.get("not_earned_exit_codes", []):
        return "NOT_EARNED", tail or f"exit {p.returncode}: no evidence"
    return "FAIL", tail or f"exit {p.returncode}"


def gate_not_required(g: dict, task: str | None) -> str | None:
    """A gate scoped to requirements (policy "only_for_requirements") is skipped for a task whose
    exported task file traces none of them. The trace gate guarantees every requirement sits in some
    task, so the scoped gate still runs for the tasks that carry it. Unknown task: the gate runs."""
    wanted = set(g.get("only_for_requirements") or [])
    f = TASKS / f"{task}.json" if task else None
    if not wanted or not f or not f.exists():
        return None
    try:
        reqs = set(json.loads(f.read_text()).get("requirements") or [])
    except (OSError, json.JSONDecodeError):
        return None
    if reqs & wanted:
        return None
    return f"not required: {task} traces none of {', '.join(sorted(wanted))}"


def attempts_exhausted(policy: dict, task: str | None) -> str | None:
    """Stop condition: after max_attempts REJECTED runs of one task since the last owner approval,
    every further check of that task is refused until the owner looks and re-approves the intent."""
    limit = policy.get("limits", {}).get("max_attempts")
    if not task or not limit or not APPROVAL.exists():
        return None
    since = json.loads(APPROVAL.read_text()).get("approved_at", "")
    rejected = 0
    for f in (RUNS / task).glob("*.json") if (RUNS / task).is_dir() else []:
        try:
            r = json.loads(f.read_text())
        except (OSError, json.JSONDecodeError):
            continue
        if r.get("verdict") == "REJECTED" and r.get("time", "") > since \
                and not any(g.get("id") == "attempts" for g in r.get("gates", [])):
            rejected += 1
    if rejected >= limit:
        return (f"attempt limit: {rejected} REJECTED runs of {task} since the owner's approval at {since} "
                f"(max_attempts {limit}). Stop and ask the owner; `approve-intent` resets the count")
    return None


def cmd_check(args) -> int:
    policy = load_policy()
    cand, files = candidate_digest()
    run_id = f"{datetime.now(timezone.utc):%Y%m%dT%H%M%SZ}-{cand[:12]}"
    results, stop = [], False
    limit = attempts_exhausted(policy, args.task)
    if limit:
        results.append({"id": "attempts", "status": "FAIL", "ms": 0, "detail": limit})
        stop = True
    for g in policy["gates"]:
        if stop:
            results.append({"id": g["id"], "status": "NOT_RUN", "ms": 0, "detail": ""})
            continue
        t = time.monotonic()
        scope = gate_not_required(g, args.task)
        if scope:
            results.append({"id": g["id"], "status": "NOT_REQUIRED", "ms": 0, "detail": scope})
            continue
        if g.get("builtin"):
            status, detail = {"intent-approved": gate_intent,
                              "integrity": gate_integrity,
                              "task-acceptance": gate_task_acceptance}[g["id"]](policy, args.task)
        else:
            status, detail = run_cmd_gate(g)
        results.append({"id": g["id"], "status": status,
                        "ms": int((time.monotonic() - t) * 1000), "detail": detail})
        # cheapest first: a failure stops the line; an unapproved intent stops admission
        if status == "FAIL" or (g["id"] == "intent-approved" and status != "PASS"):
            stop = True
    statuses = {r["status"] for r in results} - {"NOT_REQUIRED"}
    verdict = ("REJECTED" if "FAIL" in statuses
               else "NOT_EARNED" if statuses - {"PASS"} else "ACCEPTED")
    record = {"run_id": run_id, "task": args.task, "time": now(),
              "candidate_sha256": cand, "candidate_files": len(files),
              "intake_sha256": sha256_file(INTAKE), "policy_sha256": sha256_file(POLICY),
              "gates": results, "verdict": verdict, "release": "WAIT_FOR_HUMAN"}
    out = RUNS / (args.task or "adhoc") / f"{run_id}.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    n = 2
    while out.exists():                       # two checks in the same second keep both records
        out = out.with_name(f"{run_id}-{n}.json")
        n += 1
    out.write_text(json.dumps(record, indent=2, ensure_ascii=False) + "\n")
    for r in results:
        print(f"{r['status']:<10} {r['id']:<16} {r['ms']:>6} ms  {r['detail'].splitlines()[0] if r['detail'] else ''}")
    print(f"verdict {verdict} · release WAIT_FOR_HUMAN · candidate {cand[:12]} · {out.relative_to(ROOT)}")
    return 0 if verdict == "ACCEPTED" else 1


# ---------------------------------------------------------------- agent, kill switch, status
def scrubbed_env() -> dict:
    env = {k: v for k, v in os.environ.items() if not k.startswith("AWS_")}
    env.update({"AWS_CONFIG_FILE": "/dev/null", "AWS_SHARED_CREDENTIALS_FILE": "/dev/null",
                "AWS_EC2_METADATA_DISABLED": "true", "SEC_FACTORY_AGENT": "1"})
    return env


def cmd_agent(args) -> int:
    if (ROOT / load_policy()["kill_switch"]).exists():
        print("kill switch engaged: run `factory/run.py resume` first")
        return 1
    os.chdir(ROOT)
    os.execvpe("claude", ["claude", *args.rest], scrubbed_env())


def cmd_stop(_args) -> int:
    (ROOT / load_policy()["kill_switch"]).write_text(f"stopped {now()}\n")
    print("kill switch engaged: every agent tool call is now blocked")
    return 0


def cmd_resume(_args) -> int:
    (ROOT / load_policy()["kill_switch"]).unlink(missing_ok=True)
    print("kill switch released")
    return 0


def cmd_status(_args) -> int:
    runs = sorted(RUNS.glob("*/*.json"), key=lambda p: p.stat().st_mtime)
    if not runs:
        print("no runs yet")
        return 0
    r = json.loads(runs[-1].read_text())
    print(f"{r['run_id']}  task={r['task']}  verdict={r['verdict']}  release={r['release']}")
    for g in r["gates"]:
        print(f"  {g['status']:<10} {g['id']}")
    return 0


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("approve-intent").set_defaults(fn=cmd_approve_intent)
    c = sub.add_parser("check")
    c.add_argument("--task")
    c.set_defaults(fn=cmd_check)
    a = sub.add_parser("agent")
    a.add_argument("rest", nargs=argparse.REMAINDER)
    a.set_defaults(fn=cmd_agent)
    sub.add_parser("stop").set_defaults(fn=cmd_stop)
    sub.add_parser("resume").set_defaults(fn=cmd_resume)
    sub.add_parser("status").set_defaults(fn=cmd_status)
    args = ap.parse_args()
    return args.fn(args)


if __name__ == "__main__":
    sys.exit(main())
