import type { Cel, Frame, FrameTag } from '../types/animation';
import type { Layer } from '../types/layer';
import type { ProjectCelFile, ProjectFrameFile, ProjectLayerFile, ProjectCompatibilityDiagnostics, ProjectFile } from '../types/project';
import { loadImageDataToCanvas } from '../utils/canvas-binary';
import { buildIndexBufferFromCanvas, rebuildCanvasFromIndices } from '../utils/indexed-color';
import { markRuntimeEmptyCanvas } from '../stores/animation/empty-cel';
import { addCanvasRgbColors } from '../stores/animation/index-buffer';
import { getCelKey } from '../stores/animation/types';
import { createLocalPaletteLookup } from '../stores/palette/indexed-color';
import { hasProjectImageData } from './project-data';

export interface PreparedProjectAnimation {
  frames: Frame[];
  cels: Map<string, Cel>;
  currentFrameId: string;
  fps: number;
  tags: FrameTag[];
}

type RasterJob = { data: Uint8Array; canvas: HTMLCanvasElement };
type PreparedProject = {
  layers: Layer[];
  animation: PreparedProjectAnimation;
  indexOnlyCels: Cel[];
  legacyCels: Cel[];
  groups: Map<string, Cel[]>;
};

export async function prepareProjectForLoad(file: ProjectFile, isDisposed: () => boolean): Promise<PreparedProject> {
  const rasterJobs: RasterJob[] = [];
  const prepared: PreparedProject = {
    layers: [],
    animation: {
      frames: [], cels: new Map(),
      currentFrameId: file.frames[file.animation.currentFrameIndex]?.id ?? file.frames[0]?.id ?? '',
      fps: file.animation.fps, tags: file.tags ?? [],
    },
    indexOnlyCels: [], legacyCels: [], groups: new Map(),
  };
  for (const source of file.layers) {
    prepared.layers.push(prepareLayer(source, file, rasterJobs));
    if (prepared.layers.length % 64 === 0) await yieldProjectLoad(isDisposed);
  }
  const emptyCanvas = markRuntimeEmptyCanvas(createLoadCanvas(file));
  for (const source of file.frames) {
    await prepareFrame(source, file, emptyCanvas, prepared, rasterJobs, isDisposed);
    if (prepared.animation.frames.length % 64 === 0) await yieldProjectLoad(isDisposed);
  }
  await decodeRasters(rasterJobs, isDisposed);
  return prepared;
}

function prepareLayer(source: ProjectLayerFile, file: ProjectFile, rasterJobs: RasterJob[]): Layer {
  const layer: Layer = {
    id: source.id, name: source.name, type: source.type,
    visible: source.visible, locked: source.locked, opacity: source.opacity,
    blendMode: source.blendMode || 'normal', parentId: source.parentId,
    continuous: source.continuous || false,
  };
  if (source.type === 'text') layer.textData = source.textData;
  if (source.type === 'reference') {
    layer.referenceData = source.referenceData
      ? { ...source.referenceData, position: source.referenceData.position ?? 'below' }
      : { bytes: new Uint8Array(0), mimeType: 'application/octet-stream', x: 0, y: 0, scale: 1, position: 'below' };
  } else if (source.type !== 'group') {
    layer.canvas = createLoadCanvas(file);
    if (hasProjectImageData(source.data)) rasterJobs.push({ data: source.data, canvas: layer.canvas });
  }
  return layer;
}

async function prepareFrame(
  source: ProjectFrameFile, file: ProjectFile, emptyCanvas: HTMLCanvasElement,
  prepared: PreparedProject, rasterJobs: RasterJob[], isDisposed: () => boolean,
): Promise<void> {
  const { frames, cels } = prepared.animation;
  frames.push({ id: source.id, order: frames.length, duration: source.duration });
  const storedByLayer = new Map(source.cels.map(cel => [cel.layerId, cel]));
  let count = 0;
  for (const layer of prepared.layers) {
    if (layer.type === 'reference') continue;
    cels.set(getCelKey(layer.id, source.id), {
      id: storedByLayer.get(layer.id)?.id ?? crypto.randomUUID(),
      layerId: layer.id, frameId: source.id, canvas: emptyCanvas,
    });
    if (++count % 64 === 0) await yieldProjectLoad(isDisposed);
  }
  for (const stored of source.cels) {
    const cel = cels.get(getCelKey(stored.layerId, source.id));
    if (cel) prepareStoredCel(stored, cel, file, prepared, rasterJobs);
    if (++count % 64 === 0) await yieldProjectLoad(isDisposed);
  }
}

