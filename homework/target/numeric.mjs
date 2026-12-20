export function order(shown, sortMode) {
  const sorted = sortMode === 0 ? shown : shown.map((file, index) => ({ file, index })).sort((a, b) => {
    const sizeOrder = sortMode === 1
      ? a.file.attachment.size - b.file.attachment.size
      : b.file.attachment.size - a.file.attachment.size;
    return sizeOrder || a.index - b.index;
  }).map(({ file }) => file);
  return sorted;
}
