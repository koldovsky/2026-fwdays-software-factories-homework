export type FileOrder = 'newest' | 'largest' | 'smallest';

/** Filtered input is newest first. Stable sort keeps that order for equal sizes. */
export function sortFiles<T extends { attachment: { size: number } }>(
  files: readonly T[],
  mode: FileOrder = 'newest',
): T[] {
  if (mode === 'newest') return [...files];
  const sign = mode === 'largest' ? -1 : 1;
  return [...files].sort((a, b) => sign * (a.attachment.size - b.attachment.size));
}
