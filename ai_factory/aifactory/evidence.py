"""Прозорість: стан задачі та експорт доказів без holdout і секретів."""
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
from .agents import render_session, session_logs


def holdout_identifiers(t: Task) -> set[str]:
    """Імена прихованих тестів (і їхніх файлів) з усіх ревізій — те, що не можна публікувати.
    Імена, які є й у публічних тестах, не рахуються: вони вже відкриті."""
    sources = [t.vault, t.dir / "archive", t.dir / "regressions", t.dir / "test_author" / "holdout-out"]
    names = set()
    for src in sources:
        for f in src.rglob("*.php") if src.exists() else []:
            names |= set(re.findall(r"function\s+(test_\w+)", f.read_text()))
            names.add(f.stem)
    public = set()
    for ref in {t.state.get("frozen_sha"), f"{t.id}-r1"} - {None}:
        out = git(t.project, "grep", "-h", "-o", "-E", r"function\s+test_\w+", ref, "--", "tests", check=False)
        public |= {x.split()[-1] for x in out.splitlines()}
    return {n for n in names - public if len(n) > 6}


def cmd_export(a) -> None:
    """Набір доказів для публікації: журнал, звіти, рев'ю, сесії виконавця і рев'юера.
    Holdout і секрети маскуються, а потім експорт ПЕРЕВІРЯЄТЬСЯ на витоки; якщо щось знайдено — нічого не лишається."""
    t = Task(a.task)
    st, info = t.state, t.info
    out = HOME / "evidence" / t.id
    shutil.rmtree(out, ignore_errors=True)
    (out / "checks").mkdir(parents=True)
    (out / "reviews").mkdir()
    (out / "sessions").mkdir()
    hidden = sorted(holdout_identifiers(t), key=len, reverse=True)
    secrets = secret_values()
    masked = 0

    def clean(text: str) -> str:
        nonlocal masked
        for name in hidden:
            masked += text.count(name)
            text = text.replace(name, "[holdout]")
        return redact(text, secrets)

    events = [json.loads(l) for l in (t.dir / "events.jsonl").read_text().splitlines()]
    with open(out / "events.jsonl", "w") as f:
        for e in events:
            if "confirmed" in e:  # назви відтворень могли стати регресійними тестами holdout
                e["confirmed"] = len(e["confirmed"])
            f.write(clean(json.dumps(e, ensure_ascii=False)) + "\n")
    for r in sorted((t.dir / "checks").glob("*.json")):
        (out / "checks" / r.name).write_text(clean(r.read_text()))
    for d in sorted(p for p in (t.dir / "review").glob("[0-9]*") if p.is_dir()):
        rv = d / "output" / "review.md"
        if rv.exists():
            (out / "reviews" / f"{d.name}.md").write_text(clean(rv.read_text()))
    for role in ("implementer", "reviewer"):  # автор тестів писав holdout — його сесії не публікуються
        for log in session_logs(t, role):
            text = "\n".join(line for line, _ in render_session(log, role))
            (out / "sessions" / f"{role}-{log.stem}.txt").write_text(clean(text) + "\n")

    # Зведення: хронологія, перевірки, вартість, маніфест holdout (лише хеші й кількість).
    checks = [{"check_no": int(r.name[:3]), **json.loads(r.read_text())}
              for r in sorted((out / "checks").glob("*.json"))]  # старі звіти без check_no — номер з назви
    cost = sum(e.get("cost_estimate_usd") or 0 for e in events)
    lines = [f"# {t.id} · докази фабрики", "",
             f"Проєкт `{info['project']}` · база `{info['base_sha'][:12]}` · стан **{st['stage']}**"
             + (f" · випущено `{st['released_sha'][:12]}` → merge `{st['release_merge'][:12]}`" if st.get("released_sha") else ""),
             "", "Згенеровано `python3 factory.py export` з `runs/` (не публікується). Holdout і секрети замасковано;"
             " експорт автоматично перевірено на витоки.", "",
             "## Перевірки", "", "| № | commit | ревізія | оцінювач | публічні | holdout | вердикт |",
             "|---|---|---|---|---|---|---|"]
    for c in checks:
        g = {x["name"]: x for x in c["gates"]}
        fmt = lambda n: (f"{g[n]['tests']['passed']}/{g[n]['tests']['total']}" if g.get(n, {}).get("tests")
                         else (g[n]["status"] if n in g else "—"))
        lines.append(f"| {c['check_no']} | `{c['candidate_sha'][:12]}` | r{c.get('revision', 1)} | "
                     f"v{c.get('evaluator_version', 1)} | {fmt('tests')} | {fmt('holdout')} | **{c['verdict']}** |")
    lines += ["", "## Хронологія", "", "| час (UTC) | етап | роль | статус | SHA |", "|---|---|---|---|---|"]
    for e in events:
        sha = (e.get("sha") or e.get("frozen_sha") or e.get("ticket_sha") or e.get("base_sha") or "")[:12]
        lines.append(f"| {e['ts'][:19]} | {e['stage']} | {e['role']} | {e['status']} | {sha} |")
    holdout_tests = [e.get("holdout_tests") for e in events if e["stage"] == "TESTS_WRITTEN"]
    lines += ["", "## Holdout (без вмісту)", "",
              f"- поточний хеш vault: `{(st.get('holdout_sha') or '')[:16]}` · версія оцінювача v{st.get('evaluator_version', 1)}"
              f" · ревізія вимоги r{st.get('revision', 1)}",
              f"- кількість прихованих тестів за ревізіями: {holdout_tests}",
              "- вміст доступний викладачу приватно на запит", "",
              "## Вартість", "",
              f"- оцінка Claude Code (підписка, не рахунок): **${cost:.2f}** за всі сесії, включно з невдалими",
              f"- прийнятих змін: {1 if st.get('released_sha') else 0} → на одну ≈ ${cost:.2f}" if st.get("released_sha")
              else "- прийнятих змін: 0 → вартість однієї не визначена",
              "- не враховано: час людини, локальний CPU для Docker", ""]
    (out / "README.md").write_text(clean("\n".join(lines)))

    # Перевірка на витоки: жодного імені прихованого тесту і жодного секрету в експорті.
    leaks = []
    for f in out.rglob("*"):
        if f.is_file():
            text = f.read_text()
            leaks += [f"{f.relative_to(out)}: {n}" for n in hidden if n in text]
            leaks += [f"{f.relative_to(out)}: секрет" for s_ in secrets if s_ and s_ in text]
            if re.search(r"sk-ant-[A-Za-z0-9_\-]{8,}", text):
                leaks.append(f"{f.relative_to(out)}: ключ sk-ant")
    if leaks:
        shutil.rmtree(out)
        die("ВИТІК — експорт видалено:\n  " + "\n  ".join(leaks[:10]))
    files = sum(1 for f in out.rglob("*") if f.is_file())
    print(f"✔ {out.relative_to(HOME)}: {files} файлів · замасковано згадок holdout: {masked} · "
          f"перевірено на {len(hidden)} імен прихованих тестів і секрети — витоків немає")


def cmd_status(a) -> None:
    t = Task(a.task)
    info, st = t.info, t.state
    title = t.ticket.read_text().splitlines()[0].lstrip("# ") if t.ticket.exists() else "?"
    print(title if title.startswith(t.id) else f"{t.id} · {title}")
    print(f"  проєкт   {info['project']} ({t.project})")
    print(f"  база     {info['base_sha'][:12]}")
    print(f"  стан     {st['stage']}  (зараховано спроб: {st['attempts']})")
    if st.get("ticket_sha"):
        ok = "актуальне" if t.ticket_unchanged() else "НЕДІЙСНЕ: тікет змінено"
        print(f"  вимога   погодив {st['approved_by']}, {', '.join(st['criteria'])} ({ok})")
    if st.get("frozen_sha"):
        print(f"  тести    заморожено на {st['frozen_sha'][:12]}")
    print("  історія:")
    for line in (t.dir / "events.jsonl").read_text().splitlines():
        e = json.loads(line)
        sha = (e.get("sha") or e.get("frozen_sha") or e.get("ticket_sha") or e.get("base_sha") or "")[:12]
        print(f"    {e['ts']}  {e['stage']:<20} {e['role']:<10} {e['status']:<10} {sha}")
