export function parse(line) {
  return line.match(/\p{L}+/gu) ?? [];
}
