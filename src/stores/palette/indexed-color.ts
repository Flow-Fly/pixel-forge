/**
 * Indexed color management for palette-based pixel art.
 *
 * Manages the mapping between hex colors and palette indices.
 * Index 0 is reserved for transparent, palette colors start at index 1.
 */

import { MAX_PALETTE_SIZE } from './types';
import { normalizeHex, hexToRgb, rgbToHsl, hslDistance } from './color-utils';

/**
 * Build the color-to-index lookup map for the palette.
 */
export function buildColorMaps(mainColors: string[]): {
  colorToIndex: Map<string, number>;
} {
  const colorToIndex = new Map<string, number>();

  // Index 0 is reserved for transparent, so palette colors start at index 1
  mainColors.forEach((color, i) => {
    colorToIndex.set(normalizeHex(color), i + 1);
  });

  return { colorToIndex };
}

/**
 * Get the palette index for a color.
 * Returns 0 (transparent) if not found.
 */
export function getColorIndex(
  color: string,
  colorToIndex: Map<string, number>
): number {
  return colorToIndex.get(normalizeHex(color)) ?? 0;
}

/**
 * Check if a color is in the palette.
 */
export function isMainPaletteColor(
  color: string,
  colorToIndex: Map<string, number>
): boolean {
  return colorToIndex.has(normalizeHex(color));
}

/**
 * Find the closest existing color index for a given hex color.
 * Uses the same HSL distance as palette extraction.
 */
export function findClosestColorIndex(hex: string, colors: string[]): number {
  const rgb = hexToRgb(hex);
  if (!rgb) return 1; // Return first color if parse fails

  const targetHsl = rgbToHsl(rgb.r, rgb.g, rgb.b);

  let bestIndex = 1;
  let bestDistance = Infinity;

  for (let i = 0; i < colors.length; i++) {
    const existingRgb = hexToRgb(colors[i]);
    if (!existingRgb) continue;

    const existingHsl = rgbToHsl(existingRgb.r, existingRgb.g, existingRgb.b);
    const distance = hslDistance(targetHsl, existingHsl);

    if (distance < bestDistance) {
      bestDistance = distance;
      bestIndex = i + 1; // 1-based index
    }
  }

  return bestIndex;
}

/**
 * Get a color for a palette index (1-based).
 * Returns null for transparent (0) or invalid index.
 */
export function getColorByIndex(
  index: number,
  mainColors: string[]
): string | null {
  if (index === 0) return null; // Transparent

  const mainLength = mainColors.length;

  if (index >= 1 && index <= mainLength) {
    return mainColors[index - 1];
  }

  return null;
}

/** Local palette lookup for preparation that must not publish store changes. */
export function createLocalPaletteLookup(colors: string[], onColorAdded?: (color: string) => void) {
  const { colorToIndex } = buildColorMaps(colors);
  return {
    getColorIndex: (color: string) => getColorIndex(color, colorToIndex),
    getColorByIndex: (index: number) => getColorByIndex(index, colors),
    findClosestColorIndex: (color: string) => findClosestColorIndex(color, colors),
    getOrAddColor: (color: string) => {
      const existing = getColorIndex(color, colorToIndex);
      if (existing) return existing;
      if (colors.length >= MAX_PALETTE_SIZE) return findClosestColorIndex(color, colors);
      onColorAdded?.(color);
      colors.push(color);
      colorToIndex.set(color, colors.length);
      return colors.length;
    },
  };
}
