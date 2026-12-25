#!/usr/bin/env bash
# Silent guided tour for the screen recording: captions + commands, Enter between steps.
# Start the screen recording first, then run:  bash acme-forms/scripts/video-tour.sh [run-id]
# Timecodes (seconds since the script started) go to acme-forms/video-timecodes.txt.
set -uo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
ENGINE="$(cd "$HERE/../project-factory-next" && pwd)"
DIGEST=f80faafe3df56821a6bb2b5aa3235f051cd9be691e00fd4d0a1d268fa1259598
RUN_ID="${1:-video-agent-1}"
DASH=http://127.0.0.1:4317
FORM=http://127.0.0.1:8081
LOG="$HERE/video-timecodes.txt"
START=$(date +%s)
: > "$LOG"

B=$'\033[1m'; D=$'\033[2m'; G=$'\033[32m'; R=$'\033[31m'; C=$'\033[36m'; Y=$'\033[33m'; N=$'\033[0m'
stamp() { local s=$(( $(date +%s) - START )); printf '%02d:%02d' $((s/60)) $((s%60)); }
step() { # $1 number, $2 title, rest: caption lines
  local n="$1" t="$2"; shift 2
  local ts; ts=$(stamp)
  printf '%s  %s. %s\n' "$ts" "$n" "$t" >> "$LOG"
  clear
  printf '\n%s[%s]  КРОК %s · %s%s\n\n' "$B$C" "$ts" "$n" "$t" "$N"
  for l in "$@"; do printf '  %s\n' "$l"; done
  echo
}
pause() { printf '\n%s  ⏎ Enter — далі%s' "$D" "$N"; read -r _; }
show() { printf '%s$ %s%s\n' "$D" "$*" "$N"; }

step 0 "Acme Forms · програмна фабрика" \
  "${B}Задача:${N} агент збирає форму оплати карткою ${B}з готових компонентів Acme UI${N}," \
  "а незалежна запечатана перевірка вирішує, приймати результат чи ні." \
  "" \
  "Рушій: project-factory-next · Монітор: Factory Control Room (тільки читання)"
pause

step 1 "Бібліотека компонентів Acme UI" \
  "Готові компоненти. Агент не має права їх змінювати чи малювати свої — лише розставити."
show "acme-ui/registry.json"
node -e '
  const r=require(process.argv[1]);
  console.log(`  ${r.library} ${r.version}\n`);
  for (const c of r.components) console.log(`  • ${c.name.padEnd(14)} ${c.classes.join(" ")}`);
  console.log("\n  Власний CSS агента — тільки розкладка: " + r.layoutPolicy.allowedProperties.slice(0,8).join(", ") + ", …");
' "$HERE/acme-ui/registry.json"
pause

step 2 "Затверджений дизайн (Figma Community, CC BY)" \
  "Відкриваю еталон у Preview. Візуальна перевірка порівнює з ним результат піксель у піксель."
open -a Preview "$HERE/candidate/design-inputs/payment-card.png" 2>/dev/null || true
pause

step 3 "Вимоги зафіксовані ДО запуску" \
  "Кожна вимога прив'язана до перевірки (control/task.json)."
node -e '
  const t=require(process.argv[1]);
  for (const r of t.requirements) console.log(`  ${r.id.padEnd(3)} → ${r.checkIds.join(", ").padEnd(22)} ${r.description.slice(0,88)}${r.description.length>88?"…":""}`);
  console.log("\n  Порядок перевірок (від дешевої до дорогої): " + t.checks.map(c=>c.id).join(" → "));
  console.log(`  Межі: спроб ${t.budget.maxAttempts}, тайм-аут ${Math.round(t.budget.agentTimeoutMs/60000)} хв, бюджет — прапорець --max-budget-usd`);
' "$HERE/control/task.json"
pause

step 4 "Перевірка ds-components: форма саме з Acme UI" \
  "  library-unchanged   — бібліотека байт-у-байт як затверджена" \
  "  layout-only-css     — у власному CSS лише властивості розкладки" \
  "  required-components — кнопка = acme-button, поля = acme-input, …" \
  "  known-classes       — жодних невідомих класів" \
  "" \
  "Оцінювачі лежать у control/ — агент їх не бачить і не може переписати."
pause

step 5 "Контроль запечатано" \
  "Будь-яка зміна вимог чи перевірок змінює digest — старий дозвіл втрачає силу."
show "cat POLICY_DIGEST.json && factory validate"
cat "$HERE/POLICY_DIGEST.json"
(cd "$ENGINE" && node bin/factory.mjs validate --control "$HERE/control")
pause

step 6 "Factory Control Room: запусків ще немає" \
  "Відкриваю дашборд. Джерело 1 порожнє — зараз там з'явиться запуск агента."
open "$DASH"
pause

step 7 "Робоча папка агента: коду немає" \
  "Агент отримає лише бібліотеку, токени, шрифт і дизайн."
show "ls candidate"
ls -1 "$HERE/candidate" | sed 's/^/  /'
pause

