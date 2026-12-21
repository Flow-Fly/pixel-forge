import { describe, expect, it, vi } from 'vitest';
import { createProjectContext } from '../../src/stores/project-context';
import { canvasToPngBytes, loadImageDataToCanvas } from '../../src/utils/canvas-binary';

async function fixture(frameCount: number) {
  const context = createProjectContext();
  await context.project.newProject(2, 1);
  const canvas = document.createElement('canvas');
  canvas.width = 2;
  canvas.height = 1;
  const drawing = canvas.getContext('2d')!;
  drawing.putImageData(new ImageData(new Uint8ClampedArray([255, 0, 0, 128, 0, 0, 255, 255]), 2, 1), 0, 0);
  const data = await canvasToPngBytes(canvas);
  const file = await context.project.saveProject();
  file.palette = ['#00ff00', '#0000ff'];
  file.paletteEntries = file.palette.map((color, index) => ({ id: `palette-${index}`, color }));
  const layerId = file.layers[0].id;
  file.layers[0].data = new Uint8Array();
  file.frames = Array.from({ length: frameCount }, (_, order) => ({
    id: `frame-${order}`, order, duration: 100,
    cels: [{ id: `cel-${order}`, layerId, opacity: 100, data, indexData: [1, 2], linkedCelId: 'shared', linkType: 'hard' as const }],
  }));
  return { context, file };
}

describe('project hydration in Chromium', () => {
  it('preserves PNG alpha and stored indices, scans shared pixels once, and yields before success', async () => {
    const { context, file } = await fixture(1024);
    let timerRan = false;
    let renderRan = false;
    const timer = setTimeout(() => { timerRan = true; }, 0);
    const render = requestAnimationFrame(() => { renderRan = true; });
    const reads = vi.spyOn(CanvasRenderingContext2D.prototype, 'getImageData');
    try {
      await context.project.loadProject(file);
      expect(timerRan).toBe(true);
      expect(renderRan).toBe(true);
      expect(reads).toHaveBeenCalledTimes(1);
      const first = context.animation.cels.value.get(context.animation.getCelKey(file.layers[0].id, 'frame-0'))!;
      expect([...first.indexBuffer!]).toEqual([1, 2]);
      expect([...first.canvas.getContext('2d')!.getImageData(0, 0, 2, 1).data]).toEqual([255, 0, 0, 128, 0, 0, 255, 255]);
      expect([...context.palette.usedColors.value].sort()).toEqual(['#0000ff', '#ff0000']);
      expect(new Set([...context.animation.cels.value.values()].map(cel => cel.canvas)).size).toBe(1);
    } finally {
      reads.mockRestore();
      clearTimeout(timer);
      cancelAnimationFrame(render);
      context.dispose();
    }
  });

  it('rejects a disposed load without publishing its prepared state', async () => {
    const { context, file } = await fixture(128);
    const frames = context.animation.frames.value;
    const cels = context.animation.cels.value;
    const loading = context.project.loadProject(file);
    context.dispose();
    await expect(loading).rejects.toThrow('Project was disposed during load');
    expect(context.animation.frames.value).toBe(frames);
    expect(context.animation.cels.value).toBe(cels);
  });

  it('settles corrupt decodes, revokes every URL, and leaves the outgoing project intact', async () => {
    const { context, file } = await fixture(32);
    file.frames[0].cels[0].data = new Uint8Array([0, 1, 2]);
    const frames = context.animation.frames.value;
    const cels = context.animation.cels.value;
    const created = vi.spyOn(URL, 'createObjectURL');
    const revoked = vi.spyOn(URL, 'revokeObjectURL');
    const success = vi.fn();
    window.addEventListener('project-loaded', success);
    try {
      await expect(context.project.loadProject(file)).rejects.toThrow('Failed to load image');
      expect(created).toHaveBeenCalledTimes(8);
      expect(new Set(revoked.mock.calls.map(([url]) => url))).toEqual(new Set(created.mock.results.map(result => result.value)));
      expect(context.animation.frames.value).toBe(frames);
      expect(context.animation.cels.value).toBe(cels);
      expect(success).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('project-loaded', success);
      created.mockRestore();
      revoked.mockRestore();
      context.dispose();
    }
  });

  it('rejects native PNG writes without a context and preserves outgoing state', async () => {
    const { context, file } = await fixture(1);
    const original = context.animation.cels.value;
    const allocation = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    try {
      await expect(context.project.loadProject(file)).rejects.toThrow('Unable to decode project canvas');
      expect(context.animation.cels.value).toBe(original);
    } finally {
      allocation.mockRestore();
      context.dispose();
    }
  });

  it('formats distinct RGB values exactly and ignores transparent pixels and text cels', async () => {
    const { context, file } = await fixture(2);
    const canvas = document.createElement('canvas');
    canvas.width = 2;
    canvas.height = 1;
    canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray([0, 0, 1, 255, 255, 0, 0, 0]), 2, 1), 0, 0);
    file.frames[0].cels[0].data = await canvasToPngBytes(canvas);
    for (const frame of file.frames) {
      delete frame.cels[0].linkedCelId;
      delete frame.cels[0].linkType;
    }
    file.frames[1].cels[0].textCelData = { content: 'Text', x: 0, y: 0 };
    try {
      await context.project.loadProject(file);
      expect([...context.palette.usedColors.value]).toEqual(['#000001']);
    } finally {
      context.dispose();
    }
  });

  it('derives legacy indices directly when the input omits both palette fields', async () => {
    const { context, file } = await fixture(1);
    delete file.palette;
    delete file.paletteEntries;
    delete file.frames[0].cels[0].indexData;
    try {
      await context.project.loadProject(file);
      const cel = [...context.animation.cels.value.values()][0];
      expect([...cel.indexBuffer!]).toEqual([
        context.palette.getColorIndex('#ff0000'), context.palette.getColorIndex('#0000ff'),
      ]);
      expect([...cel.indexBuffer!].every(index => index > 0)).toBe(true);
      expect([...cel.canvas.getContext('2d')!.getImageData(0, 0, 2, 1).data]).toEqual([255, 0, 0, 128, 0, 0, 255, 255]);
    } finally {
      context.dispose();
    }
  });

  it('restores index-only artwork and revokes URLs for successful and corrupt PNG decodes', async () => {
    const { context, file } = await fixture(1);
    file.frames[0].cels[0].data = new Uint8Array();
    const created = vi.spyOn(URL, 'createObjectURL');
    const revoked = vi.spyOn(URL, 'revokeObjectURL');
    try {
      await context.project.loadProject(file);
      const cel = [...context.animation.cels.value.values()][0];
      expect([...cel.canvas.getContext('2d')!.getImageData(0, 0, 2, 1).data]).toEqual([0, 255, 0, 255, 0, 0, 255, 255]);
      const bytes = await canvasToPngBytes(cel.canvas);
      await loadImageDataToCanvas(bytes, document.createElement('canvas'));
      await expect(loadImageDataToCanvas(new Uint8Array([0, 1, 2]), document.createElement('canvas'))).rejects.toThrow('Failed to load image');
      expect(created).toHaveBeenCalledTimes(2);
      expect(revoked.mock.calls.map(([url]) => url)).toEqual(created.mock.results.map(result => result.value));
    } finally {
      created.mockRestore();
      revoked.mockRestore();
      context.dispose();
    }
  });
});
