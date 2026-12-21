/** Preserve exact visible matches and dim other composite pixels in place. */
export function inspectPalettePixels(pixels: ImageData, color: string): number {
  const rgb = Number.parseInt(color.slice(1), 16);
  let count = 0;
  for (let offset = 0; offset < pixels.data.length; offset += 4) {
    const data = pixels.data;
    if (data[offset + 3] === 0) continue;
    if (
      data[offset] === rgb >> 16 &&
      data[offset + 1] === ((rgb >> 8) & 255) &&
      data[offset + 2] === (rgb & 255)
    ) {
      count++;
    } else {
      data[offset + 3] = Math.round(data[offset + 3] * 0.2);
    }
  }
  return count;
}
