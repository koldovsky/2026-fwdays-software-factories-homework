const filled = value => typeof value === 'string' && value.trim().length >= 12;

export const good = {
  task: {
    goal: 'Показати прогноз балансу вкладу на десять років.',
    inputs: 'Початкова сума, відсоткова ставка з періодом, місячне поповнення.',
    rules: '120 місяців; поповнення додається до нарахування відсотків.',
    output: 'Таблиця з одним рядком за кожен рік: внески, відсотки, баланс.',
  },
};

export const bad = {
  task: { goal: 'Зроби нормальний калькулятор вкладу.' },
};

export function validateTaskText(text) {
  const section = heading => {
    const match = text.match(new RegExp(`^##\\s+${heading}\\s*\\n([\\s\\S]*?)(?=^##\\s|$(?![\\s\\S]))`, 'm'));
    return match?.[1]?.trim() || '';
  };
  return check(null, { task: {
    goal: section('Мета'), inputs: section('Вхідні дані'),
    rules: section('Розрахунок'), output: section('Результат'),
  } });
}

export function check(_job, data) {
  const task = data?.task || {};
  const fields = [
    ['мета', task.goal],
    ['вхідні дані', task.inputs],
    ['правила розрахунку', task.rules],
    ['видимий результат', task.output],
  ];
  const missing = fields.filter(([, value]) => !filled(value)).map(([name]) => name);
  return {
    ok: missing.length === 0,
    reason: missing.length
      ? `опис неповний — бракує: ${missing.join(', ')}`
      : 'опис достатній: визначені мета, входи, правила й результат',
  };
}
