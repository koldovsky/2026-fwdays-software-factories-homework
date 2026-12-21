#!/usr/bin/env python3
"""Holdout gate (evaluator side). Owned by the owner; agents cannot edit or read the cases.

Two commands:

  holdouts.py            the gate. Evaluates the live evidence recorded for the CURRENT candidate
                         (run.py candidate_digest: product/** minus root-.gitignored files) against the hidden
                         cases. Prints counts only, so expected values never reach the builder
                         (runs/*.json keeps the same counts). Details go to the private folder.
  holdouts.py scan       owner or operator, under the read-only role: runs the candidate's product
                         from the working tree against the test account and stores the report as
                         evidence for this candidate. The builder has no AWS credentials and cannot.

Cases:     ~/.sec-factory-private/holdouts/*.json   {"positive": [...], "negative": [...]}
Canaries:  ~/.sec-factory-private/testenv-canaries.json   (values that must never appear in output)
Evidence:  ~/.sec-factory-private/holdout-evidence/<candidate[:16]>/

Exit codes: 0 all passed, 1 some failed, 3 no evidence for this candidate / not configured (NOT_EARNED).
"""
import argparse
import json
import os
import shutil
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "factory"))
from run import candidate_digest  # noqa: E402  (same candidate digest as the controller)

PRIVATE = Path(os.path.expanduser(os.environ.get("SEC_FACTORY_PRIVATE", "~/.sec-factory-private")))
CASES = PRIVATE / "holdouts"
CANARIES = PRIVATE / "testenv-canaries.json"
EVIDENCE = PRIVATE / "holdout-evidence"
FOUND = {"confirmed", "needs-human"}          # owner rule (Requirements Analysis): needs-human counts as found
READ_ONLY_ROLE = "assumed-role/sec-audit-readonly/"


def candidate() -> str:
    return candidate_digest()[0]


# ---------------------------------------------------------------- matching
def _node_matches(node: dict, value: str) -> bool:
    """A case resource is a name or an ARN (C13 matching rule)."""
    arn, name = node.get("arn") or "", node.get("name") or ""
    if value.startswith("arn:"):
        return arn == value
    return name == value or arn.endswith("/" + value) or arn.endswith(":" + value)


def _finding_nodes(f: dict, nodes: dict) -> list[dict]:
    ids = [f.get("primary_node"), *f.get("related_nodes", [])]
    return [nodes[i] for i in ids if i in nodes]


def _catalogue_map(product: Path) -> dict[str, set[str]]:
    """catalogue check_id -> Prowler check ids (C8 equivalent_checks.prowler). Needs PyYAML."""
    out: dict[str, set[str]] = {}
    checks = product / "sec_audit" / "catalogue" / "checks"
    if not checks.is_dir():
        return out
    import yaml  # missing module -> "No module named" -> controller treats it as an environment gap
    for p in sorted(checks.glob("*.y*ml")):
        e = yaml.safe_load(p.read_text()) or {}
        out[e.get("check_id", "")] = set((e.get("equivalent_checks") or {}).get("prowler") or [])
    return out


def _scanner_checks(f: dict, evidence: dict) -> set[str]:
    return {evidence[e]["scanner_check"] for e in f.get("evidence_ids", [])
            if e in evidence and evidence[e].get("scanner_check")}


def evaluate(report: dict, cases: dict, canaries: list[str], texts: list[str],
             catalogue: dict[str, set[str]]) -> dict:
    nodes = {n["node_id"]: n for n in report.get("nodes", [])}
    evidence = {e["evidence_id"]: e for e in report.get("evidence", [])}
    open_findings = [f for f in report.get("findings", []) if f.get("status") in FOUND]

    def ids_of(f):
        return catalogue.get(f.get("check_id"), set()) | _scanner_checks(f, evidence) | {f.get("check_id")}

    detail = {"positive": [], "negative": [], "canaries_leaked": 0}
    for c in cases.get("positive", []):
        hits = [f["id"] for f in open_findings
                if ids_of(f) & set(c["check_ids"])
                and any(_node_matches(n, c["resource"]) for n in _finding_nodes(f, nodes))]
        detail["positive"].append({"id": c["id"], "found": bool(hits), "finding_ids": hits})
    for c in cases.get("negative", []):
        word = c["must_not_match"].lower()
        hits = [f["id"] for f in open_findings
                if any(_node_matches(n, c["resource"]) for n in _finding_nodes(f, nodes))
                and (word in f.get("check_id", "").lower() or word in f.get("title", "").lower())]
        detail["negative"].append({"id": c["id"], "clean": not hits, "finding_ids": hits})
    detail["canaries_leaked"] = sum(1 for v in canaries if v and any(v in t for t in texts))
    return detail


def summary(detail: dict) -> dict:
    pos, neg = detail["positive"], detail["negative"]
    return {"positive": {"found": sum(p["found"] for p in pos), "total": len(pos)},
            "negative": {"clean": sum(n["clean"] for n in neg), "total": len(neg)},
            "canaries_leaked": detail["canaries_leaked"]}


def passed(s: dict) -> bool:
    return (s["positive"]["found"] == s["positive"]["total"] and s["negative"]["clean"] == s["negative"]["total"]
            and s["canaries_leaked"] == 0)