function prepareStoredCel(
  stored: ProjectCelFile, cel: Cel, file: ProjectFile,
  prepared: PreparedProject, rasterJobs: RasterJob[],
): void {
  cel.id = stored.id;
  cel.opacity = stored.opacity;
  const hasImage = hasProjectImageData(stored.data);
  if (hasImage || stored.indexData?.length || stored.linkedCelId || stored.textCelData) {
    cel.canvas = createLoadCanvas(file);
  }
  if (hasImage) rasterJobs.push({ data: stored.data, canvas: cel.canvas });
  prepareCelIndices(stored, cel, hasImage, file.palette === undefined, prepared);
  if (stored.textCelData) cel.textCelData = { ...stored.textCelData };
  trackPreparedLink(stored, cel, prepared.groups);
}

function prepareCelIndices(stored: ProjectCelFile, cel: Cel, hasImage: boolean, deriveLegacy: boolean, prepared: PreparedProject): void {
  if (stored.indexData) {
    cel.indexBuffer = new Uint8Array(stored.indexData);
    if (!hasImage && !stored.textCelData) prepared.indexOnlyCels.push(cel);
  } else if (hasImage && deriveLegacy) {
    prepared.legacyCels.push(cel);
  }
}

function trackPreparedLink(stored: ProjectCelFile, cel: Cel, groups: Map<string, Cel[]>): void {
  if (!stored.linkedCelId) return;
  cel.linkedCelId = stored.linkedCelId;
  cel.linkType = stored.linkType ?? 'soft';
  const members = groups.get(stored.linkedCelId) ?? [];
  members.push(cel);
  groups.set(stored.linkedCelId, members);
}

async function decodeRasters(rasterJobs: RasterJob[], isDisposed: () => boolean): Promise<void> {
  for (let offset = 0; offset < rasterJobs.length; offset += 8) {
    if (isDisposed()) throw new Error('Project was disposed during load');
    const results = await Promise.allSettled(rasterJobs.slice(offset, offset + 8).map(job =>
      loadImageDataToCanvas(job.data, job.canvas)
    ));
    const failure = results.find(result => result.status === 'rejected');
    if (failure?.status === 'rejected') throw failure.reason;
    if (offset + 8 < rasterJobs.length) await yieldProjectLoad(isDisposed);
  }
}

export async function finishPreparedProject(
  prepared: PreparedProject, colors: string[], isDisposed: () => boolean,
): Promise<Set<string>> {
  await restorePreparedIndices(prepared, colors, isDisposed);
  await restorePreparedLinks(prepared.groups, isDisposed);
  const usedColors = await scanPreparedColors(prepared.animation.cels, isDisposed);
  if (isDisposed()) throw new Error('Project was disposed during load');
  return usedColors;
}

async function restorePreparedIndices(prepared: PreparedProject, colors: string[], isDisposed: () => boolean): Promise<void> {
  const palette = createLocalPaletteLookup(colors);
  let count = 0;
  for (const cel of prepared.legacyCels) {
    cel.indexBuffer = buildIndexBufferFromCanvas(cel.canvas, palette, true);
    if (++count % 64 === 0) await yieldProjectLoad(isDisposed);
  }
  for (const cel of prepared.indexOnlyCels) {
    if (!cel.canvas.getContext('2d')) throw new Error('Unable to restore indexed project canvas');
    rebuildCanvasFromIndices(cel.canvas, cel.indexBuffer!, colors);
    if (++count % 64 === 0) await yieldProjectLoad(isDisposed);
  }
}

async function restorePreparedLinks(groups: Map<string, Cel[]>, isDisposed: () => boolean): Promise<void> {
  let count = 0;
  for (const members of groups.values()) {
    const source = members[0];
    for (const cel of members) {
      cel.canvas = source.canvas;
      cel.indexBuffer = source.indexBuffer;
      cel.linkType = source.linkType;
      if (++count % 64 === 0) await yieldProjectLoad(isDisposed);
    }
  }
}

async function scanPreparedColors(cels: Map<string, Cel>, isDisposed: () => boolean): Promise<Set<string>> {
  const colors = new Set<number>();
  const scanned = new Set<HTMLCanvasElement>();
  let count = 0;
  for (const cel of cels.values()) {
    if (!cel.textCelData && !scanned.has(cel.canvas)) {
      scanned.add(cel.canvas);
      addCanvasRgbColors(cel.canvas, colors);
    }
    if (++count % 64 === 0) await yieldProjectLoad(isDisposed);
  }
  const usedColors = new Set<string>();
  for (const color of colors) {
    usedColors.add(`#${color.toString(16).padStart(6, '0')}`);
    if (++count % 64 === 0) await yieldProjectLoad(isDisposed);
  }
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
  if (context) context.imageSmoothingEnabled = false;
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
