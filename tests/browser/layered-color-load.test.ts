import { expect, it, vi } from 'vitest';
import { createProjectContext } from '../../src/stores/project-context';
import { PROJECT_VERSION, type ProjectCelFile, type ProjectFile } from '../../src/types/project';
import { canvasToPngBytes } from '../../src/utils/canvas-binary';

const size = 64;
const palette = ['#172744', '#305866', '#de6542', '#ffed91'];

async function paint(layerId: string, draw: (ctx: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  draw(ctx);
  return { layerId, opacity: 100, data: await canvasToPngBytes(canvas) };
}

async function layeredLoop(): Promise<ProjectFile> {
  const background = await paint('scene', (ctx) => {
    ctx.fillStyle = palette[0];
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = palette[1];
    ctx.fillRect(0, 48, size, 16);
  });
  const poses = await Promise.all(
    [0, 1, 2, 1].map((rise, phase) =>
      paint('actor', (ctx) => {
        ctx.fillStyle = palette[2];
        ctx.fillRect(28, 38 - rise, 9, 8);
        ctx.fillRect(35, 40 - rise, 3 + phase, 2);
        ctx.fillRect(29 + phase, 46 - rise, 3, 2 + rise);
      })
    )
  );
  const spark = await paint('spark', (ctx) => {
    ctx.fillStyle = palette[3];
    ctx.fillRect(42, 34, 2, 2);
  });
  const blank = { data: new Uint8Array(), opacity: 100 };
  const frames = Array.from({ length: 48 }, (_, i) => {
    const phase = i % poses.length;
    const cels: ProjectCelFile[] = [
      { ...background, id: 'bg' + i, linkedCelId: 'fixed', linkType: 'hard' },
      { ...poses[phase], id: 'pose' + i, linkedCelId: 'cycle' + phase, linkType: 'soft' },
      { ...(i % 12 === 3 ? spark : blank), layerId: 'spark', id: 'flash' + i },
      { ...blank, layerId: 'draft', id: 'blank' + i },
    ];
    return { id: 'frame' + i, duration: 100, cels };
  });
  return {
    version: PROJECT_VERSION,
    width: size,
    height: size,
    palette,
    paletteEntries: palette.map((color, i) => ({ id: 'c' + i, color })),
    layers: ['scene', 'actor', 'spark', 'draft'].map((id) => ({
      id,
      name: id,
      type: 'image',
      visible: true,
      locked: false,
      opacity: 255,
      parentId: null,
      continuous: id === 'scene',
      data: new Uint8Array(),
    })),
    frames,
    animation: { fps: 10, currentFrameIndex: 0 },
    tags: [],
  };
}

it('keeps linked poses, a fixed scene, occasional sparks and untouched cels across a save and reload', async () => {
  const source = createProjectContext();
  const reopened = createProjectContext();
  try {
    const loop = await layeredLoop();
    await source.project.loadProject(loop);
    source.animation.rebuildAllIndexBuffers();
    const saved = await source.project.saveProject();
    await reopened.project.loadProject(saved);
    const { animation, palette: loaded } = reopened;
    const canvases = (layer: string) =>
      new Set(loop.frames.map((frame) => animation.getCelCanvas(frame.id, layer)));
    expect(loaded.getProjectPaletteEntries()).toEqual(loop.paletteEntries);
    expect(loaded.usedColors.value).toEqual(new Set(palette));
    expect(canvases('scene').size).toBe(1);
    expect(canvases('actor').size).toBe(4);
    expect(canvases('spark').size).toBe(5);
    // One background, four poses and four independent flashes have pixels.
    // The tenth canvas is shared by every blank cel.
    const writes = vi.spyOn(CanvasRenderingContext2D.prototype, 'putImageData');
    const reads = vi.spyOn(CanvasRenderingContext2D.prototype, 'getImageData');
    try {
      animation.rebuildAllCelCanvases();
      expect(writes).toHaveBeenCalledTimes(9);
      reads.mockClear();
      loaded.refreshUsedColors();
      expect(reads).toHaveBeenCalledTimes(10);
    } finally {
      reads.mockRestore();
      writes.mockRestore();
    }
    expect(canvases('draft').size).toBe(1);
    expect(animation.getCelCanvas('frame0', 'spark')).toBe(
      animation.getCelCanvas('frame0', 'draft')
    );
    expect(
      animation.getCelCanvas('frame3', 'spark')!.getContext('2d')!.getImageData(42, 34, 1, 1).data
    ).toEqual(new Uint8ClampedArray([255, 237, 145, 255]));
    const shared = animation.getCelCanvas('frame4', 'actor');
    expect(animation.getEditableCelCanvas('actor', 'frame0')).not.toBe(shared);
    expect(animation.getCelCanvas('frame4', 'actor')).toBe(shared);
    expect(animation.getEditableCelCanvas('scene', 'frame0')).toBe(
      animation.getCelCanvas('frame1', 'scene')
    );
  } finally {
    source.dispose();
    reopened.dispose();
  }
});
