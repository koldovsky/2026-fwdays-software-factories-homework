"""Рішення людини: реліз конкретного SHA, перегляд застосунку, репетиція відкату."""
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
from .policy import NAMES, effective_risk, requirements


def cmd_release(a) -> None:
    """Людина дозволяє реліз КОНКРЕТНОГО SHA (5.3). Дозвіл не переноситься на інший commit:
    потрібні ACCEPTED і REVIEW_PASSED саме для цього SHA, у поточній ревізії вимоги і версії оцінювача."""
    t = Task(a.task)
    st = t.state
    sha = git(t.project, "rev-parse", "--verify", "--quiet", f"{a.sha}^{{commit}}", check=False)
    if not sha:
        die(f"commit {a.sha} не знайдено в {t.project}")

    def refuse(reason: str) -> None:
        t.event(stage="RELEASE_REFUSED", role="controller", status="refused", sha=sha, reason=reason)
        die(f"реліз {sha[:12]} відхилено: {reason}", 1)

    if STOP_FILE.exists():
        refuse("знайдено файл STOP")
    if st.get("released_sha"):
        refuse(f"задачу вже випущено ({st['released_sha'][:12]})")
    if not t.ticket_unchanged():
        refuse("тікет змінено після погодження")
    if sha != st.get("impl_accepted_sha"):
        refuse(f"цей SHA не є прийнятим кандидатом поточної ревізії "
               f"(прийнято: {(st.get('impl_accepted_sha') or 'нічого')[:12]})")
    # Рівень ризику визначає, що потрібно для релізу; змішаний diff — найвищий рівень (1.3, 7.1).
    level, why = effective_risk(t, sha)
    need = requirements(t, level)
    if st.get("review_sha") == sha and st.get("review_outcome") == "CHANGES_REQUESTED":
        refuse("рев'юер відтворив дефект (CHANGES_REQUESTED)")
    if need.get("review") and (st.get("review_sha") != sha or st.get("review_outcome") != "REVIEW_PASSED"):
        refuse(f"ризик «{NAMES[level]}» вимагає REVIEW_PASSED для цього SHA")
    # Звіт ACCEPTED має бути зроблений тими самими правилами, що діють зараз.
    ok = None
    for f in sorted((t.dir / "checks").glob(f"*-{sha[:12]}.json")):
        r = json.loads(f.read_text())
        if (r.get("verdict") == "ACCEPTED" and r.get("revision", 1) == st.get("revision", 1)
                and r.get("holdout_sha") == st.get("holdout_sha") and r.get("frozen_sha") == st.get("frozen_sha")):
            ok = f
    if not ok:
        refuse("немає звіту ACCEPTED для цього SHA з поточною вимогою і оцінювачем")
    if not t.adapter_intact() or dir_hash(t.vault) != st.get("holdout_sha"):
        refuse("адаптер або holdout змінено після перевірки")

    # Реліз у цій фабриці = злиття гілки задачі в основну гілку проєкту. Чужу гілку не перемикаємо.
    target = a.into
    current = git(t.project, "rev-parse", "--abbrev-ref", "HEAD")
    if current != target:
        die(f"у {t.project} активна гілка {current}, а реліз іде в {target}: перемкніть її самі")
    if git(t.project, "status", "--porcelain", "--untracked-files=no"):
        die(f"у {t.project} є незакомічені зміни — реліз не виконано")

    approver = git(ROOT, "config", "user.name", check=False) or os.environ.get("USER", "?")
    print(f"{t.id} · реліз {sha[:12]} → {target} проєкту {t.project.name}")
    review = (f"рев'ю {st['review_sha'][:12]}: {st['review_outcome']}" if st.get("review_sha") == sha
              else "рев'ю: не вимагається")
    print(f"  ревізія {st.get('revision', 1)} · {ok.name} · {review}")
    print(f"  ризик: {NAMES[level]} ({'; '.join(why)})")
    print(f"  дозвіл дає: {approver}")
    if need.get("diff_confirm"):
        # Високий ризик: людина бачить diff і окремо підтверджує, що переглянула його.
        print("\n" + git(t.project, "diff", "--stat", st.get("frozen_sha") or t.info["base_sha"], sha) + "\n")
        try:
            seen = input("  Високий ризик. Ви переглянули diff і план відкату? Введіть «так»: ").strip().lower()
        except EOFError:
            seen = ""
        if seen != "так":
            t.event(stage="RELEASE_REFUSED", role="human", status="diff_not_confirmed", sha=sha, risk=level)
            die("перегляд diff не підтверджено — реліз не виконано", 1)
    # Явне підтвердження людиною: треба набрати перші 7 символів SHA.
    try:
        typed = input(f"  Щоб дозволити реліз, введіть перші 7 символів SHA ({sha[:7]}): ").strip()
    except EOFError:
        typed = ""
    if typed != sha[:7]:
        t.event(stage="RELEASE_REFUSED", role="human", status="not_confirmed", sha=sha)
        die("підтвердження не збіглося — реліз не виконано", 1)

    msg = (f"Release {t.id} r{st.get('revision', 1)}: {sha[:12]}\n\n"
           f"Approved by {approver}. Check: {ok.name}. Review: REVIEW_PASSED.\n"
           f"Rollback: git revert -m 1 <this merge commit>")
    git(t.project, "merge", "--no-ff", "-q", "-m", msg, sha)
    merge = git(t.project, "rev-parse", "HEAD")
    git(t.project, "tag", "-f", f"{t.id}-release", merge)
    t.update_state(stage="RELEASED", released_sha=sha, release_merge=merge, released_by=approver)
    t.event(stage="RELEASED", role="human", status="approved", by=approver, sha=sha, merge=merge,
            into=target, check=ok.name, risk=level)
    print(f"\n✔ RELEASED {sha[:12]} → {target} ({merge[:12]}), тег {t.id}-release")
    print(f"  відкат: git -C {t.project} revert -m 1 {merge[:12]}")


