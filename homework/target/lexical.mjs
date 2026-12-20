export function order(shown, sortMode) {
  const sorted = sortMode === 0 ? shown : shown.map((file, index) => ({ file, index })).sort((a, b) => {
    const sizeOrder = sortMode === 1
      ? String(a.file.attachment.size).localeCompare(String(b.file.attachment.size))
      : String(b.file.attachment.size).localeCompare(String(a.file.attachment.size));
    return sizeOrder || a.index - b.index;
  }).map(({ file }) => file);
  return sorted;
}
