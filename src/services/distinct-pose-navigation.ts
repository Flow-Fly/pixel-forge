import type { ProjectContext } from '../stores/project-context';
import { isRuntimeEmptyCel } from '../stores/animation/empty-cel';
import { createArtworkCompositionPlan, drawArtworkComposition, type ArtworkCompositionPlan, type ArtworkCompositionStep } from './export-composition';

/** Compare only the captured active layer; storage/link identity never defines a pose. */
export function navigateDistinctPose(context: ProjectContext, direction: -1 | 1): void {
  const animation = context.animation;
  const frames = animation.frames.value;
  const currentFrameId = animation.currentFrameId.value;
  const activeLayerId = context.layers.activeLayerId.value;
  const current = frames.findIndex(frame => frame.id === currentFrameId);
  const layer = context.layers.layers.value.find(layer => layer.id === activeLayerId);
  if (animation.isPlaying.value || current < 0 || !layer || layer.type === 'reference') return;
  const cels = animation.cels.value;
  const width = context.project.width.value;
  const height = context.project.height.value;
  const planFor = (frameId: string) => {
    const plan = createArtworkCompositionPlan({ frameId, layers: [layer], cels, getCelKey: animation.getCelKey });
    const cel = cels.get(animation.getCelKey(layer.id, frameId));
    const step = plan.steps[0];
    if (step && (step.alpha === 0 || (step.kind !== 'text' && cel && isRuntimeEmptyCel(cel)))) {
      return { frameId, steps: [] };
    }
    return plan;
  };
  const baseline = planFor(frames[current].id);
  let baselinePixels: Uint8ClampedArray | undefined;
  let scratch: CanvasRenderingContext2D | undefined;
  const pixels = (plan: ArtworkCompositionPlan) => {
    if (!scratch) {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      scratch = canvas.getContext('2d', { willReadFrequently: true })!;
    }
    scratch.clearRect(0, 0, width, height);
    drawArtworkComposition(scratch, plan);
    return scratch.getImageData(0, 0, width, height).data;
  };
  for (let index = current + direction; index >= 0 && index < frames.length; index += direction) {
    const candidate = planFor(frames[index].id);
    const a = baseline.steps[0];
    const b = candidate.steps[0];
    if (sharedRender(a, b)) continue;
    baselinePixels ??= pixels(baseline);
    const candidatePixels = pixels(candidate);
    if (pixelsEqual(baselinePixels, candidatePixels)) continue;
    animation.goToFrame(frames[index].id);
    animation.poseRevealFrameId.value = frames[index].id;
    return;
  }
}

function sharedRender(a?: ArtworkCompositionStep, b?: ArtworkCompositionStep): boolean {
  if (!a || !b) return a === b;
  if (a.kind === 'text' || b.kind === 'text') return false;
  return a.canvas === b.canvas && a.alpha === b.alpha && a.compositeOperation === b.compositeOperation;
}

function pixelsEqual(a: Uint8ClampedArray, b: Uint8ClampedArray): boolean {
  for (let offset = 0; offset < a.length; offset++) {
    if (a[offset] !== b[offset]) return false;
  }
  return true;
}
