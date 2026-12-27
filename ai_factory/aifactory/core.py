"""Спільне ядро: шляхи, константи, утиліти git/хешів/JUnit, задача (стан і журнал), одноразові контейнери."""
from __future__ import annotations

from __future__ import annotations
import argparse
import base64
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


ROOT = Path(__file__).resolve().parent.parent  # тека фабрики (над пакетом aifactory/)
# FACTORY_HOME дозволяє запускати самоперевірку в окремій теці, не чіпаючи справжні дані.
HOME = Path(os.environ.get("FACTORY_HOME", ROOT)).resolve()
PROJECTS = HOME / "projects"


def project_file(project: str, kind: str) -> Path:
    """Файли проєкту лежать у власній теці: projects/<name>/{adapter,policy,preview}.toml."""
    return PROJECTS / project / f"{kind}.toml"
TASKS = HOME / "tasks"
RUNS = HOME / "runs"
VAULT = HOME / "vault"
STOP_FILE = HOME / "STOP"
# Кеш Composer можна спільно використовувати між теками фабрики (наприклад, самотестом).
COMPOSER_CACHE = Path(os.environ.get("FACTORY_COMPOSER_CACHE", HOME / ".cache" / "composer"))
WORKTREES = HOME / ".work"          # git worktree проєкту для кожної задачі (тут працюють агенти)
ROLES = ROOT / "roles"
# Секрети живуть поза репозиторіями; файл створює людина, права 600.
SECRETS = Path(os.environ.get("FACTORY_SECRETS", Path.home() / ".config" / "ai-factory" / "secrets.env"))
# Лише для самоперевірки фабрики: скрипт-імітація замість справжнього Claude Code (без витрат).
FAKE_AGENT = os.environ.get("FACTORY_FAKE_AGENT")

CHECKER_IMAGE = "ai-factory-checker"
AGENT_IMAGE = "ai-factory-agent"
AGENT_MODEL = "claude-sonnet-5-5"   # фіксуємо модель: однакові умови для всіх спроб, записується в журнал
RANDOM_KEY = "@random-base64-32"
CHECKER_VERSION = "checker-v4"  # змінюється разом з логікою воріт; пишеться в кожен звіт

GATE_TIMEOUT_S = 300
INSTALL_TIMEOUT_S = 900
AGENT_TIMEOUT_S = 20 * 60
TEST_AUTHOR_BUDGET_USD = 2.0
TEST_AUTHOR_MAX_ATTEMPTS = 2
IMPLEMENTER_BUDGET_USD = 2.0
IMPLEMENTER_MAX_ATTEMPTS = 3
REVIEWER_MODEL = "claude-opus-5-5"  # найсильніша модель: пропущений дефект на рев'ю найдорожчий
REVIEWER_BUDGET_USD = 3.0

# Docker повертає 125/126/127, коли не зміг запустити контейнер — це збій середовища, а не коду.
DOCKER_ENV_ERRORS = {125, 126, 127}
AC_RE = re.compile(r"\bAC-\d+\b")


# ───────────────────────── утиліти ─────────────────────────

def now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def die(msg: str, code: int = 2) -> None:
    print(f"✖ {msg}", file=sys.stderr)
    sys.exit(code)


def git(project: Path, *args: str, check: bool = True) -> str:
    res = subprocess.run(["git", "-C", str(project), *args], capture_output=True, text=True)
    if check and res.returncode != 0:
        die(f"git {' '.join(args)}: {res.stderr.strip()}")
    return res.stdout.strip() if res.returncode == 0 else ""


def object_id(project: Path, sha: str, path: str) -> str | None:
    """Git-хеш файла або теки на конкретному commit (None, якщо такого шляху немає)."""
    return git(project, "rev-parse", "--verify", "--quiet", f"{sha}:{path}", check=False) or None


