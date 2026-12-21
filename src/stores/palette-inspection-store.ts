import { signal } from '../core/signal';
import type { ProjectContext } from './project-context';

export function canvasInspectionIdentity(context: ProjectContext) {
  return [
    context.animation.currentFrameId.value,
    context.animation.frames.value,
    context.animation.cels.value,
    context.layers.layers.value,
    context.palette.mainColors.value,
    context.project.revision.value,
    context.project.width.value,
    context.project.height.value,
  ];
}

export function createPaletteInspectionStore(context: ProjectContext) {
  const selected = signal<number | null>(null);
  const count = signal<number | null>(null);
  let hover: number | null = null;
  let focus: number | null = null;
  let snapshot: unknown[] | null = null;
  let color = '';
  let frameId = '';

  function clear() {
    const wasActive = snapshot !== null;
    hover = focus = null;
    snapshot = null;
    selected.value = null;
    count.value = null;
    if (wasActive) context.dirtyRect.requestFullRedraw();
  }

  return {
    count,
    clear,
    get active() {
      if (selected.value === null) return null;
      if (
        context.animation.isPlaying.value ||
        context.frameDifferences.active ||
        !snapshot ||
        canvasInspectionIdentity(context).some((value, index) => value !== snapshot![index])
      ) {
        clear();
        return null;
      }
      return { index: selected.value, color, frameId };
    },
    setSource(source: 'hover' | 'focus', index: number | null) {
      if (context.animation.isPlaying.value || context.frameDifferences.active) {
        clear();
        return;
      }
      if (source === 'hover') hover = index;
      else focus = index;
      const next = hover ?? focus;
      if (next === selected.value) return;
      if (next === null) {
        clear();
        return;
      }
      color = context.palette.mainColors.value[next].toUpperCase();
      frameId = context.animation.currentFrameId.value;
      snapshot = canvasInspectionIdentity(context);
      count.value = null;
      selected.value = next;
    },
  };
}
