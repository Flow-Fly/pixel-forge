import { afterEach, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import '../../src/components/timeline/pf-timeline';
import {
  createProjectContext,
  restoreDefaultProjectContext,
  setActiveProjectContext,
} from '../../src/stores/project-context';
import * as composition from '../../src/utils/canvas-utils';

vi.mock('../../src/utils/canvas-utils', { spy: true });

const contexts: ReturnType<typeof createProjectContext>[] = [];
afterEach(() => {
  document.body.replaceChildren();
  restoreDefaultProjectContext();
  contexts.splice(0).forEach((context) => context.dispose());
  vi.restoreAllMocks();
});
const settle = async () => {
  for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
};
it('retains only the visible composite window across scrolling, revision and project switches', async () => {
  const context = createProjectContext();
  contexts.push(context);
  context.animation.frames.value = Array.from({ length: 1000 }, (_, order) => ({
    id: `frame-${order}`,
    order,
    duration: 100,
  }));
  context.animation.currentFrameId.value = 'frame-1';
  setActiveProjectContext(context);
  const spy = vi.mocked(composition.compositeFrame);
  const timeline = document.createElement('pf-timeline');
  timeline.style.cssText = 'display:flex;width:640px;height:300px';
  document.body.append(timeline);
  await settle();
  const viewport = timeline.shadowRoot!.querySelector<HTMLElement>('.header-frames')!;
  const header = viewport.querySelector('pf-timeline-header')!;
  const cells = header.shadowRoot!.querySelector('pf-timeline-frame-cells')!;
  const markers = [...cells.shadowRoot!.querySelectorAll<HTMLElement>('.frame-number')];
  expect([0, 1, 4].map((index) => getComputedStyle(markers[index]).display)).toEqual([
    'block',
    'block',
    'block',
  ]);
  expect(getComputedStyle(markers[2]).display).toBe('none');
  const maximum = Math.ceil(viewport.clientWidth / 32) + 9;
  expect(spy.mock.calls.length).toBeGreaterThan(0);
  expect(spy.mock.calls.length).toBeLessThanOrEqual(maximum);
  expect(cells.shadowRoot!.querySelectorAll('canvas').length).toBeLessThanOrEqual(maximum);
  spy.mockClear();
  viewport.scrollLeft = 16000;
  viewport.dispatchEvent(new Event('scroll'));
  viewport.dispatchEvent(new Event('scroll'));
  await settle();
  expect(spy.mock.calls.length).toBeGreaterThan(0);
  expect(spy.mock.calls.length).toBeLessThanOrEqual(maximum);
  expect(cells.shadowRoot!.querySelectorAll('canvas').length).toBeLessThanOrEqual(maximum);
  spy.mockClear();
  context.project.revision.value++;
  await settle();
  expect(spy.mock.calls.length).toBeGreaterThan(0);
  expect(spy.mock.calls.length).toBeLessThanOrEqual(maximum);
  const buttons = [...cells.shadowRoot!.querySelectorAll<HTMLButtonElement>('button')];
  buttons[0].focus();
  buttons[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
  await settle();
  const lastButton = cells.shadowRoot!.querySelector<HTMLButtonElement>(
    'button[data-frame-id="frame-999"]'
  )!;
  const lastMarker = lastButton.querySelector<HTMLElement>('.frame-number')!;
  expect(lastMarker.textContent).toBe('1000');
  expect(getComputedStyle(lastMarker).display).toBe('block');
  expect(lastMarker.getBoundingClientRect().bottom).toBeLessThan(
    lastButton.querySelector('.preview')!.getBoundingClientRect().top
  );
  expect(context.animation.currentFrameId.value).toBe('frame-1');
  const other = createProjectContext();
  contexts.push(other);
  spy.mockClear();
  viewport.scrollLeft = 0;
  setActiveProjectContext(other);
  await settle();
  expect(spy.mock.calls.length).toBe(1);
  expect(spy.mock.calls.every((call) => call[2]?.context === other)).toBe(true);
  expect(cells.shadowRoot!.querySelectorAll('canvas').length).toBeLessThanOrEqual(1);
});

it('shows canonical pixels and keeps fixed columns during keyboard focus and selection', async () => {
  const context = createProjectContext();
  contexts.push(context);
  const frame = context.animation.frames.value[0];
  const layer = context.layers.layers.value[0];
  const cel = context.animation.cels.value.get(context.animation.getCelKey(layer.id, frame.id))!;
  cel.canvas.getContext('2d')!.fillStyle = '#ff0000';
  cel.canvas.getContext('2d')!.fillRect(0, 0, cel.canvas.width, cel.canvas.height);
  context.animation.addFrame(false);
  setActiveProjectContext(context);
  const timeline = document.createElement('pf-timeline');
  timeline.style.cssText = 'display:flex;width:640px;height:300px';
  document.body.append(timeline);
  await settle();
  const viewport = timeline.shadowRoot!.querySelector<HTMLElement>('.header-frames')!;
  const cells = viewport
    .querySelector('pf-timeline-header')!
    .shadowRoot!.querySelector('pf-timeline-frame-cells')!;
  const buttons = [...cells.shadowRoot!.querySelectorAll<HTMLButtonElement>('button')];
  const canvas = buttons[0].querySelector('canvas')!;
  expect([...canvas.getContext('2d')!.getImageData(0, 0, 1, 1).data]).toEqual([255, 0, 0, 255]);
  expect(buttons.filter((button) => button.tabIndex === 0)).toHaveLength(1);
  const bounds = buttons.map((button) => button.getBoundingClientRect().width);
  const scrollWidth = viewport.scrollWidth;
  buttons[0].focus();
  buttons[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
  expect(cells.shadowRoot!.activeElement).toBe(buttons[1]);
  expect(buttons.map((button) => button.getBoundingClientRect().width)).toEqual(bounds);
  expect(bounds).toEqual([32, 32]);
  buttons[1].blur();
  await page
    .getByRole('button', { name: `Frame 1, ${frame.duration} milliseconds`, exact: true })
    .hover();
  await new Promise((resolve) => setTimeout(resolve, 180));
  const preview = buttons[0].querySelector<HTMLElement>('.preview')!;
  expect(preview.getBoundingClientRect().width).toBeGreaterThan(40);
  expect(buttons[1].querySelector('.preview')!.getBoundingClientRect().width).toBeGreaterThan(30);
  expect(preview.getBoundingClientRect().left).toBeGreaterThanOrEqual(
    viewport.getBoundingClientRect().left
  );
  expect(buttons.map((button) => button.getBoundingClientRect().width)).toEqual(bounds);
  expect(viewport.scrollWidth).toBe(scrollWidth);
  buttons[0].click();
  expect(context.animation.currentFrameId.value).toBe(frame.id);
  await settle();
  expect(buttons[0].tabIndex).toBe(0);
  expect(buttons[1].tabIndex).toBe(-1);
  expect(
    viewport
      .querySelector('pf-timeline-header')!
      .shadowRoot!.querySelector('pf-timeline-tooltip')!
      .shadowRoot!.querySelector('canvas')
  ).toBeNull();
});

it('keeps collapsed frame identity and suppresses docking while reordering', async () => {
  const context = createProjectContext();
  contexts.push(context);
  context.animation.addFrame(false);
  context.animation.addFrame(false);
  const original = [...context.animation.frames.value];
  const tag = context.animation.addFrameTag('Generated tag', '#ff0000', 0, 1)!;
  context.animation.toggleTagCollapsed(tag);
  setActiveProjectContext(context);
  const timeline = document.createElement('pf-timeline');
  timeline.style.cssText = 'display:flex;width:640px;height:300px';
  document.body.append(timeline);
  await settle();
  const cells = timeline
    .shadowRoot!.querySelector('pf-timeline-header')!
    .shadowRoot!.querySelector('pf-timeline-frame-cells')!;
  const buttons = [...cells.shadowRoot!.querySelectorAll<HTMLButtonElement>('button')];
  expect(buttons.map((button) => button.dataset.frameId)).toEqual([original[0].id, original[2].id]);
  await page
    .getByRole('button', { name: `Frame 1, ${original[0].duration} milliseconds`, exact: true })
    .hover();
  const transfer = new DataTransfer();
  buttons[0].dispatchEvent(new DragEvent('dragstart', { dataTransfer: transfer, bubbles: true }));
  await settle();
  await new Promise((resolve) => setTimeout(resolve, 180));
  expect(buttons[0].querySelector('.preview')!.getBoundingClientRect().width).toBe(30);
  buttons[1].dispatchEvent(
    new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true })
  );
  await settle();
  expect(context.animation.frames.value.map((frame) => frame.id)).toEqual([
    original[1].id,
    original[2].id,
    original[0].id,
  ]);
});

it('keeps metadata anchored after keyboard scrolling and hides it on ordinary scrolling', async () => {
  const context = createProjectContext();
  contexts.push(context);
  context.animation.frames.value = Array.from({ length: 60 }, (_, order) => ({
    id: `metadata-${order}`,
    order,
    duration: 100,
  }));
  setActiveProjectContext(context);
  const timeline = document.createElement('pf-timeline');
  timeline.style.cssText = 'display:flex;width:400px;height:300px';
  document.body.append(timeline);
  await settle();
  const viewport = timeline.shadowRoot!.querySelector<HTMLElement>('.header-frames')!;
  const header = viewport.querySelector('pf-timeline-header')!;
  const cells = header.shadowRoot!.querySelector('pf-timeline-frame-cells')!;
  const button = (index: number) =>
    cells.shadowRoot!.querySelector<HTMLButtonElement>(`button[data-frame-id="metadata-${index}"]`)!;
  const tooltip = header.shadowRoot!.querySelector('pf-timeline-tooltip')!;
  const popover = tooltip.shadowRoot!.querySelector<HTMLElement>('[popover]')!;
  button(0).focus();
  for (const [key, index] of [
    ['End', 59],
    ['Home', 0],
  ] as const) {
    (cells.shadowRoot!.activeElement as HTMLElement).dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true })
    );
    await settle();
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(popover.matches(':popover-open')).toBe(true);
    expect(popover.textContent).toContain(`Frame ${index + 1} · 100ms`);
    const anchor = button(index).getBoundingClientRect();
    const bounds = popover.getBoundingClientRect();
    expect(bounds.left).toBeLessThan(anchor.right);
    expect(bounds.right).toBeGreaterThan(anchor.left);
    expect(anchor.left).toBeGreaterThanOrEqual(viewport.getBoundingClientRect().left);
  }
  viewport.scrollLeft = 173;
  await settle();
  await new Promise((resolve) => setTimeout(resolve, 150));
  expect(popover.matches(':popover-open')).toBe(false);
  button(0).blur();
  const first = Math.ceil(viewport.scrollLeft / 32);
  const last = Math.floor((viewport.scrollLeft + viewport.clientWidth) / 32) - 1;
  for (const index of [first, last]) {
    await page
      .getByRole('button', { name: `Frame ${index + 1}, 100 milliseconds`, exact: true })
      .hover();
    await new Promise((resolve) => setTimeout(resolve, 180));
    const art = button(index).querySelector('.preview')!.getBoundingClientRect();
    const bounds = viewport.getBoundingClientRect();
    expect(art.width).toBeGreaterThan(40);
    expect(art.left).toBeGreaterThanOrEqual(bounds.left);
    expect(art.right).toBeLessThanOrEqual(bounds.right);
  }
});