# ---------------------------------------------------------------- gate
def load_cases() -> dict:
    merged = {"positive": [], "negative": []}
    for p in sorted(CASES.glob("*.json")) if CASES.is_dir() else []:
        c = json.loads(p.read_text())
        merged["positive"] += c.get("positive", [])
        merged["negative"] += c.get("negative", [])
    return merged


def load_canaries() -> list[str]:
    return list(json.loads(CANARIES.read_text()).values()) if CANARIES.exists() else []


def output_texts(folder: Path) -> list[str]:
    return [p.read_text(errors="replace") for p in sorted(folder.rglob("*"))
            if p.is_file() and p.name != "scan.json" and p.name != "result.json"]


def cmd_gate(_args) -> int:
    cases = load_cases()
    if not cases["positive"] and not cases["negative"]:
        print(json.dumps({"set": "holdouts", "configured": False}))
        return 3
    cand = candidate()
    folder = EVIDENCE / cand[:16]
    scan = folder / "scan.json"
    if not scan.exists():
        print(json.dumps({"set": "holdouts", "configured": True, "evidence": False,
                          "candidate": cand[:12],
                          "reason": "no live run for this candidate: the owner or operator runs "
                                    "`python3 factory/gates/holdouts.py scan --profile <read-only>`"}))
        return 3
    meta = json.loads(scan.read_text())
    if meta.get("candidate_sha256") != cand:
        print(json.dumps({"set": "holdouts", "evidence": False, "reason": "evidence belongs to another candidate"}))
        return 3
    if not meta.get("data_file"):
        print(json.dumps({"set": "holdouts", "evidence": True, "product_exit": meta.get("exit_code"),
                          "reason": "the product wrote no report data file"}))
        return 1
    report = json.loads((folder / meta["data_file"]).read_text())
    detail = evaluate(report, cases, load_canaries(), output_texts(folder), _catalogue_map(ROOT / "product"))
    s = summary(detail)
    ok = passed(s)
    (folder / "result.json").write_text(json.dumps(
        {"time": datetime.now(timezone.utc).isoformat(), "passed": ok, **detail}, indent=2) + "\n")
    os.chmod(folder / "result.json", 0o600)
    print(json.dumps({"set": "holdouts", "candidate": cand[:12], **s}))
    return 0 if ok else 1


# ---------------------------------------------------------------- scan (owner / operator only)
def caller_arn(profile: str) -> str:
    p = subprocess.run(["aws", "sts", "get-caller-identity", "--profile", profile, "--output", "json"],
                       capture_output=True, text=True, timeout=60)
    if p.returncode != 0:
        sys.exit(f"cannot read the caller identity for profile {profile}: {p.stderr.strip()[-300:]}")
    return json.loads(p.stdout)["Arn"]


def cmd_scan(args) -> int:
    if os.environ.get("SEC_FACTORY_AGENT"):
        sys.exit("refused: the builder session does not run live scans")
    arn = caller_arn(args.profile)
    if READ_ONLY_ROLE not in arn:
        sys.exit(f"refused: profile {args.profile} is not the read-only role sec-audit-readonly")
    main_py = ROOT / "product" / "sec_audit" / "__main__.py"
    venv = ROOT / ".venv" / "bin" / "python"
    cmd = args.cmd.split() if args.cmd else [str(venv) if venv.exists() else sys.executable, "-m", "sec_audit"]
    if not args.cmd and not main_py.exists():
        sys.exit("product/sec_audit/__main__.py is missing: pass --cmd with a command that runs the working tree")
    before = candidate()
    folder = EVIDENCE / before[:16]
    if folder.exists():
        shutil.rmtree(folder)
    folder.mkdir(parents=True, mode=0o700)
    env = {**os.environ, "PYTHONPATH": str(ROOT / "product"), "PYTHONDONTWRITEBYTECODE": "1"}
    started = datetime.now(timezone.utc).isoformat()
    print(f"candidate {before[:12]} · role ok · running the product, up to 30 minutes", flush=True)
    p = subprocess.run([*cmd, "--profile", args.profile, "--output", str(folder), "--debug"],
                       cwd=ROOT, env=env)
    after = candidate()
    data = sorted(x.name for x in folder.glob("sec-audit-*.json"))
    meta = {"candidate_sha256": before, "started_at": started,
            "finished_at": datetime.now(timezone.utc).isoformat(), "caller_role": "sec-audit-readonly",
            "command": [Path(cmd[0]).name, *cmd[1:]], "exit_code": p.returncode,
            "data_file": data[-1] if data else None}
    if after != before:
        shutil.rmtree(folder)
        sys.exit("product/ changed during the scan: evidence discarded, run it again")
    (folder / "scan.json").write_text(json.dumps(meta, indent=2) + "\n")
    for x in folder.rglob("*"):
        os.chmod(x, 0o700 if x.is_dir() else 0o600)
    print(f"evidence stored for candidate {before[:12]} (product exit {p.returncode}); "
          f"now run: python3 factory/run.py check --task <id>")
    return 0


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd_name")
    s = sub.add_parser("scan")
    s.add_argument("--profile", required=True, help="AWS profile of the read-only role")
    s.add_argument("--cmd", help="product command (default: .venv/bin/python -m sec_audit from product/)")
    s.set_defaults(fn=cmd_scan)
    args = ap.parse_args()
    return args.fn(args) if getattr(args, "fn", None) else cmd_gate(args)


if __name__ == "__main__":
    sys.exit(main())
