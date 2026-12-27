"""Незалежна перевірка кандидата (checker): цілісність → залежності → ворота → holdout. Без LLM."""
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
from .policy import effective_risk


class CheckDone(Exception):
    """Перевірка завершилась вердиктом (не помилка — спосіб вийти з будь-якого місця воріт)."""
    def __init__(self, verdict: str, code: int, report: dict):
        super().__init__(verdict)
        self.verdict, self.code, self.report = verdict, code, report


def run_check(t: Task, ref: str, cost: float | None, cost_source: str) -> tuple[str, int, dict]:
    """Незалежна перевірка commit. Повертає (вердикт, код завершення, звіт)."""
    try:
        _check(t, ref, cost, cost_source)
    except CheckDone as d:
        return d.verdict, d.code, d.report
    raise AssertionError("перевірка завершилась без вердикту")


def cmd_check(a) -> None:
    source = "manual" if a.cost is not None else "unknown"
    _, code, _ = run_check(Task(a.task), a.ref, a.cost, source)
    sys.exit(code)


def _check(t: Task, ref: str, cost: float | None, cost_source: str) -> None:
    st, info = t.state, t.info
    if not st.get("frozen_sha"):
        die(f"{t.id}: тести ще не заморожені (спершу `approve`, потім `freeze`)")

    # 0. Ручна зупинка перевіряється до будь-якої роботи.
    if STOP_FILE.exists():
        t.event(stage="CHECKING", role="controller", status="NOT_EARNED", reason="STOP file")
        die("знайдено файл STOP — перевірку не розпочато (NOT_EARNED)", 3)

    cand = git(t.project, "rev-parse", f"{ref}^{{commit}}")
    cfg = t.config
    attempt = st["attempts"] + 1
    report_dir = t.dir / "checks"
    # Номер звіту — порядковий номер УСІХ перевірок (і незарахованих), щоб жоден звіт не перезаписався.
    seq = len(list(report_dir.glob("*.json"))) + 1 if report_dir.exists() else 1
    tag = f"{seq:03d}-{cand[:12]}"
    logs_dir = report_dir / tag
    logs_dir.mkdir(parents=True, exist_ok=True)

    report = {
        "task": t.id, "check_no": seq, "attempt": attempt, "candidate_sha": cand,
        "base_sha": info["base_sha"], "frozen_sha": st["frozen_sha"],
        "ticket_sha": st["ticket_sha"], "adapter_sha": st["adapter_sha"],
        "holdout_sha": st["holdout_sha"], "evaluator_version": st.get("evaluator_version", 1),
        "revision": st.get("revision", 1),
        "risk": effective_risk(t, cand)[0],
        "checker_version": CHECKER_VERSION, "checker_image": image_id(CHECKER_IMAGE),
        "started": now(),
        # Невідома вартість — null, а не 0: нуль замість невідомого спотворює економіку.
        "cost_usd": cost, "cost_source": cost_source, "gates": [],
    }
    if not st.get("released_sha"):
        t.update_state(stage="CHECKING", checking_sha=cand)
    t.event(stage="CHECKING", role="checker", status="started", sha=cand, attempt=attempt)

    def gate(name: str, status: str, **extra) -> None:
        report["gates"].append({"name": name, "status": status, **extra})
        mark = {"pass": "✔", "fail": "✖", "error": "⚠"}[status]
        detail = f" {extra['tests']['passed']}/{extra['tests']['total']}" if extra.get("tests") else ""
        print(f"  {mark} {name:<10}{detail} {extra.get('reason', '')}")

    def finish(verdict: str, code: int) -> None:
        report.update(verdict=verdict, finished=now(),
                      release="awaiting_human" if verdict == "ACCEPTED" else "blocked")
        path = report_dir / f"{tag}.json"
        path.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n")
        counted = verdict in ("ACCEPTED", "REJECTED")
        if st.get("released_sha"):
            # Задачу вже випущено: перевірки (демо, калібрування) лише записуються, стан не змінюють.
            t.update_state(stage="RELEASED", attempts=attempt if counted else st["attempts"])
        else:
            t.update_state(stage=verdict, attempts=attempt if counted else st["attempts"],
                           last_sha=cand, last_verdict=verdict,
                           **({"impl_accepted_sha": cand} if verdict == "ACCEPTED" else {}))
        t.event(stage=verdict, role="checker", status=verdict, sha=cand, attempt=attempt,
                counted=counted, report=str(path.relative_to(HOME)))
        print(f"\n{verdict}  {cand[:12]}  → {path}")
        if verdict == "ACCEPTED":
            print("Реліз: очікує рішення людини для цього SHA.")
        raise CheckDone(verdict, code, report)

    print(f"{t.id} · перевірка №{seq} · кандидат {cand[:12]}")

    # 1. Цілісність (найдешевше, без Docker). Порушення правил фабрики → TAMPERED.
    if not t.ticket_unchanged():
        gate("integrity", "fail", reason="тікет змінено після погодження")
        finish("TAMPERED", 2)
    if not t.adapter_intact():
        gate("integrity", "fail", reason="адаптер змінено після freeze")
        finish("TAMPERED", 2)
    if dir_hash(t.vault) != st["holdout_sha"]:
        gate("integrity", "fail", reason="vault змінено після freeze")
        finish("TAMPERED", 2)
    # Порушення меж кандидатом → REJECTED.
    changed = [p for p, oid in st["protected"].items() if object_id(t.project, cand, p) != oid]
    if changed:
        gate("integrity", "fail", reason="змінено захищені файли: " + ", ".join(changed))
        finish("REJECTED", 1)
    touched = git(t.project, "diff", "--name-only", st["frozen_sha"], cand).splitlines()
    outside = [f for f in touched
               if not any(f == w or f.startswith(w.rstrip("/") + "/") for w in cfg["writable"])]
    if outside:
        gate("integrity", "fail", reason="зміни поза дозволеними шляхами: " + ", ".join(outside[:5]))
        finish("REJECTED", 1)
    # Код кандидата виконується в одному процесі з тестами, тож міг би підробити їхній результат.
    diff = git(t.project, "diff", "--no-ext-diff", "--no-textconv", "--no-color", "--text", "-U0",
               "--src-prefix=a/", "--dst-prefix=b/", st["frozen_sha"], cand)
    banned = forbidden_code(diff, cfg.get("forbidden", []))
    if banned:
        gate("integrity", "fail", reason="заборонений код: " + "; ".join(banned[:5]))
        finish("REJECTED", 1)
    gate("integrity", "pass")

    work = Path(tempfile.mkdtemp(prefix=f"factory-{t.id}-"))
    try:
        # 2. Чиста копія саме цього commit (без незакомічених змін) — доказ прив'язаний до SHA.
        archive = subprocess.run(["git", "-C", str(t.project), "archive", cand], capture_output=True)
        subprocess.run(["tar", "-x", "-C", str(work)], input=archive.stdout, check=True)
        COMPOSER_CACHE.mkdir(parents=True, exist_ok=True)
        # Змінені кандидатом PHP-файли (що існують у копії) — для воріт «лише на diff», як-от стиль.
        changed_php = [f for f in touched if f.endswith(".php") and not f.endswith(".blade.php")
                       and (work / f).exists()]
        env = {**t.env(), "FACTORY_CHANGED": " ".join(changed_php)}

        # 3. Залежності: мережа дозволена, але скрипти/плагіни вимкнені — код кандидата не виконується.
        out = logs_dir / "install"
        out.mkdir(exist_ok=True)
        code, log = docker_run(f"factory-{t.id}-{attempt}-install", work, out, cfg["install"]["cmd"],
                               network=True, env={}, timeout=INSTALL_TIMEOUT_S)
        (logs_dir / "install.log").write_text(log)
        if code != 0:
            gate("install", "error", reason=f"код {code} (див. install.log)")
            finish("ENV_ERROR", 4)
        gate("install", "pass")

        # 4. Ворота від дешевих до дорогих; без мережі; перший провал зупиняє конвеєр.
        gates = [*cfg["gates"], {"name": "holdout", **cfg["holdout"], "holdout": True}]
        for g in gates:
            out = logs_dir / g["name"]
            out.mkdir(exist_ok=True)
            code, log = docker_run(f"factory-{t.id}-{attempt}-{g['name']}", work, out, g["cmd"],
                                   network=False, env=env,
                                   holdout=t.vault if g.get("holdout") else None)
            (logs_dir / f"{g['name']}.log").write_text(log)
            tests = junit_counts(out / g["junit"]) if g.get("junit") else None
            if code in DOCKER_ENV_ERRORS:
                gate(g["name"], "error", reason=f"docker не запустив контейнер ({code})")
                finish("ENV_ERROR", 4)
            if code != 0:
                gate(g["name"], "fail", tests=tests,
                     reason="тайм-аут" if code == "timeout" else f"код {code}")
                finish("REJECTED", 1)
            unproven = missing_proof(g, tests, st.get("test_counts", {}).get(g["name"]))
            if unproven:
                gate(g["name"], "fail", tests=tests, reason=unproven)
                finish("REJECTED", 1)
            gate(g["name"], "pass", tests=tests)

        finish("ACCEPTED", 0)
    finally:
        shutil.rmtree(work, ignore_errors=True)
