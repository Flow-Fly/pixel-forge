import { afterEach, expect, it, vi } from 'vitest';
import { inspectPalettePixels } from '../../src/components/canvas/palette-inspection';
import {
  createProjectContext,
  restoreDefaultProjectContext,
  setActiveProjectContext,
  type ProjectContext,
} from '../../src/stores/project-context';
import type { PFDrawingCanvas } from '../../src/components/canvas/pf-drawing-canvas';
import '../../src/components/canvas/pf-drawing-canvas';
import '../../src/components/canvas/pf-canvas-viewport';
import '../../src/components/color/palette-panel/pf-palette-grid';

const contexts: ProjectContext[] = [];
afterEach(() => {
  document.body.replaceChildren();
  restoreDefaultProjectContext();
  contexts.splice(0).forEach((context) => context.dispose());
  vi.restoreAllMocks();
});
async function settle() {
  await new Promise(requestAnimationFrame);
  await new Promise(requestAnimationFrame);
}
async function fixture() {
  const context = createProjectContext();
  contexts.push(context);
  context.project.width.value = 3;
  context.project.height.value = 1;
  context.palette.mainColors.value = ['#ff0000', '#0000ff', '#00ff00'];
  const layer = context.layers.addLayer('Generated', 3, 1);
  const source = document.createElement('canvas');
  source.width = 3;
  source.height = 1;
  const paint = source.getContext('2d')!;
  paint.fillStyle = '#ff0000';
  paint.fillRect(0, 0, 1, 1);
  paint.fillStyle = '#0000ff';
  paint.fillRect(1, 0, 1, 1);
  context.animation.frames.value = Array.from({ length: 1200 }, (_, order) => ({
    id: `f${order}`,
    order,
    duration: 100,
  }));
  const frameId = 'f1199';
  context.animation.cels.value = new Map([
    [
      context.animation.getCelKey(layer.id, frameId),
      { id: 'cel', frameId, layerId: layer.id, canvas: source },
    ],
  ]);
  context.animation.goToFrame(frameId);
  setActiveProjectContext(context);
  const viewport = document.createElement('pf-canvas-viewport');
  const drawing = document.createElement('pf-drawing-canvas') as PFDrawingCanvas;
  drawing.width = 3;
  drawing.height = 1;
  viewport.append(drawing);
  const grid = document.createElement('pf-palette-grid');
  document.body.append(viewport, grid);
  await settle();
  const buttons = [...grid.shadowRoot!.querySelectorAll<HTMLButtonElement>('.swatch')];
  const canvas = drawing.shadowRoot!.querySelector('canvas')!;
  const status = () => grid.shadowRoot!.querySelector('[role=status]')!.textContent;
  return { context, viewport, drawing, grid, buttons, canvas, status, source };
}
function hover(button: Element) {
  button.dispatchEvent(new PointerEvent('pointerenter'));
}
function leave(button: Element) {
  button.dispatchEvent(new PointerEvent('pointerleave'));
}

it('matches only visible exact RGB and preserves matching alpha, transparent bytes and nonmatch RGB', () => {
  const pixels = new ImageData(
    new Uint8ClampedArray([255, 0, 0, 128, 255, 0, 1, 128, 255, 0, 0, 0]),
    3,
    1
  );
  expect(inspectPalettePixels(pixels, '#FF0000')).toBe(1);
  expect([...pixels.data]).toEqual([255, 0, 0, 128, 255, 0, 1, 26, 255, 0, 0, 0]);
  expect(inspectPalettePixels(pixels, '#00FF00')).toBe(0);
});

it('inspects one current composite on a long timeline, preserves document state and reports zero', async () => {
  const { context, buttons, canvas, status, source } = await fixture();
  const before = await context.project.saveProject({ rebuildIndexBuffers: 'snapshot' });
  const revision = context.project.revision.value;
  const history = context.history.version.value;
  const primary = context.colors.primaryColor.value;
  const draw = vi.spyOn(CanvasRenderingContext2D.prototype, 'drawImage');
  hover(buttons[0]);
  await settle();
  expect(buttons[0].tagName).toBe('BUTTON');
  expect(buttons[0].getAttribute('aria-label')).toContain('Palette color 1, #FF0000');
  expect(status()).toContain('1 visible pixels');
  expect([...canvas.getContext('2d')!.getImageData(0, 0, 3, 1).data]).toEqual([
    255, 0, 0, 255, 0, 0, 255, 51, 0, 0, 0, 0,
  ]);
  expect(draw.mock.calls.filter((call) => call[0] === source)).toHaveLength(1);
  expect(context.paletteInspection.count.value).toBe(1);
  hover(buttons[0]);
  expect(context.paletteInspection.count.value).toBe(1);
  buttons[0].focus();
  expect(context.paletteInspection.count.value).toBe(1);
  await settle();
  expect(draw.mock.calls.filter((call) => call[0] === source)).toHaveLength(1);
  hover(buttons[2]);
  await settle();
  expect(status()).toContain('0 visible pixels');
  leave(buttons[2]);
  await settle();
  expect(status()).toContain('#FF0000');
  buttons[0].blur();
  await settle();
  expect(status()!.trim()).toBe('');
  expect(context.project.revision.value).toBe(revision);
  expect(context.history.version.value).toBe(history);
  expect(context.colors.primaryColor.value).toBe(primary);
  expect(await context.project.saveProject({ rebuildIndexBuffers: 'snapshot' })).toEqual(before);
});

