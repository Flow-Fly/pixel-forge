import { afterEach, describe, expect, it } from 'vitest';
import {
  compareFramePixels,
  DIFFERENCE_COLORS,
} from '../../src/components/canvas/frame-differences';
import {
  createProjectContext,
  restoreDefaultProjectContext,
  setActiveProjectContext,
  type ProjectContext,
} from '../../src/stores/project-context';
import { keyboardService } from '../../src/services/keyboard/shortcuts';
import { registerShortcuts } from '../../src/services/keyboard/register-shortcuts';
import { toolStore } from '../../src/stores/tools';
import { TextTool } from '../../src/tools/text-tool';
import type { PFDrawingCanvas } from '../../src/components/canvas/pf-drawing-canvas';
import type { PFCanvasViewport } from '../../src/components/canvas/pf-canvas-viewport';
import type { PFPlaybackControls } from '../../src/components/timeline/pf-playback-controls';
import '../../src/components/canvas/pf-drawing-canvas';
import '../../src/components/canvas/pf-canvas-viewport';
import '../../src/components/timeline/pf-playback-controls';

const contexts: ProjectContext[] = [];
afterEach(() => {
  document.body.replaceChildren();
  restoreDefaultProjectContext();
  for (const context of contexts.splice(0)) context.dispose();
  keyboardService.enabled.value = true;
  window.dispatchEvent(new KeyboardEvent('keyup', { key: 'd' }));
});

function key(target: EventTarget, name: string, type = 'keydown', extra: KeyboardEventInit = {}) {
  const event = new KeyboardEvent(type, {
    key: name,
    code: name === 'd' ? 'KeyD' : name,
    bubbles: true,
    composed: true,
    cancelable: true,
    ...extra,
  });
  target.dispatchEvent(event);
  return event;
}

async function settle() {
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
}

async function fixture() {
  const context = createProjectContext();
  contexts.push(context);
  context.project.width.value = 4;
  context.project.height.value = 1;
  const layerId = context.layers.addLayer('Generated', 4, 1).id;
  const first = 'previous';
  const second = 'current';
  const previous = document.createElement('canvas');
  previous.width = 4;
  previous.height = 1;
  const paint = previous.getContext('2d')!;
  paint.fillStyle = '#ff0000';
  paint.fillRect(0, 0, 3, 1);
  const current = previous.cloneNode() as HTMLCanvasElement;
  const currentPaint = current.getContext('2d')!;
  currentPaint.drawImage(previous, 0, 0);
  currentPaint.clearRect(0, 0, 1, 1);
  currentPaint.fillStyle = '#0000ff';
  currentPaint.fillRect(1, 0, 1, 1);
  currentPaint.fillRect(3, 0, 1, 1);
  context.animation.frames.value = [
    { id: first, order: 0, duration: 100 },
    { id: second, order: 1, duration: 100 },
  ];
  context.animation.cels.value = new Map([
    [
      context.animation.getCelKey(layerId, first),
      { id: first, layerId, frameId: first, canvas: previous },
    ],
    [
      context.animation.getCelKey(layerId, second),
      { id: second, layerId, frameId: second, canvas: current },
    ],
  ]);
  context.animation.goToFrame(second);
  setActiveProjectContext(context);
  registerShortcuts();
  const viewport = document.createElement('pf-canvas-viewport') as PFCanvasViewport;
  viewport.style.cssText = 'width:400px;height:200px';
  const drawing = document.createElement('pf-drawing-canvas') as PFDrawingCanvas;
  drawing.width = 4;
  drawing.height = 1;
  viewport.append(drawing);
  const controls = document.createElement('pf-playback-controls') as PFPlaybackControls;
  document.body.append(viewport, controls);
  await settle();
  const button = controls.shadowRoot!.querySelector<HTMLButtonElement>('[aria-pressed]')!;
  const canvas = drawing.shadowRoot!.querySelector('canvas')!;
  return { context, viewport, drawing, controls, button, canvas, first, second, current };
}

function pixels(canvas: HTMLCanvasElement) {
  return [...canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data];
}

