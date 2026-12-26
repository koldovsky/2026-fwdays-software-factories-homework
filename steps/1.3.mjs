const filled = value => typeof value === 'string' && value.trim().length > 0;
const nonEmptyStrings = value => Array.isArray(value) && value.length > 0 && value.every(filled);

// Це перевірка політики на синтетичних звітах. Вона не запускає розрахунок
// і не виконує відкат; фактичний diff, тести та SHA перевіряються окремо.
export const good = {
  kind: 'copy',
  reviewer: 'людина',
  plan: ['Змінити напис кнопки', 'Переглянути diff'],
  rehearsal: null,
  rollback: [],
};

export const bad = {
  kind: 'formula',
  reviewer: 'людина',
  plan: ['Змінити місячний розрахунок', 'Прогнати контрольні приклади'],
  rehearsal: { total: 4, passed: 4, errors: 0 },
  rollback: [],
};

export function check(job, data) {
  const missing = [];
  if (!filled(data?.reviewer)) missing.push('перегляд людиною');

  if (data?.kind === 'formula') {
    if (!nonEmptyStrings(data.plan)) missing.push('план зміни');
    const rehearsal = data.rehearsal;
    if (!(Number.isSafeInteger(rehearsal?.total) && rehearsal.total > 0 &&
          rehearsal.passed === rehearsal.total && rehearsal.errors === 0)) {
      missing.push('успішна числова репетиція');
    }
    if (!nonEmptyStrings(data.rollback)) missing.push('план відкату');
  } else if (data?.kind === 'copy') {
    if (!nonEmptyStrings(data.plan)) missing.push('короткий план');
  } else {
    missing.push('відомий рівень ризику');
  }

  return {
    ok: missing.length === 0,
    reason: `${job?.id ?? 'без ID'} · ${data?.kind ?? 'невідомий тип'}, невиконаних умов ${missing.length} — ${missing.join(', ') || 'вимоги рівня ризику виконано'}`,
  };
}
