// Контрольний дефект: публічні тести зелені, але короткий кінець тексту губиться (R2).
export function chunk(text, size, overlap) {
  if (!Number.isInteger(size) || size < 1 || !Number.isInteger(overlap) || overlap < 0 || overlap >= size) {
    throw new RangeError('invalid size or overlap');
  }
  const chars = Array.from(text);
  const chunks = [];
  for (let start = 0; start + size <= chars.length; start += size - overlap) {
    chunks.push(chars.slice(start, start + size).join(''));
  }
  return chunks;
}
