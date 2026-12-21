import type { Cel, Frame, FrameTag } from '../types/animation';
import type { Layer } from '../types/layer';
import type { ProjectCompatibilityDiagnostics, ProjectFile } from '../types/project';
import { loadImageDataToCanvas } from '../utils/canvas-binary';
import { buildIndexBufferFromCanvas, rebuildCanvasFromIndices } from '../utils/indexed-color';
import { markRuntimeEmptyCanvas } from '../stores/animation/empty-cel';
import { addOpaqueCanvasColors } from '../stores/animation/index-buffer';
import { getCelKey } from '../stores/animation/types';
import { buildColorMaps, getColorIndex, getColorByIndex, findClosestColorIndex } from '../stores/palette/indexed-color';
import { MAX_PALETTE_SIZE } from '../stores/palette/types';
import { hasProjectImageData } from './project-data';

export interface PreparedProjectAnimation {
  frames: Frame[];
  cels: Map<string, Cel>;
  currentFrameId: string;
  fps: number;
  tags: FrameTag[];
}

export async function prepareProjectForLoad(file: ProjectFile, isDisposed: () => boolean) {
  const rasterJobs: Array<{ data: Uint8Array; canvas: HTMLCanvasElement }> = [];
  let preparedCount = 0;
  const layers: Layer[] = [];
  for (const source of file.layers) {
    const layer: Layer = {
      id: source.id, name: source.name, type: source.type,
      visible: source.visible, locked: source.locked, opacity: source.opacity,
      blendMode: source.blendMode || 'normal', parentId: source.parentId,
      continuous: source.continuous || false,
      ...(source.type === 'text' && { textData: source.textData }),
    };
    if (source.type === 'reference') {
      layer.referenceData = source.referenceData
        ? { ...source.referenceData, position: source.referenceData.position ?? 'below' }
        : { bytes: new Uint8Array(0), mimeType: 'application/octet-stream', x: 0, y: 0, scale: 1, position: 'below' };
    } else if (source.type !== 'group') {
      layer.canvas = createLoadCanvas(file);
      if (hasProjectImageData(source.data)) rasterJobs.push({ data: source.data, canvas: layer.canvas });
    }
    layers.push(layer);
    if (++preparedCount % 64 === 0) await yieldProjectLoad(isDisposed);
  }
  const emptyCanvas = markRuntimeEmptyCanvas(createLoadCanvas(file));
  const frames: Frame[] = [];
  const cels = new Map<string, Cel>();
  const groups = new Map<string, Cel[]>();
  const indexedCels: Array<{ cel: Cel; hasImage: boolean }> = [];
  const legacyCels: Cel[] = [];
  for (const source of file.frames) {
    frames.push({ id: source.id, order: frames.length, duration: source.duration });
    const storedByLayer = new Map(source.cels.map(cel => [cel.layerId, cel]));
    for (const layer of layers) {
      if (layer.type === 'reference') continue;
      cels.set(getCelKey(layer.id, source.id), {
        id: storedByLayer.get(layer.id)?.id ?? crypto.randomUUID(), layerId: layer.id, frameId: source.id, canvas: emptyCanvas,
      });
      if (++preparedCount % 64 === 0) await yieldProjectLoad(isDisposed);
    }
    for (const stored of source.cels) {
      const cel = cels.get(getCelKey(stored.layerId, source.id));
      if (!cel) continue;
      cel.id = stored.id;
      cel.opacity = stored.opacity;
      const hasImage = hasProjectImageData(stored.data);
      if (hasImage || stored.indexData?.length || stored.linkedCelId || stored.textCelData) {
        cel.canvas = createLoadCanvas(file);
      }
      if (hasImage) rasterJobs.push({ data: stored.data, canvas: cel.canvas });
      if (stored.indexData) {
        cel.indexBuffer = new Uint8Array(stored.indexData);
        indexedCels.push({ cel, hasImage });
      } else if (hasImage && !file.palette) {
        legacyCels.push(cel);
      }
      if (stored.textCelData) cel.textCelData = { ...stored.textCelData };
      if (stored.linkedCelId) {
        cel.linkedCelId = stored.linkedCelId;
        cel.linkType = stored.linkType ?? 'soft';
        const members = groups.get(stored.linkedCelId) ?? [];
        members.push(cel);
        groups.set(stored.linkedCelId, members);
      }
      if (++preparedCount % 64 === 0) await yieldProjectLoad(isDisposed);
    }
    if (++preparedCount % 64 === 0) await yieldProjectLoad(isDisposed);
  }
  for (let offset = 0; offset < rasterJobs.length; offset += 8) {
    if (isDisposed()) throw new Error('Project was disposed during load');
    const results = await Promise.allSettled(rasterJobs.slice(offset, offset + 8).map(job =>
      loadImageDataToCanvas(job.data, job.canvas)
    ));
    const failure = results.find(result => result.status === 'rejected');
    if (failure?.status === 'rejected') throw failure.reason;
    if (offset + 8 < rasterJobs.length) await yieldProjectLoad(isDisposed);
  }
  const animation: PreparedProjectAnimation = {
    frames, cels, currentFrameId: frames[file.animation.currentFrameIndex]?.id ?? frames[0]?.id ?? '',
    fps: file.animation.fps, tags: file.tags ?? [],
  };
  return { layers, animation, indexedCels, legacyCels, groups };
}

