export const DIFFERENCE_COLORS = {
  added: [52, 211, 153, 255],
  removed: [251, 113, 133, 255],
  changed: [250, 204, 21, 255],
} as const;

export function compareFramePixels(previous: ImageData, current: ImageData) {
  const pixels = new ImageData(current.width, current.height);
  const counts = { added: 0, removed: 0, changed: 0 };
  for (let offset = 0; offset < current.data.length; offset += 4) {
    const before = previous.data;
    const after = current.data;
    if (before[offset + 3] === 0 && after[offset + 3] === 0) continue;
    if (
      before[offset] === after[offset] &&
      before[offset + 1] === after[offset + 1] &&
      before[offset + 2] === after[offset + 2] &&
      before[offset + 3] === after[offset + 3]
    )
      continue;
    const kind =
      before[offset + 3] === 0 ? 'added' : after[offset + 3] === 0 ? 'removed' : 'changed';
    counts[kind]++;
    pixels.data.set(DIFFERENCE_COLORS[kind], offset);
  }
  return { pixels, counts };
}
