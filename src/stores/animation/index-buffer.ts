/**
 * Index buffer management for animation cels.
 *
 * Index buffers map each pixel to a palette index, enabling:
 * - Palette color changes to update all pixels using that color
 * - Efficient storage (1 byte per pixel vs 4 for RGBA)
 * - Color remapping when palette order changes
 */

import type { Cel } from '../../types/animation';
import {
  createIndexBuffer,
  rebuildCanvasFromIndices,
  buildIndexBufferFromCanvas,
  type IndexedColorPalette,
} from '../../utils/indexed-color';
import { getCanvasSize } from '../store-refs';
import { getCelKey } from './types';

type GetCanvasSize = () => { width: number; height: number };

export interface PaletteColorSource extends IndexedColorPalette {
  colors: { value: string[] };
}

export interface PaletteIndexUsage {
  paletteIndex: number;
  pixelCount: number;
  celCount: number;
  frameIds: string[];
  celKeys: string[];
}

/**
 * Get the index buffer for a cel. Returns undefined if cel doesn't exist.
 */
export function getCelIndexBuffer(
  cels: Map<string, Cel>,
  layerId: string,
  frameId: string
): Uint8Array | undefined {
  const key = getCelKey(layerId, frameId);
  return cels.get(key)?.indexBuffer;
}

/**
 * Ensure a cel has an index buffer. Creates one if missing.
 * Returns the updated cels map and the index buffer.
 */
export function ensureCelIndexBuffer(
  cels: Map<string, Cel>,
  layerId: string,
  frameId: string,
  syncLayerCanvases: () => void,
  palette: PaletteColorSource,
  readCanvasSize: GetCanvasSize = getCanvasSize
): { cels: Map<string, Cel>; indexBuffer: Uint8Array } {
  const key = getCelKey(layerId, frameId);
  const cel = cels.get(key);

  if (!cel) {
    // Create the cel first via sync, then recurse
    syncLayerCanvases();
    // Return empty result - caller should retry after sync
    const { width, height } = readCanvasSize();
    return { cels, indexBuffer: createIndexBuffer(width, height) };
  }

  // If cel already has an index buffer, return it
  if (cel.indexBuffer) {
    return { cels, indexBuffer: cel.indexBuffer };
  }

  // Create index buffer - either empty or built from existing canvas content
  const width = cel.canvas.width;
  const height = cel.canvas.height;
  let indexBuffer: Uint8Array;

  // Check if canvas has any content (for migration from non-indexed projects)
  const ctx = cel.canvas.getContext('2d', { willReadFrequently: true });
  if (ctx) {
    const imageData = ctx.getImageData(0, 0, width, height);
    const hasContent = imageData.data.some((v, i) => i % 4 === 3 && v > 0);

    if (hasContent) {
      indexBuffer = buildIndexBufferFromCanvas(cel.canvas, palette, true);
    } else {
      indexBuffer = createIndexBuffer(width, height);
    }
  } else {
    indexBuffer = createIndexBuffer(width, height);
  }

  // Update cel with the new index buffer
  const newCels = new Map(cels);
  newCels.set(key, { ...cel, indexBuffer });

  return { cels: newCels, indexBuffer };
}

/**
 * Update a cel's index buffer and rebuild its canvas.
 */
export function updateCelIndexBuffer(
  cels: Map<string, Cel>,
  layerId: string,
  frameId: string,
  indexBuffer: Uint8Array,
  palette: string[]
): Map<string, Cel> {
  const key = getCelKey(layerId, frameId);
  const cel = cels.get(key);
  if (!cel) return cels;

  const newCels = new Map(cels);
  newCels.set(key, { ...cel, indexBuffer });

  // Rebuild canvas from index buffer
  rebuildCanvasFromIndices(cel.canvas, indexBuffer, palette);

  return newCels;
}

/**
 * Rebuild all cel canvases from their index buffers.
 * Called when palette colors change.
 */
export function rebuildAllCelCanvases(cels: Map<string, Cel>, palette: string[]): void {
  for (const [_key, cel] of cels) {
    // Skip cels without index buffers (empty/linked cels sharing transparent canvas)
    if (!cel.indexBuffer) continue;
    // Skip text cels (they don't use indexed colors)
    if (cel.textCelData) continue;
    // Rebuild canvas from index buffer
    rebuildCanvasFromIndices(cel.canvas, cel.indexBuffer, palette);
  }
}

/**
 * Rebuild all cel index buffers from their canvas content.
 * Called after loading with a different palette.
 */
export function rebuildAllIndexBuffers(
  cels: Map<string, Cel>,
  palette: PaletteColorSource,
  addMissingColors = false,
  options: { preserveUnindexed?: boolean } = {},
): Map<string, Cel> {
  const newCels = new Map(cels);
  const rebuiltBuffers = new Map<HTMLCanvasElement, Uint8Array>();
  let changed = false;

  for (const [key, cel] of newCels) {
    if (!cel.canvas) continue;
    if (cel.textCelData) continue;

    let newIndexBuffer = rebuiltBuffers.get(cel.canvas);
    if (!newIndexBuffer) {
      newIndexBuffer = rebuildCelIndexBuffer(cel, palette, addMissingColors);
      rebuiltBuffers.set(cel.canvas, newIndexBuffer);
    }

    if (options.preserveUnindexed && !cel.indexBuffer) continue;

    if (cel.indexBuffer !== newIndexBuffer) {
      newCels.set(key, { ...cel, indexBuffer: newIndexBuffer });
      changed = true;
    }
  }

  return changed ? newCels : cels;
}