export async function finishPreparedProject(
  prepared: Awaited<ReturnType<typeof prepareProjectForLoad>>,
  colors: string[],
  isDisposed: () => boolean,
): Promise<Set<string>> {
  let completed = 0;
  const { colorToIndex } = buildColorMaps(colors);
  const palette = {
    getColorIndex: (color: string) => getColorIndex(color, colorToIndex),
    getColorByIndex: (index: number) => getColorByIndex(index, colors),
    findClosestColorIndex: (color: string) => findClosestColorIndex(color, colors),
    getOrAddColor: (color: string) => {
      const existing = getColorIndex(color, colorToIndex);
      if (existing) return existing;
      if (colors.length >= MAX_PALETTE_SIZE) return findClosestColorIndex(color, colors);
      colors.push(color);
      colorToIndex.set(color, colors.length);
      return colors.length;
    },
  };
  for (const cel of prepared.legacyCels) {
    cel.indexBuffer = buildIndexBufferFromCanvas(cel.canvas, palette, true);
    if (++completed % 64 === 0) await yieldProjectLoad(isDisposed);
  }
  for (const { cel, hasImage } of prepared.indexedCels) {
    if (!hasImage && !cel.textCelData) rebuildCanvasFromIndices(cel.canvas, cel.indexBuffer!, colors);
    if (++completed % 64 === 0) await yieldProjectLoad(isDisposed);
  }
  for (const members of prepared.groups.values()) {
    const source = members[0];
    for (const cel of members) {
      cel.canvas = source.canvas;
      cel.indexBuffer = source.indexBuffer;
      cel.linkType = source.linkType;
      if (++completed % 64 === 0) await yieldProjectLoad(isDisposed);
    }
  }
  const usedColors = new Set<string>();
  const scanned = new Set<HTMLCanvasElement>();
  for (const cel of prepared.animation.cels.values()) {
    if (!cel.textCelData && !scanned.has(cel.canvas)) {
      scanned.add(cel.canvas);
      addOpaqueCanvasColors(cel.canvas, usedColors);
    }
    if (++completed % 64 === 0) await yieldProjectLoad(isDisposed);
  }
  if (isDisposed()) throw new Error('Project was disposed during load');
  return usedColors;
}

async function yieldProjectLoad(isDisposed: () => boolean): Promise<void> {
  // MessageChannel yields to browser tasks without hidden-tab timer throttling.
  await new Promise<void>(resolve => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      channel.port2.close();
      resolve();
    };
    channel.port2.postMessage(null);
  });
  if (isDisposed()) throw new Error('Project was disposed during load');
}

function createLoadCanvas(file: ProjectFile): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = file.width;
  canvas.height = file.height;
  const context = canvas.getContext('2d', { alpha: true, willReadFrequently: true });
  if (!context) throw new Error('Unable to prepare project canvas');
  context.imageSmoothingEnabled = false;
  return canvas;
}

const COMPATIBILITY_WARNING_LAYER_LIMIT = 3;
const COMPATIBILITY_WARNING_LAYER_ID_LIMIT = 40;
const COMPATIBILITY_WARNING_MESSAGE_LIMIT = 240;

export function dispatchProjectCompatibilityWarning(
  diagnostics: ProjectCompatibilityDiagnostics
): void {
  const message = describeProjectCompatibilityWarning(diagnostics);
  if (!message || typeof window === 'undefined') return;

  window.dispatchEvent(
    new CustomEvent('show-warning-toast', {
      detail: { message, persistent: true },
    })
  );
}

function describeProjectCompatibilityWarning(
  diagnostics: ProjectCompatibilityDiagnostics
): string | null {
  const repairedLayerIds = diagnostics.repairedParentLayerIds;
  if (repairedLayerIds.length > 0) {
    const visibleLayerIds = repairedLayerIds
      .slice(0, COMPATIBILITY_WARNING_LAYER_LIMIT)
      .map(limitCompatibilityWarningLayerId)
      .join(', ');
    const hiddenCount = repairedLayerIds.length - COMPATIBILITY_WARNING_LAYER_LIMIT;
    const remaining = hiddenCount > 0 ? `, and ${hiddenCount} more` : '';
    return limitCompatibilityWarningMessage(
      `Repaired invalid group links for layers: ${visibleLayerIds}${remaining}.`
    );
  }

  const repairedCelCount = diagnostics.repairedCelIds.length;
  const repairedPaletteEntryCount = diagnostics.repairedPaletteEntryIds.length;
  if (repairedCelCount === 0 && repairedPaletteEntryCount === 0) return null;

  return limitCompatibilityWarningMessage(
    `Repaired project identities: ${repairedCelCount} cels and ${repairedPaletteEntryCount} palette entries.`
  );
}

function limitCompatibilityWarningLayerId(layerId: string): string {
  if (layerId.length <= COMPATIBILITY_WARNING_LAYER_ID_LIMIT) return layerId;
  return `${layerId.slice(0, COMPATIBILITY_WARNING_LAYER_ID_LIMIT - 1)}…`;
}

function limitCompatibilityWarningMessage(message: string): string {
  if (message.length <= COMPATIBILITY_WARNING_MESSAGE_LIMIT) return message;
  return `${message.slice(0, COMPATIBILITY_WARNING_MESSAGE_LIMIT - 1)}…`;
}
