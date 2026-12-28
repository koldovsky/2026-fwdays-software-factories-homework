export function chunk(text, size, overlap) {
  if (!Number.isInteger(size) || size < 1) {
    throw new RangeError('size must be an integer >= 1');
  }
  if (!Number.isInteger(overlap) || overlap < 0 || overlap >= size) {
    throw new RangeError('overlap must be an integer >= 0 and < size');
  }

  // Array.from splits by Unicode code points, so surrogate pairs stay intact.
  const chars = Array.from(text);
  const chunks = [];
  for (let start = 0; start < chars.length; start += size - overlap) {
    chunks.push(chars.slice(start, start + size).join(''));
    if (start + size >= chars.length) break;
  }
  return chunks;
}