it('contains header navigation before window editor shortcuts can select another frame', async () => {
  const context = createProjectContext();
  contexts.push(context);
  context.animation.addFrame(false);
  setActiveProjectContext(context);
  const timeline = document.createElement('pf-timeline');
  document.body.append(timeline);
  await settle();
  const cells = timeline
    .shadowRoot!.querySelector('pf-timeline-header')!
    .shadowRoot!.querySelector('pf-timeline-frame-cells')!;
  const button = cells.shadowRoot!.querySelector('button')!;
  const shortcut = vi.fn();
  window.addEventListener('keydown', shortcut);
  try {
    for (const key of ['ArrowLeft', 'ArrowRight', 'Home', 'End', 'Enter', ' ']) {
      button.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, composed: true }));
    }
    expect(shortcut).not.toHaveBeenCalled();
  } finally {
    window.removeEventListener('keydown', shortcut);
  }
});

it('scrubs only Preview and restores selection on exit, playback, drag, scroll, switch and teardown', async () => {
  await import('../../src/components/preview/pf-preview-overlay');
  const context = createProjectContext();
  contexts.push(context);
  context.animation.addFrame(false);
  const [first, second] = context.animation.frames.value;
  const layer = context.layers.layers.value[0];
  for (const [frame, color] of [
    [first, '#ff0000'],
    [second, '#00ff00'],
  ] as const) {
    const cel = context.animation.cels.value.get(context.animation.getCelKey(layer.id, frame.id))!;
    const canvas = document.createElement('canvas');
    canvas.width = cel.canvas.width;
    canvas.height = cel.canvas.height;
    context.animation.cels.value = new Map(context.animation.cels.value).set(
      context.animation.getCelKey(layer.id, frame.id),
      { ...cel, canvas }
    );
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, cel.canvas.width, cel.canvas.height);
  }
  context.animation.goToFrame(first.id);
  const selectedCels = new Set([context.animation.getCelKey(layer.id, first.id)]);
  context.animation.selectedCelKeys.value = selectedCels;
  const revision = context.project.revision.value;
  setActiveProjectContext(context);
  const timeline = document.createElement('pf-timeline');
  timeline.style.cssText = 'display:flex;width:400px;height:300px';
  const preview = document.createElement('pf-preview-overlay');
  document.body.append(timeline, preview);
  await settle();
  const viewport = timeline.shadowRoot!.querySelector<HTMLElement>('.header-frames')!;
  const cells = viewport
    .querySelector('pf-timeline-header')!
    .shadowRoot!.querySelector('pf-timeline-frame-cells')!;
  const buttons = [...cells.shadowRoot!.querySelectorAll<HTMLButtonElement>('button')];
  const title = () => preview.shadowRoot!.querySelector('.header-title')!.textContent;
  const pixel = () => [
    ...preview
      .shadowRoot!.querySelector<HTMLCanvasElement>('.preview-canvas')!
      .getContext('2d')!
      .getImageData(0, 0, 1, 1).data,
  ];
  const hoverSecond = async () => {
    buttons[1].dispatchEvent(new MouseEvent('mouseenter'));
    await settle();
    expect(context.animation.previewFrameId.value).toBe(second.id);
    expect(title()).toContain('Preview · 2');
    expect(pixel()).toEqual([0, 255, 0, 255]);
    expect(context.animation.currentFrameId.value).toBe(first.id);
    expect(context.animation.selectedCelKeys.value).toBe(selectedCels);
    expect(context.project.revision.value).toBe(revision);
  };
  await hoverSecond();
  buttons[1].dispatchEvent(new MouseEvent('mouseleave'));
  await settle();
  expect(context.animation.previewFrameId.value).toBeNull();
  expect(title()).toContain('Preview · 1');
  expect(pixel()).toEqual([255, 0, 0, 255]);
  buttons[1].focus();
  await settle();
  expect(context.animation.previewFrameId.value).toBe(second.id);
  buttons[1].blur();
  expect(context.animation.previewFrameId.value).toBeNull();
  await hoverSecond();
  context.animation.isPlaying.value = true;
  await settle();
  expect(context.animation.previewFrameId.value).toBeNull();
  expect(pixel()).toEqual([255, 0, 0, 255]);
  context.animation.isPlaying.value = false;
  await settle();
  expect(context.animation.previewFrameId.value).toBeNull();
  await hoverSecond();
  buttons[1].dispatchEvent(new DragEvent('dragstart', { dataTransfer: new DataTransfer() }));
  expect(context.animation.previewFrameId.value).toBeNull();
  buttons[1].dispatchEvent(new DragEvent('dragend'));
  await hoverSecond();
  viewport.dispatchEvent(new Event('scroll'));
  expect(context.animation.previewFrameId.value).toBeNull();
  await hoverSecond();
  const other = createProjectContext();
  contexts.push(other);
  setActiveProjectContext(other);
  await settle();
  expect(context.animation.previewFrameId.value).toBeNull();
  expect(other.animation.previewFrameId.value).toBeNull();
  setActiveProjectContext(context);
  await settle();
  const target = cells.shadowRoot!.querySelectorAll('button')[1];
  target.dispatchEvent(new MouseEvent('mouseenter'));
  expect(context.animation.previewFrameId.value).toBe(second.id);
  timeline.remove();
  expect(context.animation.previewFrameId.value).toBeNull();
});

