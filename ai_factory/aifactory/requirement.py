"""Вимога: створення задачі, погодження людиною, ревізії вимоги, заморожування тестів (зміна оцінювача)."""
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


# ───────────────────────── команди ─────────────────────────

def cmd_new(a) -> None:
    t = Task(a.task)
    if t.dir.exists():
        die(f"задача {t.id} вже існує")
    if not t.ticket.exists():
        die(f"спершу напишіть тікет {t.ticket}")
    adapter = project_file(a.project, "adapter")
    if not adapter.exists():
        die(f"адаптер проєкту не знайдено: {adapter}")
    project = (HOME / tomllib.loads(adapter.read_text())["path"]).resolve()
    if git(project, "status", "--porcelain"):
        die(f"у {project} є незакомічені зміни — база має бути чистою")
    base = git(project, "rev-parse", "HEAD")
    t.dir.mkdir(parents=True)
    t._write("task.json", {"id": t.id, "project": a.project, "base_sha": base, "created": now()})
    t._write("state.json", {"stage": "NEW", "attempts": 0, "updated": now()})
    t.event(stage="NEW", role="controller", status="ok", base_sha=base)
    t.vault.mkdir(parents=True, exist_ok=True)
    print(f"✔ {t.id}: проєкт {a.project}, база {base[:12]}")
    print(f"  критерії в тікеті: {', '.join(criteria(t.ticket)) or '— (немає жодного AC!)'}")
    print(f"  далі: людина читає {t.ticket.relative_to(HOME)} і виконує `approve {t.id}`")


def cmd_approve(a) -> None:
    """Людина погоджує вимогу. Погоджується КОНКРЕТНИЙ текст: його хеш записується."""
    t = Task(a.task)
    acs = criteria(t.ticket)
    if not acs:
        die("у тікеті немає жодного критерію приймання (AC-1, AC-2, ...)")
    sha = file_hash(t.ticket)
    approver = git(ROOT, "config", "user.name", check=False) or os.environ.get("USER", "?")
    st = t.state
    previous = st.get("ticket_sha")
    if previous == sha:
        die(f"{t.id}: цей текст тікета вже погоджено ({sha[:12]})")
    revision = st.get("revision", 1)
    if previous and st.get("frozen_sha"):
        revision = archive_revision(t, revision) + 1
    # Нове погодження скасовує все, що спиралось на старе: тести, спроби, приймання, рев'ю.
    t.update_state(stage="REQUIREMENT_APPROVED", ticket_sha=sha, criteria=acs, approved_by=approver,
                   revision=revision, frozen_sha=None, protected=None, holdout_sha=None, adapter_sha=None,
                   evaluator_version=1, test_author_attempts=0, impl_attempts=0, impl_accepted_sha=None,
                   review_sha=None, review_outcome=None, last_verdict=None)
    t.event(stage="REQUIREMENT_APPROVED", role="human", status="approved", by=approver,
            ticket_sha=sha, criteria=acs, supersedes=previous, revision=revision)
    print(f"✔ {t.id}: вимогу погодив {approver} · тікет {sha[:12]} · ревізія {revision} · {', '.join(acs)}")
    if previous:
        print("  попереднє погодження втратило силу: тести, спроби й приймання попередньої ревізії недійсні")


def archive_revision(t: Task, revision: int) -> int:
    """Зміна вимоги після запуску: зберегти докази попередньої ревізії, а не стерти їх.
    - git-тег на голові гілки задачі (усі commit спроб залишаються досяжними);
    - holdout і відгук виконавцю → runs/<TASK>/archive/r<N>/ (поза будь-яким монтуванням агентів);
    - підтверджені відтворення рев'юера → runs/<TASK>/regressions/ (стануть регресійними тестами)."""
    st = t.state
    tag = f"{t.id}-r{revision}"
    branch = f"factory/{t.id}"
    if git(t.project, "rev-parse", "--verify", "--quiet", branch, check=False):
        git(t.project, "tag", "-f", tag, branch)
    arch = t.dir / "archive" / f"r{revision}"
    arch.mkdir(parents=True, exist_ok=True)
    if t.vault.exists() and any(t.vault.iterdir()):
        shutil.move(str(t.vault), str(arch / "vault"))
        t.vault.mkdir(parents=True)
    fb = t.dir / "implementer" / "feedback" / "FEEDBACK.md"
    if fb.exists():
        shutil.move(str(fb), str(arch / "FEEDBACK.md"))
    copied = []
    if st.get("review_outcome") == "CHANGES_REQUESTED" and st.get("review_sha"):
        for d in sorted((t.dir / "review").glob(f"*-{st['review_sha'][:12]}"))[-1:]:  # лише останнє рев'ю
            for f in (d / "output" / "repro").rglob("*.php"):
                if f.name not in st.get("review_repro_confirmed", []):
                    continue
                # Підтека, а не префікс: PHPUnit вимагає, щоб назва файла збігалась з назвою класу.
                dest = t.dir / "regressions" / f"r{revision}" / f.name
                dest.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(f, dest)
                copied.append(f"r{revision}/{f.name}")
    t.event(stage="REVISION_ARCHIVED", role="controller", status="ok", revision=revision, tag=tag,
            archive=str(arch.relative_to(HOME)), regressions=copied)
    print(f"  ревізію {revision} збережено: тег {tag}, архів {arch.relative_to(HOME)}")
    if copied:
        print(f"  відтворення рев'юера стануть регресійними тестами: {', '.join(copied)}")
    return revision


