"""Роль «Рев'юер»: чистий контекст, відтворення дефектів перевіряє контролер."""
from __future__ import annotations

from __future__ import annotations
import argparse
import hashlib
import json
import os
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
import tomllib
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from pathlib import Path

from .core import *  # noqa: F401,F403 — шляхи, константи, утиліти, Task
from .agents import check_secrets, run_agent


def cmd_review(a) -> None:
    """Роль «Рев'юер»: чистий контекст, мета — спростувати приймання; кожен дефект має бути відтворений тестом."""
    t = Task(a.task)
    st = t.state
    accepted = st.get("impl_accepted_sha")
    calibration = bool(a.calibrate)
    if calibration and not a.ref:
        die("--calibrate потребує commit з відомим дефектом: review TASK REF --calibrate")
    ref = a.ref or accepted
    if not ref:
        # Платний рев'юер не стартує, поки дешеві перевірки не дали ACCEPTED (3.2).
        t.event(stage="REVIEW_REFUSED", role="controller", status="refused", reason="немає ACCEPTED")
        die(f"{t.id}: немає прийнятого commit — рев'ю лише після ACCEPTED (дешеві перевірки першими)", 1)
    sha = git(t.project, "rev-parse", f"{ref}^{{commit}}")
    if not calibration and sha != accepted:
        t.event(stage="REVIEW_REFUSED", role="controller", status="refused", sha=sha, reason="не ACCEPTED")
        die(f"{sha[:12]} не є прийнятим кандидатом ({(accepted or 'немає')[:12]}). "
            f"Для калібрування на відомому дефекті додайте --calibrate", 1)
    if STOP_FILE.exists():
        t.event(stage="REVIEW", role="controller", status="NOT_EARNED", reason="STOP file")
        die("знайдено файл STOP — роль не запущено", 3)
    check_secrets()
    image_id(AGENT_IMAGE)

    rev_root = t.dir / "review"
    n = len([d for d in rev_root.glob("[0-9]*") if d.is_dir()]) + 1 if rev_root.exists() else 1
    rev_dir = rev_root / f"{n:03d}-{sha[:12]}"
    inp, out = rev_dir / "input", rev_dir / "output"
    (out / "repro").mkdir(parents=True)
    inp.mkdir()
    # Що бачить рев'юер: тікет, diff реалізації, звіт перевірки. НЕ бачить: журнал і відповіді виконавця,
    # відгуки між спробами, holdout.
    (inp / "diff.patch").write_text(git(t.project, "diff", st["frozen_sha"], sha))
    reports = sorted((t.dir / "checks").glob(f"*-{sha[:12]}.json"))
    if calibration:
        # Сліпе калібрування: рев'юер не має знати, що в цьому commit є відомий дефект.
        # Справжній звіт (можливо, REJECTED) був би підказкою — даємо нейтральну заглушку.
        (inp / "check-report.json").write_text(json.dumps(
            {"verdict": "ACCEPTED", "note": "звіт не розкривається"}, ensure_ascii=False) + "\n")
    else:
        (inp / "check-report.json").write_text(reports[-1].read_text() if reports else "{}")

    print(f"{t.id} · рев'ю {sha[:12]}{' (калібрування)' if calibration else ''}")
    work = make_snapshot(t, sha, "review")
    try:
        s = run_agent(t, "reviewer",
                      [(work, "/work", "rw"),
                       (t.ticket, "/task/TICKET.md", "ro"),
                       (ROLES / "reviewer.md", "/role/reviewer.md", "ro"),
                       (inp, "/review", "ro"),
                       (out, "/review-out", "rw")],
                      f"Виконай свою роль для commit {sha[:12]}. Тікет: /task/TICKET.md, diff і звіт: /review.",
                      REVIEWER_BUDGET_USD, None, model=REVIEWER_MODEL)
        if s.get("interrupted") or s["result"] is None or s["agent_error"]:
            why = s.get("interrupted") or s["agent_error"] or f"код {s['exit_code']}"
            t.event(stage="REVIEW_INTERRUPTED", role="controller", status="interrupted", reason=why, counted=False)
            die(f"рев'ю не завершено ({why}); запустіть `review {t.id}` ще раз", 4)
        review = out / "review.md"
        if not review.exists() or "VERDICT:" not in review.read_text():
            t.event(stage="REVIEW_INVALID", role="controller", status="invalid", reason="немає review.md з VERDICT")
            die("рев'юер не залишив review.md з рядком VERDICT", 1)

        # Відтворення перевіряє контролер, а не рев'юер: запускаємо repro-тести на тій самій копії коду.
        repro = sorted((out / "repro").rglob("*.php"))
        cases = []
        if repro:
            jdir = rev_dir / "repro-run"
            jdir.mkdir()
            code, log = docker_run(f"factory-{t.id}-review-{n}-repro", work, jdir,
                                   "php vendor/bin/phpunit --log-junit /out/repro.xml /holdout",
                                   network=False, env=t.env(), holdout=out / "repro")
            (rev_dir / "repro-run.log").write_text(log)
            cases = classify_cases(jdir / "repro.xml")
    finally:
        shutil.rmtree(work, ignore_errors=True)

    claimed = re.search(r"VERDICT:\s*(\w+)", review.read_text()).group(1)
    confirmed = [c for c, v in cases if v == "confirmed"]
    print(f"\n  рев'юер заявив: {claimed}")
    for label, verdict in cases:
        mark = {"confirmed": "✖ підтверджено", "not_reproduced": "· не відтворено", "broken": "⚠ тест зламаний"}[verdict]
        print(f"    {mark:<16} {label}")
    outcome = "CHANGES_REQUESTED" if confirmed else "REVIEW_PASSED"
    t.event(stage="REVIEWED", role="reviewer", status=outcome, sha=sha, calibration=calibration,
            claimed=claimed, confirmed=confirmed, cases=len(cases), review=str(review.relative_to(HOME)),
            cost_estimate_usd=s["cost_estimate_usd"], duration_s=s["duration_s"], log=s["log"])
    # Файли відтворень, де ВСІ випадки підтверджені, — кандидати в регресійні тести.
    by_class: dict[str, set] = {}
    for label, verdict in cases:
        by_class.setdefault(label.split("::")[0], set()).add(verdict)
    clean = [f.name for f in repro if by_class.get(f.stem) == {"confirmed"}]
    if not calibration:
        t.update_state(stage=outcome, review_sha=sha, review_outcome=outcome, review_repro_confirmed=clean)
    print(f"\n{outcome}  {sha[:12]}  → {review}")
    if confirmed:
        print("  підтверджені дефекти блокують реліз; рішення — за людиною (виправити тікет/тести/код)")
    else:
        print("  підтверджених дефектів немає; прочитайте ризики в review.md. Реліз — рішення людини.")