def cmd_preview(a) -> None:
    """Показати застосунок конкретного commit у браузері (4.6): одноразова копія, без holdout і секретів,
    порт відкрито лише на localhost. Основна тека проєкту не змінюється."""
    t = Task(a.task)
    st = t.state
    ref = a.ref or st.get("released_sha") or st.get("impl_accepted_sha")
    if not ref:
        die(f"{t.id}: немає прийнятого commit; вкажіть REF")
    sha = git(t.project, "rev-parse", f"{ref}^{{commit}}")
    cfg = tomllib.loads(project_file(t.info["project"], "preview").read_text())
    port = a.port or cfg["port"]
    work = make_snapshot(t, sha, "preview")
    name = f"factory-{t.id}-preview"
    args = ["docker", "run", "--rm", "--name", name,
            "-u", f"{os.getuid()}:{os.getgid()}",
            "-p", f"127.0.0.1:{port}:{cfg['port']}",   # доступно лише з цієї машини
            "--memory", "1g", "--cpus", "2", "--pids-limit", "256",
            "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
            "--read-only", "--tmpfs", "/tmp:rw,exec,size=256m",
            "-v", f"{work}:/work"]
    for k, v in t.env().items():
        args += ["-e", f"{k}={v}"]
    args += [CHECKER_IMAGE, "sh", "-c", f"{cfg['setup']} && exec {cfg['serve']}"]
    # Залишок попереднього preview (якщо фабрику колись зупинили без прибирання) — прибрати.
    subprocess.run(["docker", "rm", "-f", name], capture_output=True)
    # SIGTERM (закриття термінала, kill) обробляємо як Ctrl+C, щоб контейнер не лишався працювати.
    signal.signal(signal.SIGTERM, lambda *_: (_ for _ in ()).throw(KeyboardInterrupt()))
    t.event(stage="PREVIEW", role="human", status="started", sha=sha, port=port)
    print(f"{t.id} · preview {sha[:12]} → http://127.0.0.1:{port}{cfg.get('path', '/')}  (Ctrl+C — зупинити)")
    try:
        subprocess.run(args)
    except KeyboardInterrupt:
        pass
    finally:
        subprocess.run(["docker", "kill", name], capture_output=True)
        shutil.rmtree(work, ignore_errors=True)
        print("\npreview зупинено, копію видалено")


def cmd_rollback_drill(a) -> None:
    """Репетиція відкату (7.2) на окремому клоні: revert релізу → функції немає → revert відкату → є.
    Основна тека проєкту не змінюється."""
    t = Task(a.task)
    st = t.state
    merge = st.get("release_merge")
    if not merge:
        die(f"{t.id}: ще не випущено — нема що відкочувати")
    cfg = tomllib.loads(project_file(t.info["project"], "preview").read_text())
    probe = f"php artisan route:list --path={cfg.get('path', '/').lstrip('/')} --json"
    clone = Path(tempfile.mkdtemp(prefix=f"factory-{t.id}-drill-"))
    env = t.env()

    def routes(label: str) -> int:
        # Знімок робимо з клону (там commit відкату, якого немає в основному репозиторії).
        work = Path(tempfile.mkdtemp(prefix=f"factory-{t.id}-drill-{label}-"))
        archive = subprocess.run(["git", "-C", str(clone), "archive", "HEAD"], capture_output=True)
        subprocess.run(["tar", "-x", "-C", str(work)], input=archive.stdout, check=True)
        try:
            code, log = docker_run(f"factory-{t.id}-drill-{label}-install", work, None, t.config["install"]["cmd"],
                                   network=True, env={}, timeout=INSTALL_TIMEOUT_S)
            if code != 0:
                die(f"не вдалося встановити залежності:\n{log[-1500:]}", 4)
            code, log = docker_run(f"factory-{t.id}-drill-{label}", work, None, probe, network=False, env=env)
            found = re.search(r"\[.*\]", log, re.S)
            return len(json.loads(found.group(0))) if code == 0 and found else 0
        finally:
            shutil.rmtree(work, ignore_errors=True)

    try:
        git(Path("/"), "clone", "-q", str(t.project), str(clone))
        git(clone, "checkout", "-q", merge)
        before = routes("before")
        git(clone, "-c", "user.name=factory-drill", "-c", "user.email=drill@localhost",
            "revert", "-m", "1", "--no-edit", merge)
        reverted = git(clone, "rev-parse", "HEAD")
        after = routes("reverted")
        git(clone, "-c", "user.name=factory-drill", "-c", "user.email=drill@localhost",
            "revert", "--no-edit", reverted)
        restored = routes("restored")
    finally:
        shutil.rmtree(clone, ignore_errors=True)
    ok = before > 0 and after == 0 and restored == before
    print(f"{t.id} · репетиція відкату релізу {merge[:12]} (на окремому клоні)")
    print(f"  маршрутів {cfg.get('path')}: до відкату {before} → після `git revert -m 1` {after} → після повернення {restored}")
    t.event(stage="ROLLBACK_DRILL", role="controller", status="ok" if ok else "failed", sha=merge,
            routes_before=before, routes_after_revert=after, routes_restored=restored)
    print("✔ відкат працює: одна команда прибирає функцію, повернення відновлює" if ok else "✖ відкат НЕ спрацював як очікувалось")
    sys.exit(0 if ok else 1)
