import { afterEach, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import '../../src/components/timeline/pf-timeline';
import {
  createProjectContext,
  restoreDefaultProjectContext,
  setActiveProjectContext,
} from '../../src/stores/project-context';

const contexts: ReturnType<typeof createProjectContext>[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
  restoreDefaultProjectContext();
  contexts.splice(0).forEach((context) => context.dispose());
});
async function settle() {
  for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
}
function project(count: number) {
  const context = createProjectContext();
  contexts.push(context);
  context.animation.frames.value = Array.from({ length: count }, (_, order) => ({
    id: `frame-${order}`,
    order,
    duration: 100,
  }));
  context.animation.currentFrameId.value = 'frame-0';
  const layer = context.layers.layers.value[0];
  context.layers.layers.value = Array.from({ length: 3 }, (_, order) => ({
    ...layer,
    id: `layer-${order}`,
    name: `Layer ${order + 1}`,
    order,
  }));
  setActiveProjectContext(context);
  return context;
}
async function mount() {
  const timeline = document.createElement('pf-timeline');
  timeline.style.cssText = 'display:flex;width:640px;height:300px;--pf-color-border:#444';
  document.body.append(timeline);
  await settle();
  const viewport = timeline.shadowRoot!.querySelector<HTMLElement>('.header-frames')!;
  const cells = viewport
    .querySelector('pf-timeline-header')!
    .shadowRoot!.querySelector('pf-timeline-frame-cells')!;
  const grid = timeline.shadowRoot!.querySelector('pf-timeline-grid')!;
  return { viewport, cells, grid };
}

it('bounds generated 3000-frame rows at the start, middle and end while preserving width', async () => {
  const context = project(3000);
  const lookups = vi.spyOn(context.animation, 'getCelKey');
  const { viewport, cells, grid } = await mount();
  const maximum = Math.ceil(viewport.clientWidth / 32) + 32;
  for (const scrollLeft of [0, 48000, 96000]) {
    viewport.scrollLeft = scrollLeft;
    viewport.dispatchEvent(new Event('scroll'));
    await settle();
    expect(viewport.scrollWidth).toBe(3000 * 32);
    expect(lookups.mock.calls.length).toBeLessThan(maximum * 3 * 6);
    lookups.mockClear();
    const first = Math.floor(viewport.scrollLeft / 32);
    const last = Math.ceil((viewport.scrollLeft + viewport.clientWidth) / 32) - 1;
    const left = viewport.getBoundingClientRect().left;
    for (const index of [first, last]) {
      const header = cells.shadowRoot!.querySelector(`button[data-frame-id="frame-${index}"]`)!;
      const x = left + index * 32 - viewport.scrollLeft;
      expect(header.getBoundingClientRect().left).toBe(x);
      expect(header.querySelector('canvas')).not.toBeNull();
      const cel = grid.shadowRoot!.querySelector(`[aria-label="Layer 3, frame ${index + 1}"]`)!;
      expect(cel.getBoundingClientRect().left).toBe(x + 1);
    }
    // The unpinned layer list exposes extra cells on the left once scrolled.
    const gridFirst = Math.max(0, Math.floor((viewport.scrollLeft - 201) / 32));
    expect(
      grid.shadowRoot!.querySelector(`[aria-label="Layer 3, frame ${gridFirst + 1}"]`)
    ).not.toBeNull();
    expect(cells.shadowRoot!.querySelectorAll('button').length).toBeLessThanOrEqual(maximum);
    const rows = [...grid.shadowRoot!.querySelectorAll('.grid-row')];
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(row.querySelectorAll('button').length).toBeLessThanOrEqual(maximum);
      expect(row.scrollWidth).toBe(3000 * 32);
    }
  }
});

it('keeps short rows complete and preserves native Tab across a layer boundary', async () => {
  project(4);
  const { cells, grid } = await mount();
  expect(cells.shadowRoot!.querySelectorAll('button')).toHaveLength(4);
  const rows = [...grid.shadowRoot!.querySelectorAll('.grid-row')];
  expect(rows.map((row) => row.querySelectorAll('button').length)).toEqual([4, 4, 4]);
  const last = rows[0].querySelectorAll<HTMLButtonElement>('button')[3];
  last.focus();
  await userEvent.keyboard('{Tab}');
  expect(grid.shadowRoot!.activeElement).toBe(rows[1].querySelector('button'));
  await userEvent.keyboard('{Shift>}{Tab}{/Shift}');
  expect(grid.shadowRoot!.activeElement).toBe(last);
});