step 8 "Запуск агента (Claude Code)" \
  "Права: лише файлові інструменти у своїй папці, без shell і мережі." \
  "Ліміти: \$0.50 на спробу, 2 спроби, 15 хв. Trace записується." \
  "Поки агент працює — можна перемкнутись на дашборд (оновлюється сам)."
if [ -z "${CLAUDE_CODE_OAUTH_TOKEN:-}" ] && [ -z "${ANTHROPIC_API_KEY:-}" ]; then
  printf '\n  %sНемає CLAUDE_CODE_OAUTH_TOKEN у цьому терміналі. Зупини запис, зроби export і запусти знову.%s\n' "$R" "$N"; exit 1
fi
show "factory run --agent claude --max-budget-usd 0.50 --record-trace --run-id $RUN_ID"
OUT="$HERE/video-agent.stdout"
(cd "$ENGINE" && node bin/factory.mjs run --control "$HERE/control" --candidate "$HERE/candidate" --store "$HERE/runs" \
  --policy-digest "$DIGEST" --agent claude --max-budget-usd 0.50 --record-trace --serve . --run-id "$RUN_ID" > "$OUT" 2>&1) &
PID=$!; T0=$(date +%s)
while kill -0 "$PID" 2>/dev/null; do printf '\r  %sагент працює… %ss%s ' "$Y" $(( $(date +%s) - T0 )) "$N"; sleep 1; done
wait "$PID"; RC=$?; echo
if [ ! -f "$HERE/runs/$RUN_ID/run.json" ]; then tail -5 "$OUT"; else rm -f "$OUT"; fi
printf '%s  9. результат агента\n' "$(stamp)" >> "$LOG"
node -e '
  const fs=require("fs"), d=process.argv[1];
  if (!fs.existsSync(d+"/run.json")) { console.log("  запуск не створено — див. вивід вище"); process.exit(0); }
  const r=require(d+"/run.json"); let cost=0, turns=0, ms=0;
  for (let i=1;i<=r.attempt;i++) { const f=`${d}/attempt-${i}/builder.json`; if(!fs.existsSync(f)) continue;
    const l=JSON.parse(fs.readFileSync(f)).stdout.split("\n").filter(Boolean); try{ const x=JSON.parse(l.at(-1)); cost+=x.total_cost_usd||0; turns+=x.num_turns||0; ms+=x.duration_ms||0; }catch{} }
  const ok=r.state==="passed";
  console.log(`\n  ${ok?"\x1b[1;32mACCEPTED":"\x1b[1;31mREJECTED"}\x1b[0m   спроба ${r.attempt}   кандидат ${(r.candidateDigest||"-").slice(0,12)}   release authorized: ${r.releaseAuthorized}`);
  console.log(`  агент: ${(ms/1000).toFixed(0)} с, ${turns} ходів, $${cost.toFixed(2)} (усі спроби)\n`);
  const ev=`${d}/attempt-${r.attempt}/evidence.json`;
  if (fs.existsSync(ev)) for (const c of require(ev).checks) {
    console.log(`  ${c.status==="passed"?"✓":"✗"} ${c.id.padEnd(14)} ${c.status}`);
    for (const x of c.cases||[]) if (x.status!=="passed") console.log(`      ✗ ${x.id}: ${JSON.stringify(x.details).slice(0,110)}`);
  }
  if (ok) console.log("\n  Контролер прийняв зміну, але реліз НЕ дозволено автоматично — рішення за людиною.");
' "$HERE/runs/$RUN_ID"
pause

step 10 "Результат у браузері" \
  "1) Натисни Continue на порожній формі — помилки біля кожного поля." \
  "2) Заповни: Test User · 4242 4242 4242 4242 · майбутній місяць/рік · 123 → Continue" \
  "   → «Payment accepted (demo)». Нічого не надсилається в мережу."
open "$FORM"
pause

step 11 "Два рішення за однаковими правилами" \
  "Беру код агента і роблю з нього дві зламані копії:" \
  "  A — кнопка-двійник .btn замість acme-button (виглядає так само!)" \
  "  B — «підправлена» бібліотека: кнопка 48 → 52px" \
  "Усі три варіанти — на тій самій печатці ${DIGEST:0:8}."
bash "$HERE/scripts/demo.sh"
pause

step 12 "Factory Control Room: що змінилось" \
  "Джерело 1: video-agent (PASS) і дві очікувані відмови demo-*." \
  "Відкрий запуск агента: перевірки, вартість, trace, release authorized: false." \
  "Джерело 2: калібрування до агента — 6 відомих варіантів, кожен зламаний падає на своєму шарі."
open "$DASH"
pause

step 13 "Підсумок" \
  "${G}✓${N} вимоги й перевірки запечатані до запуску" \
  "${G}✓${N} агент зібрав форму з Acme UI → ACCEPTED" \
  "${R}✗${N} кнопка-двійник і правка бібліотеки → REJECTED тією ж перевіркою" \
  "${Y}!${N} ACCEPTED ≠ реліз: дозвіл на реліз дає людина"
printf '\n%sТаймкоди: %s%s\n' "$D" "$LOG" "$N"
