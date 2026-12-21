import { signal } from '../core/signal';
import type { ProjectContext } from './project-context';

/** Ephemeral inspection only; no document or history writes. */
export function createFrameDifferenceStore(context: ProjectContext) {
  const held = signal(false);
  const latched = signal(false);
  const gestureActive = signal(false);
  const canvasActive = signal(false);
  const status = signal<{
    previous: number;
    current: number;
    added: number;
    removed: number;
    changed: number;
  } | null>(null);
  let snapshot: unknown[] | null = null;
  let canEnter = () => false;

  function identity(): unknown[] {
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

  function clear() {
    held.value = false;
    latched.value = false;
    snapshot = null;
    status.value = null;
  }

  function available() {
    return (
      !context.animation.isPlaying.value &&
      !gestureActive.value &&
      canEnter() &&
      context.animation.frames.value.findIndex(
        (frame) => frame.id === context.animation.currentFrameId.value
      ) > 0
    );
  }

  return {
    held,
    latched,
    gestureActive,
    canvasActive,
    status,
    setEntryGuard(guard: () => boolean) {
      canEnter = guard;
    },
    get available() {
      return available();
    },
    get active() {
      if (!held.value && !latched.value) return false;
      if (
        !available() ||
        !snapshot ||
        identity().some((value, index) => value !== snapshot![index])
      ) {
        clear();
        return false;
      }
      return true;
    },
    hold() {
      if (!available()) return;
      snapshot = identity();
      held.value = true;
    },
    release() {
      held.value = false;
    },
    toggle() {
      if (latched.value) {
        clear();
        return;
      }
      if (!available()) return;
      snapshot = identity();
      latched.value = true;
    },
    clear,
  };
}
