import { getTask, changeTask } from '../../tasks/manager.mjs';
import { context, nextControl, sealFiles } from '../../verification/control.mjs';
import { ensure } from '../../verification/gates.mjs';
import { baselineBinding, compile, validateFiles } from './files-control.mjs';
import { withRole } from './planning.mjs';

function instructions() {
  return 'Запропонуй два різні масиви розмірів для AC-002. Перевірки циклу, клавіатури, '
    + 'фільтрів та порожнього стану додає контролер. Кожен масив містить 4–8 цілих чисел від 1 до 65536 байтів, '
    + 'щонайменше три різні значення, обов’язково повтор та пару, для якої порядок десяткових рядків '
    + 'відрізняється від числового. Не використовуй дані з прикладів плану. '
    + 'Внутрішній JSON має лише ключі open і hidden, значення кожного є масивом чисел. Без пояснень.';
}

export function prepareFiles(id, revision) {
  const { state, notice } = getTask(id);
  ensure(!notice && state.status === 'PREPARING_CHECKS' && revision === state.revision,
    'Перевірте стан PREPARING_CHECKS і ревізію.');
  const { binding, criteria } = context(id, state);
  const base = baselineBinding(binding);
  return withRole(id, revision, 'qa-before', instructions, ({ response, execution, usage, report }) => {
    ensure(report.id === base.id, 'Змінився базовий звіт.');
    const { parent, version } = nextControl(id, state);
    const files = compile(binding, criteria, version, base, response);
    validateFiles(files, binding, criteria, version, baselineBinding(binding));
    const anchor = sealFiles(parent, version, files);
    if (version > 1) return 'Потрібне окреме погодження Control v' + version + ' · SHA-256 ' + anchor.sha256;
    const event = changeTask(id, 'seal', revision, { anchor, explicit: false, execution, usage });
    return id + ' · ' + event.to + ' · ревізія ' + event.revision + ' · ' + event.reason + ' · ' + anchor.sha256;
  });
}
