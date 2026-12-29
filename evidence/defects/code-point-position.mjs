export function parse(line) {
  const fields = [];
  let pos = 0;

  while (true) {
    let value = '';

    if (line[pos] === '"') {
      const open = pos;
      pos += 1;
      while (true) {
        const quote = line.indexOf('"', pos);
        if (quote === -1) {
          throw new SyntaxError(`Незакриті лапки: позиція ${[...line.slice(0, open)].length + 1}`);
        }
        value += line.slice(pos, quote);
        pos = quote + 1;
        if (line[pos] !== '"') break;
        value += '"';
        pos += 1;
      }
    }

    const comma = line.indexOf(',', pos);
    const end = comma === -1 ? line.length : comma;
    fields.push(value + line.slice(pos, end));
    if (comma === -1) return fields;
    pos = comma + 1;
  }
}
