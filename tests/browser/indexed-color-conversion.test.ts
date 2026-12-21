import { afterEach, expect, it, vi } from 'vitest';
import { rebuildCanvasFromIndices } from '../../src/utils/indexed-color';
import { scanUsedColorsFromCanvas } from '../../src/stores/animation/index-buffer';
import { createProjectContext } from '../../src/stores/project-context';
import type { Cel } from '../../src/types/animation';

afterEach(() => vi.restoreAllMocks());

function canvasWithPixels(pixels: number[]): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = pixels.length / 4;
  canvas.height = 1;
  canvas
    .getContext('2d')!
    .putImageData(new ImageData(new Uint8ClampedArray(pixels), canvas.width, 1), 0, 0);
  return canvas;
}

function cel(canvas: HTMLCanvasElement, id: string): Cel {
  return { id, layerId: 'layer', frameId: id, canvas };
}

it('reuses palette parsing while preserving partial alpha, invalid indices and buffers', () => {
  const canvas = canvasWithPixels([255, 0, 0, 128, 255, 0, 0, 255, 0, 0, 0, 0, 0, 0, 0, 0]);
  const indices = new Uint8Array([1, 1, 0, 9]);
  const readColor = vi.fn(() => '#ff0000');
  const palette = ['#ff0000'];
  Object.defineProperty(palette, '0', { get: readColor });
  rebuildCanvasFromIndices(canvas, indices, palette);
  expect([...canvas.getContext('2d')!.getImageData(0, 0, 4, 1).data]).toEqual([
    255, 0, 0, 128, 255, 0, 0, 255, 0, 0, 0, 0, 0, 0, 0, 0,
  ]);
  expect([...indices]).toEqual([1, 1, 0, 9]);
  expect(readColor).toHaveBeenCalledTimes(1);
  rebuildCanvasFromIndices(canvas, indices, ['#00ff00']);
  expect([...canvas.getContext('2d')!.getImageData(0, 0, 1, 1).data]).toEqual([0, 255, 0, 128]);
});

it('scans actual nontransparent RGB once per shared canvas and converts distinct colors only', () => {
  const canvas = canvasWithPixels([255, 0, 0, 255, 255, 0, 0, 128, 0, 0, 0, 0, 0, 255, 0, 255]);
  const read = vi.spyOn(canvas.getContext('2d')!, 'getImageData');
  const convert = vi.spyOn(Number.prototype, 'toString');
  const cels = new Map([
    ['a', cel(canvas, 'a')],
    ['b', cel(canvas, 'b')],
  ]);
  cels.get('a')!.indexBuffer = new Uint8Array([2, 2, 2, 2]);
  const colors = scanUsedColorsFromCanvas(cels);
  const conversions = convert.mock.calls.filter(([radix]) => radix === 16).length;
  convert.mockRestore();
  expect(colors).toEqual(new Set(['#ff0000', '#00ff00']));
  expect(read).toHaveBeenCalledTimes(1);
  expect(conversions).toBe(2);
  expect(scanUsedColorsFromCanvas(new Map())).toEqual(new Set());
});

it('keeps project usage isolated and does not publish a failed partial scan', () => {
  const target = createProjectContext();
  const other = createProjectContext();
  const first = canvasWithPixels([255, 0, 0, 255]);
  const broken = canvasWithPixels([0, 255, 0, 255]);
  vi.spyOn(broken.getContext('2d')!, 'getImageData').mockImplementation(() => {
    throw new Error('read failed');
  });
  try {
    other.animation.cels.value = new Map([['a', cel(first, 'a')]]);
    other.palette.refreshUsedColors();
    target.palette.usedColors.value = new Set(['#0000ff']);
    target.animation.cels.value = new Map([
      ['a', cel(first, 'a')],
      ['b', cel(broken, 'b')],
    ]);
    expect(() => target.palette.refreshUsedColors()).toThrow('read failed');
    expect(target.palette.usedColors.value).toEqual(new Set(['#0000ff']));
    expect(other.palette.usedColors.value).toEqual(new Set(['#ff0000']));
  } finally {
    target.dispose();
    other.dispose();
  }
});
