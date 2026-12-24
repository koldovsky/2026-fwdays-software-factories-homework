// Returns the field values of one CSV line, or null if its quoting is malformed.
function splitFields(line) {
  const fields = [];
  let pos = 0;
  while (true) {
    let value = '';
    if (line[pos] === '"') {
      pos += 1;
      while (true) {
        const quote = line.indexOf('"', pos);
        if (quote === -1) return null;
        value += line.slice(pos, quote);
        pos = quote + 1;
        if (line[pos] !== '"') break;
        value += '"';
        pos += 1;
      }
      if (pos < line.length && line[pos] !== ',') return null;
    } else {
      const comma = line.indexOf(',', pos);
      const end = comma === -1 ? line.length : comma;
      value = line.slice(pos, end);
      pos = end;
    }
    fields.push(value);
    if (pos >= line.length) return fields;
    pos += 1;
  }
}

function parseQuantity(value) {
  if (!/^[0-9]+$/.test(value)) return null;
  const quantity = Number(value);
  return quantity >= 1 && quantity <= Number.MAX_SAFE_INTEGER ? quantity : null;
}

export function importOrders(text) {
  const orders = [];
  const errors = [];
  const accepted = new Map();
  const lines = text.split(/\r?\n/);

  // Index 0 is the header, so data starts at line 2.
  for (let index = 1; index < lines.length; index += 1) {
    if (lines[index] === '') continue;
    const line = index + 1;

    const fields = splitFields(lines[index]);
    if (fields === null || fields.length !== 3) {
      errors.push({ line, code: 'BAD_FORMAT' });
      continue;
    }

    const [id, address, rawQuantity] = fields;
    const quantity = parseQuantity(rawQuantity);
    if (id.trim() === '' || address.trim() === '' || quantity === null) {
      errors.push({ line, code: 'BAD_DATA' });
      continue;
    }

    const existing = accepted.get(id);
    if (existing === undefined) {
      const order = { id, address, quantity };
      accepted.set(id, order);
      orders.push(order);
    } else if (existing.address !== address || existing.quantity !== quantity) {
      errors.push({ line, code: 'CONFLICT' });
    }
  }

  return { orders, errors };
}