it('clears for difference precedence, canvas entry, blur, playback, identity changes and tab switch', async () => {
  const { context, buttons, viewport, status } = await fixture();
  hover(buttons[0]);
  await settle();
  context.frameDifferences.toggle();
  await settle();
  expect(context.frameDifferences.active).toBe(true);
  expect(status()!.trim()).toBe('');
  hover(buttons[1]);
  context.frameDifferences.clear();
  await settle();
  expect(context.paletteInspection.active).toBeNull();
  for (const clear of [
    () => viewport.dispatchEvent(new PointerEvent('pointerenter')),
    () => window.dispatchEvent(new Event('blur')),
    () => {
      context.animation.isPlaying.value = true;
    },
    () => {
      context.project.revision.value++;
    },
    () => {
      context.palette.mainColors.value = [...context.palette.mainColors.value];
    },
  ]) {
    context.animation.isPlaying.value = false;
    hover(buttons[0]);
    await settle();
    expect(status()).toContain('visible pixels');
    clear();
    await settle();
    expect(context.paletteInspection.active).toBeNull();
    expect(status()!.trim()).toBe('');
  }
  hover(buttons[0]);
  await settle();
  const other = createProjectContext();
  contexts.push(other);
  setActiveProjectContext(other);
  await settle();
  expect(context.paletteInspection.active).toBeNull();
  expect(status()!.trim()).toBe('');
});

it('uses visible canonical layers including group cel opacity and excludes hidden and reference pixels', async () => {
  const { context, buttons, canvas, status } = await fixture();
  const base = context.layers.layers.value.find((layer) => layer.name === 'Generated')!;
  const cels = new Map(context.animation.cels.value);
  const additions = [
    { ...base, canvas: undefined, id: 'group', type: 'group' as const },
    { ...base, canvas: undefined, id: 'hidden', visible: false },
    { ...base, canvas: undefined, id: 'reference', type: 'reference' as const },
  ];
  for (const layer of additions) {
    const source = document.createElement('canvas');
    source.width = 3;
    source.height = 1;
    const paint = source.getContext('2d')!;
    paint.fillStyle = layer.id === 'group' ? '#0000ff' : '#00ff00';
    paint.fillRect(0, 0, 3, 1);
    cels.set(context.animation.getCelKey(layer.id, 'f1199'), {
      id: layer.id,
      layerId: layer.id,
      frameId: 'f1199',
      canvas: source,
      opacity: layer.id === 'group' ? 50 : 100,
    });
  }
  context.layers.layers.value = [base, ...additions];
  context.animation.cels.value = cels;
  await settle();
  expect(
    context.animation.cels.value.get(context.animation.getCelKey('group', 'f1199'))!.opacity
  ).toBe(50);
  hover(buttons[1]);
  await settle();
  expect(status()).toContain('2 visible pixels');
  const data = [...canvas.getContext('2d')!.getImageData(0, 0, 3, 1).data];
  expect(data.slice(4, 8)).toEqual([0, 0, 255, 255]);
  expect(data.slice(8, 12)).toEqual([0, 0, 255, 128]);
  expect(data[3]).toBe(51);
  hover(buttons[0]);
  await settle();
  expect(status()).toContain('0 visible pixels');
});

it('keeps selection, edit, replace and drag entry behavior with semantic controls and bounded cells', async () => {
  const { context, grid, buttons } = await fixture();
  grid.style.width = '240px';
  await settle();
  buttons[1].click();
  expect(context.colors.primaryColor.value.toLowerCase()).toBe('#0000ff');
  const edit = vi.fn();
  grid.addEventListener('swatch-edit', edit);
  buttons[0].dispatchEvent(new MouseEvent('contextmenu', { cancelable: true }));
  expect(edit.mock.calls[0][0].detail).toMatchObject({ index: 0, context });
  const dataTransfer = new DataTransfer();
  buttons[0].dispatchEvent(new DragEvent('dragstart', { dataTransfer }));
  expect(dataTransfer.getData('application/x-palette-index')).toBe('0');
  buttons[0].dispatchEvent(new DragEvent('dragend'));
  const replace = vi.fn();
  grid.addEventListener('replace-target', replace);
  (grid as HTMLElement & { replaceMode: boolean }).replaceMode = true;
  await settle();
  buttons[0].click();
  expect(replace.mock.calls[0][0].detail).toEqual({ index: 0 });
  expect(context.colors.primaryColor.value.toLowerCase()).toBe('#0000ff');
  expect(buttons[0].getBoundingClientRect().width).toBeLessThan(31);
  expect(buttons[0].getBoundingClientRect().height).toBeLessThan(31);
});