it('reveals a distinct destination without stealing outside focus and focuses collapsed representatives', async () => {
  const context = createProjectContext();
  contexts.push(context);
  context.animation.frames.value = Array.from({ length: 60 }, (_, index) => ({ id: `pose-${index}`, duration: 100 }));
  context.animation.currentFrameId.value = 'pose-0';
  setActiveProjectContext(context);
  const outside = document.createElement('button');
  outside.textContent = 'Outside';
  const timeline = document.createElement('pf-timeline');
  timeline.style.cssText = 'display:flex;width:640px;height:300px';
  document.body.append(outside, timeline);
  await settle();
  const viewport = timeline.shadowRoot!.querySelector<HTMLElement>('.header-frames')!;
  const cells = viewport.querySelector('pf-timeline-header')!.shadowRoot!.querySelector('pf-timeline-frame-cells')!;
  await page.getByText('Outside', { exact: true }).hover();
  outside.focus();
  context.animation.previewFrameId.value = 'pose-2';
  context.animation.poseRevealFrameId.value = 'pose-59';
  await settle();
  expect(document.activeElement).toBe(outside);
  expect(viewport.scrollLeft).toBeGreaterThan(0);
  expect(context.animation.previewFrameId.value).toBe('pose-2');
  context.animation.tags.value = [{ id: 'hold', name: 'Generated hold', color: '#ff0000', startFrameIndex: 30, endFrameIndex: 40, collapsed: true }];
  await settle();
  const first = cells.shadowRoot!.querySelector<HTMLButtonElement>('button')!;
  first.focus();
  context.animation.poseRevealFrameId.value = 'pose-35';
  await settle();
  expect((cells.shadowRoot!.activeElement as HTMLElement).dataset.frameId).toBe('pose-30');
  expect(context.animation.tags.value[0].collapsed).toBe(true);
  expect(context.animation.previewFrameId.value).toBe('pose-30');
});
