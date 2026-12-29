export function parse(line) {
  return line.match(/\p{L}\p{M}*(?:[-'’]?\p{L}\p{M}*)*/gu) ?? [];
}