function rebuildCelIndexBuffer(
  cel: Cel,
  palette: PaletteColorSource,
  addMissingColors: boolean,
): Uint8Array {
  const rebuilt = buildIndexBufferFromCanvas(cel.canvas, palette, addMissingColors);
  if (cel.indexBuffer?.length !== rebuilt.length) return rebuilt;
  cel.indexBuffer.set(rebuilt);
  return cel.indexBuffer;
}

/**
 * Report where a palette index is used in cel index buffers.
 */
export function scanPaletteIndexUsage(
  cels: Map<string, Cel>,
  paletteIndex: number
): PaletteIndexUsage {
  const frameIds = new Set<string>();
  const celKeys: string[] = [];
  let pixelCount = 0;

  for (const [key, cel] of cels) {
    if (!cel.indexBuffer) continue;
    if (cel.textCelData) continue;

    let celPixelCount = 0;
    for (const index of cel.indexBuffer) {
      if (index === paletteIndex) {
        celPixelCount++;
      }
    }

    if (celPixelCount === 0) continue;

    pixelCount += celPixelCount;
    frameIds.add(cel.frameId);
    celKeys.push(key);
  }

  return {
    paletteIndex,
    pixelCount,
    celCount: celKeys.length,
    frameIds: [...frameIds],
    celKeys,
  };
}

export function remapPaletteIndexAfterDelete(
  cels: Map<string, Cel>,
  removedIndex: number,
  replacementIndex: number,
  oldPaletteSize: number
): Map<string, Cel> {
  const newCels = new Map(cels);
  const safeReplacement = Math.max(
    0,
    Math.min(replacementIndex, oldPaletteSize - 1)
  );

  for (const [key, cel] of cels) {
    if (!cel.indexBuffer) continue;
    if (cel.textCelData) continue;

    const nextBuffer = new Uint8Array(cel.indexBuffer);
    let changed = false;

    for (let i = 0; i < nextBuffer.length; i++) {
      const currentIndex = nextBuffer[i];
      const nextIndex = getIndexAfterPaletteDelete(
        currentIndex,
        removedIndex,
        safeReplacement,
        oldPaletteSize
      );

      if (nextIndex === currentIndex) continue;

      nextBuffer[i] = nextIndex;
      changed = true;
    }

    if (changed) {
      newCels.set(key, { ...cel, indexBuffer: nextBuffer });
    }
  }

  return newCels;
}

function getIndexAfterPaletteDelete(
  currentIndex: number,
  removedIndex: number,
  replacementIndex: number,
  oldPaletteSize: number
): number {
  if (currentIndex === 0) return 0;
  if (currentIndex > oldPaletteSize) return 0;
  if (currentIndex === removedIndex) return replacementIndex;
  if (currentIndex > removedIndex) return currentIndex - 1;
  return currentIndex;
}

/**
 * Scan all index buffers and return the set of colors actually used.
 */
export function scanUsedColors(
  cels: Map<string, Cel>,
  palette: PaletteColorSource
): Set<string> {
  const usedColors = new Set<string>();

  for (const [_key, cel] of cels) {
    if (!cel.indexBuffer) continue;
    if (cel.textCelData) continue;

    const buffer = cel.indexBuffer;
    for (let i = 0; i < buffer.length; i++) {
      const paletteIndex = buffer[i];
      if (paletteIndex === 0) continue; // Skip transparent

      const color = palette.getColorByIndex(paletteIndex);
      if (color) {
        usedColors.add(color.toLowerCase());
      }
    }
  }

  return usedColors;
}

function pixelToHex(data: Uint8ClampedArray, index: number): string {
  const r = data[index];
  const g = data[index + 1];
  const b = data[index + 2];

  return '#' +
    r.toString(16).padStart(2, '0') +
    g.toString(16).padStart(2, '0') +
    b.toString(16).padStart(2, '0');
}

export function addCanvasRgbColors(canvas: HTMLCanvasElement, colors: Set<number>): void {
  const context = canvas.getContext('2d');
  if (!context) return;
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
  for (let offset = 0; offset < pixels.length; offset += 4) {
    if (pixels[offset + 3] !== 0) {
      colors.add((pixels[offset] << 16) | (pixels[offset + 1] << 8) | pixels[offset + 2]);
    }
  }
}

function addOpaqueCanvasColors(canvas: HTMLCanvasElement, usedColors: Set<string>): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  let index = 0;

  while (index < data.length) {
    if (data[index + 3] !== 0) {
      usedColors.add(pixelToHex(data, index).toLowerCase());
    }
    index += 4;
  }
}

/**
 * Scan actual canvas pixels to get colors used.
 * Works correctly even when palette has changed since drawing was made.
 */
export function scanUsedColorsFromCanvas(cels: Map<string, Cel>): Set<string> {
  const usedColors = new Set<string>();

  for (const [_key, cel] of cels) {
    if (!cel.canvas) continue;
    if (cel.textCelData) continue;

    addOpaqueCanvasColors(cel.canvas, usedColors);
  }

  return usedColors;
}