def file_hash(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def dir_hash(path: Path) -> str:
    """SHA-256 усього вмісту теки: імена файлів + байти, у стабільному порядку."""
    h = hashlib.sha256()
    if path.exists():
        for f in sorted(p for p in path.rglob("*") if p.is_file()):
            h.update(str(f.relative_to(path)).encode() + b"\0")
            h.update(f.read_bytes() + b"\0")
    return h.hexdigest()


def junit_counts(xml_path: Path) -> dict | None:
    """Підсумок PHPUnit з JUnit XML: лише числа, без тексту тестів. Немає звіту або його не прочитати → None."""
    try:
        root = ET.parse(xml_path).getroot()
        suites = [root] if root.tag == "testsuite" else list(root)
        total = sum(int(s.get("tests", 0)) for s in suites)
        bad = sum(int(s.get(k, 0)) for s in suites for k in ("failures", "errors", "skipped"))
    except (OSError, ET.ParseError, ValueError):
        return None
    return {"passed": total - bad, "total": total}


def missing_proof(gate: dict, tests: dict | None, expected: int | None = None) -> str | None:
    """Чому коду 0 недостатньо: ворота з тестами мають довести, що ВСІ тести виконались і пройшли.
    Повертає причину відмови або None. Holdout обов'язковий, навіть якщо адаптер забув указати junit.
    expected — скільки тестів у наборі нарахував контролер під час freeze (None: задачу заморожено до checker-v4)."""
    if not (gate.get("junit") or gate.get("holdout")):
        return None  # ворота без тестів (syntax, style): вирішує код виходу
    if tests is None:
        return "код 0, але звіту про тести немає або він пошкоджений"
    if tests["total"] <= 0:
        return "код 0, але виконано 0 тестів"
    if tests["passed"] != tests["total"]:
        return f"код 0, але пройдено {tests['passed']} з {tests['total']}"
    if expected is not None and tests["total"] != expected:
        return f"код 0, але тестів у звіті {tests['total']}, а під час freeze було {expected}"
    return None


def forbidden_code(diff: str, rules: list[dict]) -> list[str]:
    """Додані кандидатом рядки, що збігаються з правилами [[forbidden]] адаптера: «файл: причина»."""
    compiled = [(re.compile(r["pattern"], re.I), r["why"]) for r in rules]
    found, path, in_hunk = [], "?", False
    for line in diff.splitlines():
        if line.startswith("diff --git "):
            in_hunk = False
        elif line.startswith("@@"):
            in_hunk = True
        elif not in_hunk and line.startswith("+++ "):
            path = line[4:].removeprefix("b/")
        elif in_hunk and line.startswith("+"):
            found += [f"{path}: {why}" for rx, why in compiled if rx.search(line[1:])]
    return list(dict.fromkeys(found))


def image_id(image: str) -> str:
    res = subprocess.run(["docker", "image", "inspect", "-f", "{{.Id}}", image],
                         capture_output=True, text=True)
    if res.returncode != 0:
        die(f"образ {image} не знайдено. Зберіть його:\n"
            f"  docker build -t {image} -f {ROOT}/docker/checker.Dockerfile {ROOT}/docker", 4)
    return res.stdout.strip()


def criteria(ticket: Path) -> list[str]:
    """Ідентифікатори критеріїв приймання з тікета, у порядку появи."""
    return list(dict.fromkeys(AC_RE.findall(ticket.read_text())))


def acs_in_tests(project: Path, sha: str, vault: Path) -> set[str]:
    """Які AC згадуються в публічних тестах (на commit) і в holdout."""
    found = set(AC_RE.findall(git(project, "grep", "-h", "-o", r"AC-[0-9]\+", sha, "--", "tests",
                                  check=False)))
    for f in vault.rglob("*.php"):
        found |= set(AC_RE.findall(f.read_text()))
    return found


# ───────────────────────── задача і журнал ─────────────────────────

class Task:
    def __init__(self, task_id: str):
        self.id = task_id
        self.dir = RUNS / task_id
        self.vault = VAULT / task_id
        self.ticket = TASKS / f"{task_id}.md"

    # task.json — незмінні дані задачі; state.json — поточний стан; events.jsonl — історія.
    def _read(self, name: str) -> dict:
        p = self.dir / name
        if not p.exists():
            die(f"задачу {self.id} не знайдено ({p})")
        return json.loads(p.read_text())

    def _write(self, name: str, data: dict) -> None:
        tmp = self.dir / f".{name}.tmp"
        tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n")
        tmp.replace(self.dir / name)  # атомарний запис: файл або старий, або новий, ніколи не «половинчастий»

    @property
    def info(self) -> dict:
        return self._read("task.json")

    @property
    def state(self) -> dict:
        return self._read("state.json")

    def update_state(self, **changes) -> dict:
        st = self.state
        st.update(changes, updated=now())
        self._write("state.json", st)
        return st

    def event(self, **fields) -> None:
        line = {"ts": now(), "task": self.id, **fields}
        with open(self.dir / "events.jsonl", "a") as f:
            f.write(json.dumps(line, ensure_ascii=False) + "\n")

    @property
    def adapter_path(self) -> Path:
        return project_file(self.info["project"], "adapter")

    @property
    def frozen_adapter(self) -> Path:
        """Копія адаптера, зроблена під час freeze: задача перевіряється правилами, що діяли тоді.
        Зміни в projects/<name>/adapter.toml діють лише для нових (або заново заморожених) задач."""
        return self.dir / "adapter.frozen.toml"

    @property
    def effective_adapter(self) -> Path:
        st = self.state
        if st.get("adapter_sha"):
            if not self.frozen_adapter.exists() and file_hash(self.adapter_path) == st["adapter_sha"]:
                shutil.copy2(self.adapter_path, self.frozen_adapter)  # задачі, заморожені до появи копій
            if self.frozen_adapter.exists():
                return self.frozen_adapter
        return self.adapter_path

    def adapter_intact(self) -> bool:
        """Адаптер, за яким перевіряється задача, не змінено після freeze."""
        st = self.state
        return bool(st.get("adapter_sha")) and file_hash(self.effective_adapter) == st["adapter_sha"]

    @property
    def config(self) -> dict:
        return tomllib.loads(self.effective_adapter.read_text())

    def env(self) -> dict:
        """Змінні середовища для контейнера. Значення RANDOM_KEY означає «свіжий випадковий ключ на кожен
        запуск»: ключі шифрування не зберігаються ні в адаптері, ні в git, ні в журналах."""
        out = {}
        for k, v in self.config.get("env", {}).items():
            if v == RANDOM_KEY:
                v = "base64:" + base64.b64encode(os.urandom(32)).decode()
            out[k] = v
        return out

    @property
    def project(self) -> Path:
        return (HOME / self.config["path"]).resolve()

    def ticket_unchanged(self) -> bool:
        st = self.state
        return "ticket_sha" in st and self.ticket.exists() and file_hash(self.ticket) == st["ticket_sha"]


def docker_run(name: str, work: Path, out: Path | None, cmd: str, *, network: bool,
               env: dict, holdout: Path | None = None, timeout: int = GATE_TIMEOUT_S):
    """Одноразовий контейнер з мінімальними правами. Повертає (код, лог)."""
    args = [
        "docker", "run", "--rm", "--name", name,
        "-u", f"{os.getuid()}:{os.getgid()}",
        "--network", "bridge" if network else "none",
        "--memory", "1g", "--cpus", "2", "--pids-limit", "256",
        "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
        "--read-only", "--tmpfs", "/tmp:rw,exec,size=256m",
        "-v", f"{work}:/work",          # знімок кандидата — тимчасова копія, знищується після перевірки
    ]
    if out is not None:
        args += ["-v", f"{out}:/out"]   # сюди ворота кладуть JUnit-звіти
    if network:  # мережа лише для встановлення залежностей; кеш, щоб не качати щоразу
        args += ["-v", f"{COMPOSER_CACHE}:/cache/composer"]
    if holdout is not None:
        args += ["-v", f"{holdout}:/holdout:ro"]  # holdout потрапляє ЛИШЕ в checker і лише для читання
    for k, v in env.items():
        args += ["-e", f"{k}={v}"]
    args += [CHECKER_IMAGE, "sh", "-c", cmd]
    try:
        res = subprocess.run(args, capture_output=True, text=True, timeout=timeout)
        return res.returncode, res.stdout + res.stderr
    except subprocess.TimeoutExpired as e:
        subprocess.run(["docker", "kill", name], capture_output=True)
        return "timeout", f"{e.stdout or ''}{e.stderr or ''}\n[factory] тайм-аут {timeout} с"


# ───────────────────────── агенти ─────────────────────────

def secret_values() -> list[str]:
    """Значення секретів — лише щоб вирізати їх із журналів."""
    if not SECRETS.exists():
        return []
    return [line.split("=", 1)[1].strip() for line in SECRETS.read_text().splitlines()
            if "=" in line and not line.lstrip().startswith("#") and line.split("=", 1)[1].strip()]


def redact(text: str, secrets: list[str]) -> str:
    for s in secrets:
        text = text.replace(s, "[REDACTED]")
    return re.sub(r"sk-ant-[A-Za-z0-9_\-]{8,}", "[REDACTED]", text)


# Помилки самого PHP (виклик методу на масиві, неправильний тип, синтаксис) означають, що зламаний
# ТЕСТ, а не що функції ще немає. Легітимне падіння на базі — провалена перевірка або виняток
# застосунку (немає маршруту, немає таблиці).
BROKEN_TEST_ERRORS = {"Error", "TypeError", "ArgumentCountError", "ParseError", "ValueError",
                      "ArithmeticError", "DivisionByZeroError", "BadMethodCallException"}


def failing_report(xml_path: Path) -> tuple[int, list[str], list[str]]:
    """(кількість тестів, ті, що ПРОЙШЛИ, ті, що ЗЛАМАНІ) — для перевірки «тести червоні на базі»."""
    if not xml_path.exists():
        return 0, [], []
    root = ET.parse(xml_path).getroot()
    cases = list(root.iter("testcase"))
    label = lambda c: f"{c.get('class', '').split(chr(92))[-1]}::{c.get('name')}"
    passed = [label(c) for c in cases if not any(ch.tag in ("failure", "error", "skipped") for ch in c)]
    broken = [f"{label(c)} ({ch.get('type')})" for c in cases for ch in c
              if ch.tag == "error" and (ch.get("type") or "").split(chr(92))[-1] in BROKEN_TEST_ERRORS]
    return len(cases), passed, broken


def make_snapshot(t: Task, sha: str, label: str) -> Path:
    """Одноразова копія конкретного commit з установленими залежностями (код не виконується під час install)."""
    work = Path(tempfile.mkdtemp(prefix=f"factory-{t.id}-{label}-"))
    archive = subprocess.run(["git", "-C", str(t.project), "archive", sha], capture_output=True)
    subprocess.run(["tar", "-x", "-C", str(work)], input=archive.stdout, check=True)
    COMPOSER_CACHE.mkdir(parents=True, exist_ok=True)
    code, log = docker_run(f"factory-{t.id}-{label}-install", work, None, t.config["install"]["cmd"],
                           network=True, env={}, timeout=INSTALL_TIMEOUT_S)
    if code != 0:
        shutil.rmtree(work, ignore_errors=True)
        die(f"не вдалося встановити залежності:\n{log[-2000:]}", 4)
    return work


def classify_cases(xml_path: Path) -> list[tuple[str, str]]:
    """Для відтворень рев'юера: confirmed (тест падає на коді), not_reproduced (проходить), broken (помилка PHP)."""
    if not xml_path.exists():
        return []
    result = []
    for c in ET.parse(xml_path).getroot().iter("testcase"):
        label = f"{c.get('class', '').split(chr(92))[-1]}::{c.get('name')}"
        bad = [ch for ch in c if ch.tag in ("failure", "error")]
        if not bad:
            result.append((label, "not_reproduced"))
        elif any(ch.tag == "error" and (ch.get("type") or "").split(chr(92))[-1] in BROKEN_TEST_ERRORS
                 for ch in bad):
            result.append((label, "broken"))
        else:
            result.append((label, "confirmed"))
    return result
