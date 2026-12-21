#!/usr/bin/env python3
"""AI Factory — контролер.

Детермінований «суддя» фабрики. Не використовує LLM: рішення про перехід
між станами ухвалює код, а не повідомлення агента «готово».

Усе, що стосується задачі, живе у фабриці, а не в проєкті:
  projects/<name>/       adapter.toml (шлях, захищені файли, ворота), policy.toml (ризик), preview.toml
  tasks/<TASK>.md        тікет: мета + критерії приймання (AC-1, AC-2, ...)
  vault/<TASK>/          holdout-тести (не в git)
  runs/<TASK>/           стан, журнал, звіти (не в git)

Життєвий цикл:
  new      TASK --project NAME          створити задачу з тікета, зафіксувати базовий commit
  approve  TASK                         людина погоджує вимогу (фіксується хеш тікета)
  tests    TASK [--resume]              агент «Автор тестів» пише тести; фабрика перевіряє і заморожує
  freeze   TASK [REF]                   (вручну) перевірити покриття AC і зафіксувати хеші
  implement TASK [--resume]             агент «Виконавець»: спроби (макс. 3), кожна → незалежний check
  check    TASK [REF] [--cost USD]      незалежна перевірка кандидата (commit)
  review   TASK [REF --calibrate]       агент «Рев'юер» лише після ACCEPTED; --calibrate — сліпе калібрування
  release  TASK SHA                     людина дозволяє реліз саме цього SHA (злиття в main проєкту)
  preview  TASK [REF]                   показати застосунок commit на http://127.0.0.1:8000
  rollback-drill TASK                   репетиція відкату релізу на окремому клоні
  replay   TASK ROLE [--session N]      показати сесію агента як наживо (для відео)
  export   TASK                         докази для публікації в evidence/TASK (з перевіркою на витоки)
  status   TASK                         поточний стан і історія

Коди завершення check: 0 ACCEPTED, 1 REJECTED, 2 TAMPERED/помилка, 3 зупинено (STOP),
4 збій середовища (спроба не зараховується).
"""
import argparse

from aifactory.requirement import cmd_new, cmd_approve, cmd_freeze
from aifactory.gates import cmd_check
from aifactory.agents import cmd_replay
from aifactory.author import cmd_tests
from aifactory.implement import cmd_implement
from aifactory.review import cmd_review
from aifactory.release import cmd_release, cmd_preview, cmd_rollback_drill
from aifactory.evidence import cmd_export, cmd_status


def main() -> None:
    p = argparse.ArgumentParser(prog="factory.py", description="AI Factory — контролер")
    sub = p.add_subparsers(dest="cmd", required=True)

    s = sub.add_parser("new", help="створити задачу з тікета tasks/TASK.md")
    s.add_argument("task")
    s.add_argument("--project", required=True, help="ім'я теки проєкту в projects/")
    s.set_defaults(fn=cmd_new)

    s = sub.add_parser("approve", help="людина погоджує вимогу (тікет)")
    s.add_argument("task")
    s.set_defaults(fn=cmd_approve)

    s = sub.add_parser("freeze", help="перевірити покриття AC і заморозити тести")
    s.add_argument("task")
    s.add_argument("ref", nargs="?", default=None)
    s.add_argument("--reason", help="повторне заморожування: що змінено в оцінювачі і чому")
    s.set_defaults(fn=cmd_freeze)

    s = sub.add_parser("tests", help="роль «Автор тестів»: написати тести і заморозити їх")
    s.add_argument("task")
    s.add_argument("--resume", action="store_true", help="продовжити перервану сесію")
    s.set_defaults(fn=cmd_tests)

    s = sub.add_parser("implement", help="роль «Виконавець»: цикл спроб до ACCEPTED або ліміту")
    s.add_argument("task")
    s.add_argument("--resume", action="store_true", help="продовжити перервану сесію")
    s.set_defaults(fn=cmd_implement)

    s = sub.add_parser("review", help="роль «Рев'юер»: спробувати спростувати приймання")
    s.add_argument("task")
    s.add_argument("ref", nargs="?", default=None, help="commit для калібрування (разом з --calibrate)")
    s.add_argument("--calibrate", action="store_true", help="сліпе калібрування на commit з відомим дефектом")
    s.set_defaults(fn=cmd_review)

    s = sub.add_parser("release", help="людина дозволяє реліз конкретного SHA")
    s.add_argument("task")
    s.add_argument("sha")
    s.add_argument("--into", default="main", help="основна гілка проєкту (типово main)")
    s.set_defaults(fn=cmd_release)

    s = sub.add_parser("preview", help="запустити застосунок commit у браузері (localhost)")
    s.add_argument("task")
    s.add_argument("ref", nargs="?", default=None)
    s.add_argument("--port", type=int, default=None)
    s.set_defaults(fn=cmd_preview)

    s = sub.add_parser("rollback-drill", help="репетиція відкату релізу на окремому клоні")
    s.add_argument("task")
    s.set_defaults(fn=cmd_rollback_drill)

    s = sub.add_parser("replay", help="показати сесію агента як наживо (для відео)")
    s.add_argument("task")
    s.add_argument("role", choices=["test_author", "implementer", "reviewer"])
    s.add_argument("--session", type=int, default=None, help="номер сесії (типово остання)")
    s.add_argument("--delay", type=float, default=0.3, help="пауза між кроками, с")
    s.set_defaults(fn=cmd_replay)

    s = sub.add_parser("export", help="набір доказів для публікації (holdout і секрети замасковано)")
    s.add_argument("task")
    s.set_defaults(fn=cmd_export)

    s = sub.add_parser("check", help="перевірити кандидата")
    s.add_argument("task")
    s.add_argument("ref", nargs="?", default="HEAD")
    s.add_argument("--cost", type=float, default=None, help="фактична вартість спроби, USD")
    s.set_defaults(fn=cmd_check)

    s = sub.add_parser("status", help="стан задачі")
    s.add_argument("task")
    s.set_defaults(fn=cmd_status)

    a = p.parse_args()
    a.fn(a)


if __name__ == "__main__":
    main()
