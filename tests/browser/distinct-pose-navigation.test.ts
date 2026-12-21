import { afterEach, describe, expect, it, vi } from 'vitest';
import { createProjectContext, type ProjectContext } from '../../src/stores/project-context';
import { navigateDistinctPose } from '../../src/services/distinct-pose-navigation';
import { setActiveProjectContext, restoreDefaultProjectContext } from '../../src/stores/project-context';
import { markRuntimeEmptyCanvas } from '../../src/stores/animation/empty-cel';

const contexts: ProjectContext[] = [];
afterEach(() => { vi.restoreAllMocks(); restoreDefaultProjectContext(); contexts.splice(0).forEach(context => context.dispose()); });
function canvas(color?: string) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 8;
  if (color) {
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, 8, 8);
  }
  return canvas;
}
function fixture(canvases: HTMLCanvasElement[], type: 'image' | 'group' | 'text' = 'image') {
  const context = createProjectContext();
  contexts.push(context);
  context.project.width.value = context.project.height.value = 8;
  context.layers.layers.value = [{ id: 'layer', name: 'Generated', type, visible: true, locked: false, opacity: 255, blendMode: 'normal', parentId: null }];
  context.layers.activeLayerId.value = 'layer';
  context.animation.frames.value = canvases.map((_, index) => ({ id: String(index), duration: 100 }));
  context.animation.cels.value = new Map(canvases.map((canvas, index) => [`layer:${index}`, { id: String(index), frameId: String(index), layerId: 'layer', canvas, opacity: 100 }]));
  context.animation.currentFrameId.value = '0';
  return context;
}
describe('exact active-layer pose navigation', () => {
  it('uses text metadata, ignores other layers, and keeps the captured project', () => {
    const context = fixture([canvas('red'), canvas('blue'), canvas('red')], 'text');
    const layer = context.layers.layers.value[0];
    context.layers.layers.value = [{ ...layer, textData: { font: 'small-5x7', color: '#ffffff' } }, { ...layer, id: 'other', type: 'image' }];
    for (let index = 0; index < 3; index++) {
      context.animation.cels.value.get(`layer:${index}`)!.textCelData = { content: index === 2 ? 'B' : 'A', x: 0, y: 0 };
      context.animation.cels.value.set(`other:${index}`, { id: `other-${index}`, layerId: 'other', frameId: String(index), canvas: canvas(index === 0 ? 'red' : 'blue') });
    }
    const other = fixture([canvas(), canvas()]);
    setActiveProjectContext(other);
    navigateDistinctPose(context, 1);
    expect(context.animation.currentFrameId.value).toBe('2');
    expect(other.animation.currentFrameId.value).toBe('0');
  });
  it('keeps hidden, reference, invalid and equal-boundary inputs unchanged', () => {
    const context = fixture([canvas('red'), canvas('blue')]);
    context.layers.layers.value[0].visible = false;
    navigateDistinctPose(context, 1);
    expect(context.animation.currentFrameId.value).toBe('0');
    context.layers.layers.value[0].visible = true;
    context.layers.layers.value[0].type = 'reference';
    navigateDistinctPose(context, 1);
    expect(context.animation.currentFrameId.value).toBe('0');
    context.layers.activeLayerId.value = 'missing';
    navigateDistinctPose(context, 1);
    context.animation.currentFrameId.value = 'missing';
    navigateDistinctPose(context, -1);
    expect(context.animation.poseRevealFrameId.value).toBeNull();
  });

  it('skips separate and shared equal poses in both directions and preserves selection and preview', () => {
    const red = canvas('red');
    const context = fixture([red, red, canvas('red'), canvas('blue'), canvas('blue')]);
    Object.assign(context.animation.cels.value.get('layer:0')!, { linkedCelId: 'hold', linkType: 'hard' });
    Object.assign(context.animation.cels.value.get('layer:1')!, { linkedCelId: 'hold', linkType: 'hard' });
    Object.assign(context.animation.cels.value.get('layer:2')!, { linkedCelId: 'soft-hold', linkType: 'soft' });
    context.animation.previewFrameId.value = '2';
    const selection = new Set(['layer:1']);
    context.animation.selectedCelKeys.value = selection;
    const revision = context.project.revision.value;
    navigateDistinctPose(context, 1);
    expect(context.animation.currentFrameId.value).toBe('3');
    expect(context.animation.selectedCelKeys.value).toBe(selection);
    expect(context.animation.previewFrameId.value).toBe('2');
    expect(context.project.revision.value).toBe(revision);
    navigateDistinctPose(context, -1);
    expect(context.animation.currentFrameId.value).toBe('2');
  });
  it('performs two reads across thousands of shared holds and none at an equal boundary', () => {
    const red = canvas('red');
    const context = fixture([...Array.from({ length: 3000 }, () => red), canvas('blue')]);
    const read = vi.spyOn(CanvasRenderingContext2D.prototype, 'getImageData');
    navigateDistinctPose(context, 1);
    expect(context.animation.currentFrameId.value).toBe('3000');
    expect(read).toHaveBeenCalledTimes(2);
    read.mockClear();
    navigateDistinctPose(context, 1);
    expect(read).not.toHaveBeenCalled();
  });
  it('skips linked text holds without reading pixels and detects text and opacity changes', () => {
    const shared = canvas();
    const context = fixture(Array.from({ length: 2003 }, () => shared), 'text');
    context.layers.layers.value[0].textData = { font: 'small-5x7', color: '#ffffff' };
    for (let index = 0; index < 2003; index++) {
      Object.assign(context.animation.cels.value.get(`layer:${index}`)!, {
        linkedCelId: 'text-hold', linkType: 'hard',
        textCelData: { content: index < 2000 ? 'A' : 'B', x: 0, y: 0 },
        opacity: index < 2001 ? 100 : index === 2001 ? 50 : 0,
      });
    }
    const read = vi.spyOn(CanvasRenderingContext2D.prototype, 'getImageData');
    navigateDistinctPose(context, 1);
    expect(context.animation.currentFrameId.value).toBe('2000');
    expect(read).toHaveBeenCalledTimes(2);
    navigateDistinctPose(context, 1);
    expect(context.animation.currentFrameId.value).toBe('2001');
    navigateDistinctPose(context, 1);
    expect(context.animation.currentFrameId.value).toBe('2002');
    navigateDistinctPose(context, -1);
    expect(context.animation.currentFrameId.value).toBe('2001');
    for (let index = 0; index < 2000; index++) {
      context.animation.cels.value.get(`layer:${index}`)!.textCelData = { content: '', x: index, y: 0 };
    }
    context.animation.currentFrameId.value = '0';
    read.mockClear();
    navigateDistinctPose(context, 1);
    expect(context.animation.currentFrameId.value).toBe('2000');
    expect(read).toHaveBeenCalledTimes(2);
  });
  it('skips known blanks without reads and detects blank and alpha transitions on groups', () => {
    const blank = markRuntimeEmptyCanvas(canvas());
    const context = fixture([...Array.from({ length: 2000 }, () => blank), canvas('red'), canvas('rgba(255,0,0,.5)')], 'group');
    const read = vi.spyOn(CanvasRenderingContext2D.prototype, 'getImageData');
    navigateDistinctPose(context, 1);
    expect(context.animation.currentFrameId.value).toBe('2000');
    expect(read).toHaveBeenCalledTimes(2);
    navigateDistinctPose(context, 1);
    expect(context.animation.currentFrameId.value).toBe('2001');
  });
  it('reads only the bounded separate equal run and ignores playback', () => {
    const context = fixture([canvas('red'), canvas('red'), canvas('red'), canvas('blue'), canvas('green')]);
    const read = vi.spyOn(CanvasRenderingContext2D.prototype, 'getImageData');
    context.animation.isPlaying.value = true;
    navigateDistinctPose(context, 1);
    expect(read).not.toHaveBeenCalled();
    context.animation.isPlaying.value = false;
    navigateDistinctPose(context, 1);
    expect(context.animation.currentFrameId.value).toBe('3');
    expect(read).toHaveBeenCalledTimes(4);
  });
});
