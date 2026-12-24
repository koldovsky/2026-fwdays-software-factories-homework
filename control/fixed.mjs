function parse(line) {
  const fields = [];
  let field = '';
  let quoted = false;
  let closed = false;
  for (let index = 0; index < line.length; index++) {
    const char = line[index];
    if (closed && char !== ',') return null;
    if (char === '"' && quoted && line[index + 1] === '"') {
      field += '"';
      index++;
    } else if (char === '"') {
      closed = quoted;
      quoted = !quoted;
    } else if (char === ',' && !quoted) {
      fields.push(field);
      field = '';
      closed = false;
    } else {
      field += char;
    }
  }
  return quoted ? null : [...fields, field];
}

export function importOrders(text) {
  const accepted = new Map();
  const errors = [];
  for (const [index, row] of text.split(/\r?\n/).entries()) {
    if (index === 0 || row === '') continue;
    const line = index + 1;
    const fields = parse(row);
    if (fields?.length !== 3) {
      errors.push({ line, code: 'BAD_FORMAT' });
      continue;
    }
    const [id, address, count] = fields;
    const quantity = /^\d+$/.test(count) ? Number(count) : 0;
    if (/^ *$/.test(id) || /^ *$/.test(address) || quantity < 1 || !Number.isSafeInteger(quantity)) {
      errors.push({ line, code: 'BAD_DATA' });
      continue;
    }
    const first = accepted.get(id);
    if (!first) {
      accepted.set(id, { id, address, quantity });
    } else if (first.address !== address || first.quantity !== quantity) {
      errors.push({ line, code: 'CONFLICT' });
    }
  }
  return { orders: [...accepted.values()], errors };
}
