# Відео на 1–3 хвилини

Усі команди з кореня репозиторію, після погодження контрольного пакета. Мережа, модель і Docker не потрібні.

1. **Задача.** `cat booking-factory/pack/target/task.md` — правила R1–R9 і S1–S5 зафіксовано до запуску.
2. **Відмова й приймання.** `node booking-factory/factory.mjs demo` — дефектна версія `REJECTED COUNTEREXAMPLE` на H04 при 4/4 відкритих; виправлена `ACCEPTED` 24/24; дайджест `control` однаковий.
3. **Межі механізмів.** `node booking-factory/factory.mjs drills` — у кожному рядку очікуваний і отриманий код збігаються; D03 (слова «done» нічого не змінюють), D10 (`ACCESS_DENIED`), D41a–c (без механізму дефект проходить).
4. **Робочий результат.** `node --input-type=module -e "import {decideBooking} from './booking-factory/pack/versions/fixed/booking.mjs'; console.log(decideBooking({roomId:'R1',start:'2026-03-02T09:00Z',end:'2026-03-02T12:00Z'},[{id:'B-1',roomId:'R1',start:'2026-03-02T10:00Z',end:'2026-03-02T11:00Z'}]))"` — запит, що охоплює наявне бронювання, дістає `OVERLAP` і `B-1`.
5. **Ціна.** `node booking-factory/factory.mjs price` — без прийнятої платної спроби число не друкується, лише причина.
6. **Самооцінка.** Відкрити `factory-assessment.md` — кожна двійка названа дрилом, здебільшого разом із кодом відмови.