it('reveals logical header End and Home destinations without changing the playhead', async () => {
  const context = project(3000);
  context.layers.activeLayerId.value = 'layer-0';
  context.animation.currentFrameId.value = 'frame-1499';
  const { cells, grid } = await mount();
  const first = cells.shadowRoot!.querySelector<HTMLButtonElement>('button')!;
  first.focus();
  await userEvent.keyboard('{End}');
  await settle();
  expect(cells.shadowRoot!.activeElement?.getAttribute('aria-label')).toBe(
    'Frame 3000, 100 milliseconds'
  );
  expect(cells.shadowRoot!.querySelectorAll('button').length).toBeLessThan(80);
  await userEvent.keyboard('{Home}');
  await settle();
  expect(cells.shadowRoot!.activeElement?.getAttribute('aria-label')).toBe(
    'Frame 1, 100 milliseconds'
  );
  expect(context.animation.currentFrameId.value).toBe('frame-1499');
  expect(
    cells.shadowRoot!.querySelector('button[aria-pressed=true]')?.getAttribute('aria-label')
  ).toBe('Frame 1500, 100 milliseconds');
  expect(
    grid.shadowRoot!.querySelector('button[aria-current=true]')?.getAttribute('aria-label')
  ).toBe('Layer 1, frame 1500');
});

it('bounds the visual projection of a generated 2400-frame collapsed timeline', async () => {
  const context = project(2400);
  const originalCel = [...context.animation.cels.value.values()][0];
  context.layers.activeLayerId.value = 'layer-0';
  const links = ['frame-0', 'frame-155', 'frame-2399'];
  const cels = new Map(
    links.map((frameId) => [
      context.animation.getCelKey('layer-0', frameId),
      { ...originalCel, layerId: 'layer-0', frameId },
    ])
  );
  context.animation.cels.value = cels;
  context.animation.linkCels([...cels.keys()], 'hard');
  const tag = context.animation.addFrameTag('Generated collapsed range', '#ff0000', 100, 199)!;
  context.animation.toggleTagCollapsed(tag);
  const { viewport, cells, grid } = await mount();
  expect(viewport.scrollWidth).toBe(2301 * 32);
  expect(
    grid.shadowRoot!.querySelector(
      '[aria-label="Layer 1, frame 1. Shared cel — affects frames 1, 156, 2400. Edits propagate to every affected frame."]'
    )
  ).not.toBeNull();
  expect(grid.shadowRoot!.querySelector('[data-frame-id="frame-155"]')).toBeNull();
  viewport.scrollLeft = 3200;
  viewport.dispatchEvent(new Event('scroll'));
  await settle();
  expect(cells.shadowRoot!.querySelectorAll('button').length).toBeLessThan(80);
  expect(grid.shadowRoot!.querySelectorAll('button.cel').length).toBeLessThan(240);
  expect(grid.shadowRoot!.querySelectorAll('.collapsed-tag')).toHaveLength(3);
  const representative = cells.shadowRoot!.querySelector<HTMLButtonElement>(
    'button[data-frame-id="frame-100"]'
  )!;
  expect(representative.getAttribute('aria-description')).toBe('Shared cel affects frames 156.');
  representative.focus();
  await userEvent.keyboard('{ArrowRight}');
  expect(cells.shadowRoot!.activeElement?.getAttribute('aria-label')).toBe(
    'Frame 201, 100 milliseconds'
  );
});

it('keeps logical Tab order across a long render window and between layer rows', async () => {
  project(3000);
  const { grid } = await mount();
  const row = grid.shadowRoot!.querySelector('.grid-row')!;
  const buttons = [...row.querySelectorAll<HTMLButtonElement>('button')];
  const edge = buttons.find((button, index) => {
    const next = buttons[index + 1];
    return next && next.getBoundingClientRect().left - button.getBoundingClientRect().left > 32;
  })!;
  const frame = Number(edge.dataset.frameId!.slice(6));
  edge.focus({ preventScroll: true });
  await userEvent.keyboard('{Tab}');
  await settle();
  expect(grid.shadowRoot!.activeElement?.getAttribute('aria-label')).toBe(
    `Layer 3, frame ${frame + 2}`
  );
  await userEvent.keyboard('{Shift>}{Tab}{/Shift}');
  await settle();
  expect(grid.shadowRoot!.activeElement?.getAttribute('aria-label')).toBe(
    `Layer 3, frame ${frame + 1}`
  );

  const last = row.querySelector<HTMLButtonElement>('[aria-label="Layer 3, frame 3000"]')!;
  last.focus();
  await userEvent.keyboard('{Tab}');
  await settle();
  expect(grid.shadowRoot!.activeElement?.getAttribute('aria-label')).toBe('Layer 2, frame 1');
  await userEvent.keyboard('{Shift>}{Tab}{/Shift}');
  await settle();
  expect(grid.shadowRoot!.activeElement).toBe(last);
});