def cmd_freeze(a) -> None:
    t = Task(a.task)
    previous = t.state.get("frozen_sha")
    if previous and not a.reason:
        die("тести вже заморожені. Повторне заморожування — це зміна оцінювача (9.1):\n"
            f"  python3 factory.py freeze {t.id} --reason \"що змінено і чому\"")
    freeze(t, a.ref or previous or "HEAD", reason=a.reason)


def count_tests(t: Task, sha: str, cfg: dict) -> dict[str, int]:
    """Скільки тестів у кожному наборі на замороженому commit, де коду кандидата ще немає.
    Тести тут мають падати — важлива лише кількість: checker звірятиме з нею звіти кандидатів."""
    counts = {}
    work = make_snapshot(t, sha, "count")
    out = Path(tempfile.mkdtemp(prefix=f"factory-{t.id}-count-out-"))
    try:
        for g in [*cfg["gates"], {"name": "holdout", **cfg["holdout"], "holdout": True}]:
            if not (g.get("junit") or g.get("holdout")):
                continue
            if not g.get("junit"):
                die("в адаптері [holdout] має бути junit: без звіту не довести, що тести виконались")
            gate_out = out / g["name"]
            gate_out.mkdir()
            code, log = docker_run(f"factory-{t.id}-count-{g['name']}", work, gate_out, g["cmd"], network=False,
                                   env=t.env(), holdout=t.vault if g.get("holdout") else None)
            tests = junit_counts(gate_out / g["junit"])
            if not tests or tests["total"] <= 0:
                die(f"не вдалося порахувати тести «{g['name']}» (код {code}) — заморожувати нічого:\n{log[-1500:]}", 1)
            counts[g["name"]] = tests["total"]
    finally:
        shutil.rmtree(work, ignore_errors=True)
        shutil.rmtree(out, ignore_errors=True)
    return counts


def freeze(t: Task, ref: str, reason: str | None = None) -> None:
    """Тести написано. Перевіряємо, що вони покривають кожен AC, і фіксуємо хеші.
    Повторний виклик (з reason) — погоджена людиною зміна оцінювача, вона окремо пишеться в журнал."""
    st = t.state
    if not st.get("ticket_sha"):
        die(f"{t.id}: вимогу ще не погоджено (`approve`)")
    if not t.ticket_unchanged():
        die(f"{t.id}: тікет змінено після погодження — потрібне нове `approve`")
    sha = git(t.project, "rev-parse", f"{ref}^{{commit}}")
    missing = [ac for ac in st["criteria"] if ac not in acs_in_tests(t.project, sha, t.vault)]
    if missing:
        die(f"критерії без жодного тесту: {', '.join(missing)} — кожен AC має перевірятися (1.2)")
    # Правила перевірки (адаптер) заморожуються разом із тестами; повторний freeze бере чинний адаптер.
    shutil.copy2(t.adapter_path, t.frozen_adapter)
    adapter = file_hash(t.frozen_adapter)
    cfg = tomllib.loads(t.frozen_adapter.read_text())
    protected = {p: object_id(t.project, sha, p) for p in cfg["protected"]}
    holdout = dir_hash(t.vault)
    counts = count_tests(t, sha, cfg)
    if reason:
        approver = git(ROOT, "config", "user.name", check=False) or os.environ.get("USER", "?")
        t.event(stage="EVALUATOR_CHANGED", role="human", status="approved", by=approver, reason=reason,
                old_holdout_sha=st.get("holdout_sha"), holdout_sha=holdout,
                old_frozen_sha=st.get("frozen_sha"), frozen_sha=sha)
        print(f"✔ зміну оцінювача погодив {approver}: {reason}")
        print(f"  holdout {(st.get('holdout_sha') or '?')[:12]} → {holdout[:12]}")
    t.update_state(stage="TESTS_FROZEN", frozen_sha=sha, protected=protected,
                   holdout_sha=holdout, adapter_sha=adapter, test_counts=counts,
                   evaluator_version=st.get("evaluator_version", 1) + (1 if reason else 0))
    t.event(stage="TESTS_FROZEN", role="controller", status="ok", frozen_sha=sha,
            holdout_sha=holdout, adapter_sha=adapter, test_counts=counts)
    print(f"✔ {t.id}: тести заморожено на {sha[:12]}; усі критерії покриті ({', '.join(st['criteria'])})")
    for p, oid in protected.items():
        print(f"  {p:<20} {oid[:12] if oid else '(відсутній)'}")
    print(f"  holdout            {holdout[:12]} ({sum(1 for _ in t.vault.rglob('*.php'))} файл(и))")
    print(f"  адаптер            {adapter[:12]}")
    print(f"  кількість тестів   {', '.join(f'{k} {n}' for k, n in counts.items())}")