describe('frame differences', () => {
  it('classifies exact pixels, alpha changes, equality and transparent RGB without expanding footprints', () => {
    const before = new ImageData(
      new Uint8ClampedArray([
        0, 0, 0, 0, 1, 2, 3, 255, 1, 2, 3, 255, 1, 2, 3, 255, 1, 2, 3, 0, 1, 2, 3, 255,
      ]),
      6,
      1
    );
    const after = new ImageData(
      new Uint8ClampedArray([
        1, 2, 3, 255, 0, 0, 0, 0, 1, 2, 3, 128, 1, 2, 3, 255, 4, 5, 6, 0, 4, 5, 6, 255,
      ]),
      6,
      1
    );
    const result = compareFramePixels(before, after);
    expect(result.counts).toEqual({ added: 1, removed: 1, changed: 2 });
    expect([...result.pixels.data]).toEqual([
      ...DIFFERENCE_COLORS.added,
      ...DIFFERENCE_COLORS.removed,
      ...DIFFERENCE_COLORS.changed,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      ...DIFFERENCE_COLORS.changed,
    ]);
  });

  it('holds, latches and exits an exact canonical previous/current view without changing document state', async () => {
    const { context, viewport, button, canvas, controls, current } = await fixture();
    const original = pixels(current);
    const file = await context.project.saveProject({ rebuildIndexBuffers: 'snapshot' });
    const revision = context.projectRevision.value;
    const history = context.history.version.value;
    const selection = context.selection.state.value;
    const tool = toolStore.activeTool.value;
    viewport.focus();
    key(viewport, 'd');
    await settle();
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(pixels(canvas)).toEqual([
      ...DIFFERENCE_COLORS.removed,
      ...DIFFERENCE_COLORS.changed,
      0,
      0,
      0,
      0,
      ...DIFFERENCE_COLORS.added,
    ]);
    expect(
      controls.shadowRoot!.querySelector('[role=status]')!.textContent!.replace(/\s+/g, ' ')
    ).toContain('Frames 1 → 2: + added 1 · − removed 1 · Δ changed 1');
    key(window, 'd', 'keyup');
    await settle();
    expect(pixels(canvas)).toEqual(original);
    button.click();
    key(viewport, 'd');
    key(window, 'd', 'keyup');
    await settle();
    expect(button.getAttribute('aria-pressed')).toBe('true');
    canvas.dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, composed: true, buttons: 1 })
    );
    canvas.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, composed: true }));
    const transform = viewport.shadowRoot!.querySelector('pf-transform-handles')!;
    let reachedHandle = false;
    transform.addEventListener('mousedown', () => {
      reachedHandle = true;
    });
    transform.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, composed: true }));
    expect(reachedHandle).toBe(false);
    key(viewport, 'Escape');
    await settle();
    expect(pixels(canvas)).toEqual(original);
    expect(context.selection.state.value).toBe(selection);
    expect(toolStore.activeTool.value).toBe(tool);
    expect(context.projectRevision.value).toBe(revision);
    expect(context.history.version.value).toBe(history);
    expect(await context.project.saveProject({ rebuildIndexBuffers: 'snapshot' })).toEqual(file);
  });

  it('composes visible layers and compares only the immediate chronological predecessor', async () => {
    const { context, button, controls, current, second } = await fixture();
    const cover = context.layers.addLayer('Generated cover', 4, 1);
    cover.canvas!.getContext('2d')!.fillStyle = '#00ffff';
    cover.canvas!.getContext('2d')!.fillRect(1, 0, 1, 1);
    const cels = new Map(context.animation.cels.value);
    for (const frame of context.animation.frames.value) {
      cels.set(context.animation.getCelKey(cover.id, frame.id), {
        id: `cover-${frame.id}`,
        layerId: cover.id,
        frameId: frame.id,
        canvas: cover.canvas!,
      });
    }
    context.animation.cels.value = cels;
    await settle();
    button.click();
    await settle();
    expect(context.frameDifferences.status.value).toEqual({
      previous: 1,
      current: 2,
      added: 1,
      removed: 1,
      changed: 0,
    });
    const third = 'third';
    context.animation.frames.value = [
      ...context.animation.frames.value,
      { id: third, order: 2, duration: 100 },
    ];
    const nextCels = new Map(context.animation.cels.value);
    for (const cel of context.animation.cels.value.values()) {
      if (cel.frameId !== second) continue;
      nextCels.set(context.animation.getCelKey(cel.layerId, third), {
        ...cel,
        id: `third-${cel.id}`,
        frameId: third,
      });
    }
    context.animation.cels.value = nextCels;
    context.animation.goToFrame(third);
    await settle();
    button.click();
    await settle();
    expect(context.frameDifferences.status.value).toEqual({
      previous: 2,
      current: 3,
      added: 0,
      removed: 0,
      changed: 0,
    });
    expect(controls.shadowRoot!.querySelector('[role=status]')!.textContent).toContain(
      'No differences'
    );
    expect(pixels(current)).toEqual([0, 0, 0, 0, 0, 0, 255, 255, 255, 0, 0, 255, 0, 0, 255, 255]);
  });

  it('rearms after blur and preserves native focus, activation and unrelated modified shortcuts', async () => {
    const { context, viewport, button } = await fixture();
    viewport.focus();
    key(viewport, 'd');
    window.dispatchEvent(new Event('blur'));
    await settle();
    expect(context.frameDifferences.active).toBe(false);
    window.dispatchEvent(new Event('focus'));
    key(viewport, 'd');
    expect(context.frameDifferences.active).toBe(true);
    key(window, 'd', 'keyup');
    button.click();
    expect(key(viewport, 's', 'keydown', { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(key(viewport, 'Tab').defaultPrevented).toBe(false);
    expect(key(button, 'Enter').defaultPrevented).toBe(false);
    key(viewport, 'Escape');
    viewport.focus();
    key(viewport, 'd');
    keyboardService.enabled.value = false;
    await settle();
    expect(context.frameDifferences.active).toBe(false);
    keyboardService.enabled.value = true;
    key(viewport, 'd');
    expect(context.frameDifferences.active).toBe(true);
    key(window, 'd', 'keyup');
  });

  it('rejects first-frame, active gestures, text entry, dialogs and modified D', async () => {
    const { context, viewport, button, first, second, controls } = await fixture();
    viewport.focus();
    context.animation.goToFrame(first);
    await settle();
    expect(button.disabled).toBe(true);
    expect(button.title).toContain('previous frame');
    key(viewport, 'd');
    expect(context.frameDifferences.active).toBe(false);
    context.animation.goToFrame(second);
    viewport.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    key(viewport, 'd');
    expect(context.frameDifferences.active).toBe(false);
    window.dispatchEvent(new PointerEvent('pointerup'));
    viewport.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(context.frameDifferences.available).toBe(true);
    expect(key(viewport, 'd', 'keydown', { shiftKey: true }).defaultPrevented).toBe(false);
    for (const tag of ['input', 'textarea', 'select', 'div']) {
      const input = document.createElement(tag);
      if (tag === 'div') input.contentEditable = 'true';
      viewport.append(input);
      key(input, 'd');
      expect(context.frameDifferences.active).toBe(false);
      input.remove();
    }
    const dialog = document.createElement('dialog');
    const dialogButton = document.createElement('button');
    dialog.append(dialogButton);
    document.body.append(dialog);
    dialog.showModal();
    key(dialogButton, 'd');
    expect(context.frameDifferences.active).toBe(false);
    dialog.close();
    const priorText = TextTool.editingState.value;
    TextTool.editingState.value = { ...priorText, isEditing: true };
    await controls.updateComplete;
    button.click();
    expect(context.frameDifferences.active).toBe(false);
    TextTool.editingState.value = priorText;
  });

  it('clears on playback, blur, state changes, project switch and teardown; accepts zero differences', async () => {
    const { context, viewport, button, controls, first, second } = await fixture();
    for (const change of [
      () => {
        context.animation.isPlaying.value = true;
      },
      () => window.dispatchEvent(new Event('blur')),
      () => {
        context.project.advanceRevision();
      },
      () => {
        context.layers.layers.value = [...context.layers.layers.value];
      },
      () => {
        context.palette.mainColors.value = [...context.palette.mainColors.value];
      },
      () => {
        context.project.width.value = 5;
      },
    ]) {
      context.animation.isPlaying.value = false;
      await settle();
      button.click();
      expect(context.frameDifferences.active).toBe(true);
      change();
      await settle();
      expect(button.getAttribute('aria-pressed')).toBe('false');
    }
    context.animation.goToFrame(first);
    context.animation.addFrame(true);
    await settle();
    button.click();
    await settle();
    expect(controls.shadowRoot!.querySelector('[role=status]')!.textContent).toContain(
      'No differences'
    );
    context.animation.goToFrame(second);
    await settle();
    expect(context.frameDifferences.active).toBe(false);
    button.click();
    const other = createProjectContext();
    contexts.push(other);
    setActiveProjectContext(other);
    await settle();
    expect(context.frameDifferences.active).toBe(false);
    expect(other.frameDifferences.active).toBe(false);
    setActiveProjectContext(context);
    await settle();
    button.click();
    viewport.remove();
    expect(context.frameDifferences.active).toBe(false);
  });
});
