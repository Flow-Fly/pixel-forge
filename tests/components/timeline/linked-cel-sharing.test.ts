import { buildSharedCelPresentationIndex } from '../../../src/components/timeline/linked-cel-sharing';
import { afterEach, expect, it, vi } from 'vitest';
import '../../../src/components/timeline/pf-timeline-grid';
import type { PFTimelineGrid } from '../../../src/components/timeline/pf-timeline-grid';
import { createProjectContext, restoreDefaultProjectContext, setActiveProjectContext, type ProjectContext } from '../../../src/stores/project-context';

const contexts: ProjectContext[] = [];
afterEach(() => {
  document.body.replaceChildren();
  restoreDefaultProjectContext();
  for (const context of contexts.splice(0)) context.dispose();
  vi.restoreAllMocks();
});

it.each([1200, 12, 1])('collects 1,200 cels once per render with group size %i', async (groupSize) => {
  const context = createProjectContext();
  contexts.push(context);
  const layer = context.layers.layers.value[0];
  const original = [...context.animation.cels.value.values()][0];
  const frames = Array.from({ length: 1200 }, (_, order) => ({ id: `generated-${order}`, order, duration: 100 }));
  context.animation.frames.value = frames;
  const cels = new Map(frames.map((frame, index) => [context.animation.getCelKey(layer.id, frame.id), {
    ...original, frameId: frame.id, linkedCelId: groupSize === 1 ? undefined : `group-${Math.floor(index / groupSize)}`, linkType: 'hard' as const,
  }]));
  context.animation.cels.value = cels;
  context.animation.currentFrameId.value = frames[0].id;
  setActiveProjectContext(context);
  const sort = vi.spyOn(Array.prototype, 'sort');
  const join = vi.spyOn(Array.prototype, 'join');
  let snapshot: ReturnType<typeof buildSharedCelPresentationIndex>;
  let sortCount: number;
  let formatCount: number;
  try {
    snapshot = buildSharedCelPresentationIndex(context);
    sortCount = sort.mock.calls.length;
    formatCount = join.mock.calls.filter(([separator]) => separator === ', ').length;
  } finally {
    sort.mockRestore();
    join.mockRestore();
  }
  expect(sortCount).toBeLessThanOrEqual(groupSize === 1 ? 0 : 1200 / groupSize);
  expect(formatCount).toBeLessThanOrEqual(groupSize === 1 ? 0 : 1200 / groupSize);
  if (groupSize > 1) {
    expect(snapshot.get(context.animation.getCelKey(layer.id, frames[0].id)))
      .toBe(snapshot.get(context.animation.getCelKey(layer.id, frames[1].id)));
  }
  let visited = 0;
  const iterator = cels[Symbol.iterator].bind(cels);
  const entries = cels.entries.bind(cels);
  function* counted(source: ReturnType<typeof entries>) {
    for (const entry of source) { visited++; yield entry; }
  }
  vi.spyOn(cels, Symbol.iterator).mockImplementation(() => counted(iterator()));
  vi.spyOn(cels, 'entries').mockImplementation(() => counted(entries()));
  const grid = document.createElement('pf-timeline-grid') as PFTimelineGrid;
  document.body.append(grid);
  await grid.updateComplete;
  expect(visited).toBeLessThanOrEqual(1200);
  const buttons = grid.shadowRoot!.querySelectorAll('button.cel');
  expect(buttons).toHaveLength(1200);
  const groupLabels = Array.from({ length: 1200 / groupSize }, (_, group) =>
    Array.from({ length: groupSize }, (_, offset) => group * groupSize + offset + 1).join(', '),
  );
  for (let index = 0; index < buttons.length; index++) {
    const affected = groupLabels[Math.floor(index / groupSize)];
    expect(buttons[index].getAttribute('aria-label')).toBe(groupSize === 1
      ? `${layer.name}, frame ${index + 1}`
      : `${layer.name}, frame ${index + 1}. Shared cel — affects frames ${affected}. Edits propagate to every affected frame.`);
  }
  visited = 0;
  grid.requestUpdate();
  await grid.updateComplete;
  expect(visited).toBeLessThanOrEqual(1200);
});

it('rebuilds canonical duplicate-name labels after layer/frame reorder and cel replacement', () => {
  const context = createProjectContext();
  contexts.push(context);
  const firstLayer = context.layers.layers.value[0];
  const secondLayer = { ...firstLayer, id: 'second-layer' };
  context.layers.layers.value = [firstLayer, secondLayer];
  const first = context.animation.frames.value[0];
  const second = { ...first, id: 'second-frame' };
  context.animation.frames.value = [first, second];
  const original = [...context.animation.cels.value.values()][0];
  const firstKey = context.animation.getCelKey(firstLayer.id, first.id);
  const secondKey = context.animation.getCelKey(secondLayer.id, first.id);
  const thirdKey = context.animation.getCelKey(firstLayer.id, second.id);
  context.animation.cels.value = new Map([
    [thirdKey, { ...original, frameId: second.id, linkedCelId: 'group', linkType: 'hard' }],
    [secondKey, { ...original, layerId: secondLayer.id, linkedCelId: 'group', linkType: 'hard' }],
    [firstKey, { ...original, linkedCelId: 'group', linkType: 'hard' }],
  ]);
  const snapshot = buildSharedCelPresentationIndex(context);
  expect(snapshot.get(firstKey)?.affectedFrames).toBe(`1 (${firstLayer.name}, layer 1), 1 (${firstLayer.name}, layer 2), 2 (${firstLayer.name})`);
  expect(snapshot.get(firstKey)?.frameNumbers).toEqual([1, 1, 2]);
  context.layers.layers.value = [{ ...secondLayer, name: 'Renamed' }, firstLayer];
  context.animation.frames.value = [second, first];
  const reordered = buildSharedCelPresentationIndex(context);
  expect(reordered.get(firstKey)?.affectedFrames).toBe(`1 (${firstLayer.name}), 2 (Renamed), 2 (${firstLayer.name})`);
  expect(reordered.get(firstKey)).not.toBe(snapshot.get(firstKey));
  context.animation.cels.value = new Map([...context.animation.cels.value].map(([key, cel]) => [key, {
    ...cel, linkType: key === firstKey ? 'hard' as const : 'soft' as const,
  }]));
  expect(buildSharedCelPresentationIndex(context).size).toBe(0);
  expect(snapshot.get(firstKey)?.frameNumbers).toEqual([1, 1, 2]);
});
