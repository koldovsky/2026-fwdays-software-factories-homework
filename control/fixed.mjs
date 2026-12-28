export function parse(line) {
  const fields = [];
  let field = '';
  let opened = 0;
  for (let index = 0; index < line.length; index++) {
    const char = line[index];
    if (char === '"' && opened && line[index + 1] === '"') {
      field += '"';
      index++;
    } else if (char === '"') {
      opened = opened ? 0 : index + 1;
    } else if (char === ',' && !opened) {
      fields.push(field);
      field = '';
    } else {
      field += char;
    }
  }
  if (opened) throw new SyntaxError(`Незакриті лапки: позиція ${opened}`);
  return [...fields, field];
}
