/**
 * Animation Store
 *
 * Central store for animation state management.
 * Delegates specialized operations to extracted modules.
 */

import type { PreparedProjectAnimation } from '../../serialization/project-load';
import { signal } from '../../core/signal';
import type { Frame, Cel, OnionSkinSettings, FrameTag } from '../../types/animation';
import type { Layer } from '../../types/layer';
import type { TextCelData } from '../../types/text';
import { type StoreRefs } from '../store-refs';
import type { createLayerStore } from '../layers-store';

// Import extracted modules
import type { PlaybackMode } from './types';
import { getCelKey } from './types';
import { isRuntimeEmptyCel, markRuntimeEmptyCanvas } from './empty-cel';
import * as indexBuffer from './index-buffer';
import * as paletteSync from './palette-sync';
import * as celSelection from './cel-selection';
import * as celLinking from './cel-linking';
import * as tagManager from './tag-manager';
import * as textCels from './text-cels';
import { createPlaybackEngine, type PlaybackEngine } from './playback';

type AnimationLayerStore = ReturnType<typeof createLayerStore>;
type AnimationPaletteStore = paletteSync.PaletteIndexLookup &
  indexBuffer.PaletteColorSource;

export interface AnimationStoreDependencies {
  layers: AnimationLayerStore;
  palette: AnimationPaletteStore;
  paletteEvents: EventTarget;
  refs: StoreRefs;
}

class AnimationStore {
  // ===== Core State (Signals) =====
  frames = signal<Frame[]>([]);
  cels = signal<Map<string, Cel>>(new Map());
  currentFrameId = signal<string>('');
  // Transient timeline scrubbing affects only the Preview panel.
  previewFrameId = signal<string | null>(null);
  poseRevealFrameId = signal<string | null>(null);
  isPlaying = signal<boolean>(false);
  fps = signal<number>(12);
  onionSkin = signal<OnionSkinSettings>({
    enabled: false,
    prevFrames: 1,
    nextFrames: 1,
    opacityStep: 0.5,
    tint: true
  });

  // Playback state
  playbackMode = signal<PlaybackMode>('all');
  activeTagId = signal<string | null>(null);
  tags = signal<FrameTag[]>([]);

  // UI state
  tagsExpanded = signal<boolean>(true);

  // Cel selection state
  selectedCelKeys = signal<Set<string>>(new Set());
  selectionAnchor = signal<{ layerId: string; frameId: string } | null>(null);

  // Tag resize preview state
  tagResizePreview = signal<{ tagId: string; previewStart: number; previewEnd: number } | null>(null);

  // ===== Private State =====
  private playbackEngine: PlaybackEngine;
  private readonly layers: AnimationLayerStore;
  private readonly palette: AnimationPaletteStore;
  private readonly paletteEvents: EventTarget;
  private sharedTransparentCanvas: HTMLCanvasElement | null = null;
  private readonly refs: StoreRefs;
  private cleanupPaletteSync: (() => void) | null = null;

  constructor(dependencies: AnimationStoreDependencies) {
    this.layers = dependencies.layers;
    this.palette = dependencies.palette;
    this.paletteEvents = dependencies.paletteEvents;
    this.refs = dependencies.refs;

    // Set up playback engine
    this.playbackEngine = createPlaybackEngine({
      getCurrentFrameId: () => this.currentFrameId.value,
      getFrames: () => this.frames.value,
      getTags: () => this.tags.value,
      goToFrame: (id) => this.goToFrame(id),
      getCurrentFrame: () => this.getCurrentFrame()
    });

    this.initialize();
    this.loadUIState();
  }

  // ===== Initialization =====

  private initialize() {
    const initialFrame: Frame = {
      id: crypto.randomUUID(),
      order: 0,
      duration: 100
    };
    this.frames.value = [initialFrame];
    this.initializeCelsForFrame(initialFrame.id);
    this.goToFrame(initialFrame.id);
  }

  private loadUIState() {
    const tagsExpanded = localStorage.getItem('pf-tags-expanded');
    if (tagsExpanded !== null) {
      this.tagsExpanded.value = tagsExpanded === 'true';
    }
  }

  private disposed = false;

  get isDisposed(): boolean { return this.disposed; }

  startPaletteSync() {
    this.disposed = false;
    if (this.cleanupPaletteSync) return;

    this.cleanupPaletteSync = paletteSync.startPaletteSync(
      this.paletteEvents,
      this.palette,
      () => this.cels.value,
      (newCels) => { this.cels.value = newCels; },
      () => this.rebuildAllCelCanvases()
    );
  }

  stopPaletteSync() {
    this.cleanupPaletteSync?.();
    this.cleanupPaletteSync = null;
  }

  // ===== Shared Transparent Canvas =====

  private getSharedTransparentCanvas(width: number, height: number): HTMLCanvasElement {
    if (
      !this.sharedTransparentCanvas ||
      this.sharedTransparentCanvas.width !== width ||
      this.sharedTransparentCanvas.height !== height
    ) {
      this.sharedTransparentCanvas = document.createElement('canvas');
      this.sharedTransparentCanvas.width = width;
      this.sharedTransparentCanvas.height = height;
      const ctx = this.sharedTransparentCanvas.getContext('2d', {
        alpha: true,
        willReadFrequently: true
      });
      if (ctx) {
        ctx.imageSmoothingEnabled = false;
      }
    }
    return markRuntimeEmptyCanvas(this.sharedTransparentCanvas);
  }

  // ===== Cel Key Helper =====

  getCelKey(layerId: string, frameId: string): string {
    return getCelKey(layerId, frameId);
  }

  getCelCanvas(frameId: string, layerId: string): HTMLCanvasElement | undefined {
    const key = getCelKey(layerId, frameId);
    return this.cels.value.get(key)?.canvas;
  }

  isRuntimeEmptyCel(cel: Cel): boolean {
    return isRuntimeEmptyCel(cel);
  }

  getEditableCelCanvas(layerId: string, frameId: string): HTMLCanvasElement | undefined {
    this.ensureUnlinkedForEdit(layerId, frameId);
    return this.cels.value.get(getCelKey(layerId, frameId))?.canvas;
  }

  commitProjectLoad(prepared: PreparedProjectAnimation): void {
    this.frames.value = prepared.frames;
    this.cels.value = prepared.cels;
    this.currentFrameId.value = prepared.currentFrameId;
    this.fps.value = prepared.fps;
    this.tags.value = prepared.tags;
    this.layers.layers.value = this.layers.layers.value.map(layer => {
      if (layer.type === 'reference') return layer;
      const cel = prepared.cels.get(getCelKey(layer.id, prepared.currentFrameId));
      return cel ? { ...layer, canvas: cel.canvas } : layer;
    });
  }

  // ===== Frame Management =====

  private initializeCelsForFrame(frameId: string) {
    const layers = this.layers.layers.value;
    const newCels = new Map(this.cels.value);
    const firstLayer = layers[0];
    const width = firstLayer?.canvas?.width ?? 64;
    const height = firstLayer?.canvas?.height ?? 64;
    const sharedCanvas = this.getSharedTransparentCanvas(width, height);

    layers.filter(layer => layer.type !== 'reference').forEach(layer => {
      const key = getCelKey(layer.id, frameId);
      if (!newCels.has(key)) {
        newCels.set(key, {
          id: crypto.randomUUID(),
          layerId: layer.id,
          frameId,
          canvas: sharedCanvas,
        });
      }
    });

    this.cels.value = newCels;
  }

  goToFrame(frameId: string) {
    this.currentFrameId.value = frameId;
    this.syncLayerCanvases();
  }

  syncLayerCanvases() {
    const frameId = this.currentFrameId.value;
    const layers = this.layers.layers.value;
    const cels = new Map(this.cels.value);
    let celsUpdated = false;

    layers.filter(layer => layer.type !== 'reference').forEach(layer => {
      const key = getCelKey(layer.id, frameId);
      let cel = cels.get(key);

      if (!cel) {
        const canvas = document.createElement('canvas');
        const size = this.refs.getCanvasSize();
        canvas.width = size.width;
        canvas.height = size.height;
        const ctx = canvas.getContext('2d', { alpha: true, willReadFrequently: true });
        if (ctx) {
          ctx.imageSmoothingEnabled = false;
          if (layer.canvas) {
            ctx.drawImage(layer.canvas, 0, 0);
          }
        }

        cel = {
          id: crypto.randomUUID(),
          layerId: layer.id,
          frameId,
          canvas
        };
        cels.set(key, cel);
        celsUpdated = true;
      }

      if (cel && layer.canvas !== cel.canvas) {
        this.layers.updateLayer(layer.id, { canvas: cel.canvas });
      }
    });

    if (celsUpdated) {
      this.cels.value = cels;
    }
  }

  addFrame(
    duplicate: boolean = true,
    sourceFrameId?: string,
    frameId?: string,
    applyLayerLinkPreference = true,
  ) {
    this.syncLayerCanvases();

    const frames = this.frames.value;
    const frameIdToUse = sourceFrameId ?? this.currentFrameId.value;
    const sourceFrameIndex = frames.findIndex(f => f.id === frameIdToUse);
    const insertIndex = sourceFrameIndex === -1 ? frames.length : sourceFrameIndex + 1;

    const newFrame: Frame = {
      id: frameId ?? crypto.randomUUID(),
      order: insertIndex,
      duration: 100
    };

    const newFrames = [
      ...frames.slice(0, insertIndex),
      newFrame,
      ...frames.slice(insertIndex)
    ];

    for (let i = insertIndex + 1; i < newFrames.length; i++) {
      newFrames[i] = { ...newFrames[i], order: i };
    }

    this.frames.value = newFrames;

    // Adjust tags for frame insertion
    this.tags.value = tagManager.adjustTagsForFrameInsert(this.tags.value, insertIndex);

    const layers = this.layers.layers.value;
    const cels = new Map(this.cels.value);
    const { width, height } = this.refs.getCanvasSize();
    const sharedCanvas = this.getSharedTransparentCanvas(width, height);

    layers
      .filter(layer => layer.type !== 'reference')
      .forEach(layer =>
        this.addCelForNewFrame(
          cels,
          layer,
          frameIdToUse,
          newFrame.id,
          sourceFrameIndex,
          duplicate || (applyLayerLinkPreference && layer.continuous === true),
          sharedCanvas
        )
      );

    this.cels.value = cels;

    this.goToFrame(newFrame.id);
    return newFrame.id;
  }

  private addCelForNewFrame(
    cels: Map<string, Cel>,
    layer: Layer,
    sourceFrameId: string,
    targetFrameId: string,
    sourceFrameIndex: number,
    shouldLink: boolean,
    sharedCanvas: HTMLCanvasElement
  ): void {
    const sourceKey = getCelKey(layer.id, sourceFrameId);
    const targetKey = getCelKey(layer.id, targetFrameId);
    const sourceCel = cels.get(sourceKey);

    if (shouldLink && sourceCel && sourceFrameIndex !== -1 && isRuntimeEmptyCel(sourceCel)) {
      cels.set(
        targetKey,
        this.createRuntimeEmptyCel(layer.id, targetFrameId, sourceCel.canvas, sourceCel.opacity)
      );
      return;
    }

    if (!shouldLink || !sourceCel || sourceFrameIndex === -1) {
      cels.set(targetKey, this.createRuntimeEmptyCel(layer.id, targetFrameId, sharedCanvas));
      return;
    }

    this.linkNewFrameCel(cels, layer, sourceKey, targetKey, targetFrameId, sourceCel);
  }

  private createRuntimeEmptyCel(
    layerId: string,
    frameId: string,
    canvas: HTMLCanvasElement,
    opacity?: number
  ): Cel {
    return {
      id: crypto.randomUUID(),
      layerId,
      frameId,
      canvas,
      ...(opacity !== undefined && { opacity }),
    };
  }

  private linkNewFrameCel(
    cels: Map<string, Cel>,
    layer: Layer,
    sourceKey: string,
    targetKey: string,
    targetFrameId: string,
    sourceCel: Cel
  ): void {
    const linkedCelId = sourceCel.linkedCelId ?? crypto.randomUUID();
    const linkType = layer.continuous ? 'hard' : (sourceCel.linkType ?? 'soft');

    if (!sourceCel.linkedCelId) {
      cels.set(sourceKey, { ...sourceCel, linkedCelId, linkType });
    }

    cels.set(targetKey, {
      id: crypto.randomUUID(),
      layerId: layer.id,
      frameId: targetFrameId,
      canvas: sourceCel.canvas,
      indexBuffer: sourceCel.indexBuffer,
      linkedCelId,
      linkType,
      opacity: sourceCel.opacity,
      textCelData: sourceCel.textCelData
    });
  }

  deleteFrame(frameId: string) {
    const frames = this.frames.value;
    if (frames.length <= 1) return;

    const frameIndex = frames.findIndex(f => f.id === frameId);
    if (frameIndex === -1) return;

    const newFrames = frames.filter(f => f.id !== frameId);

    const cels = new Map(this.cels.value);
    const layers = this.layers.layers.value;
    layers.filter(layer => layer.type !== 'reference').forEach(layer => {
      const key = getCelKey(layer.id, frameId);
      cels.delete(key);
    });
    this.cels.value = cels;

    this.frames.value = newFrames;

    // Adjust tags for frame deletion
    this.tags.value = tagManager.adjustTagsForFrameDelete(this.tags.value, frameIndex, newFrames.length);
    this.clearActiveTagIfMissing();

    if (this.currentFrameId.value === frameId) {
      const newIndex = Math.max(0, frameIndex - 1);
      this.goToFrame(newFrames[newIndex].id);
    }
  }

  // ===== Index Buffer (delegated) =====

  getCelIndexBuffer(layerId: string, frameId: string): Uint8Array | undefined {
    return indexBuffer.getCelIndexBuffer(this.cels.value, layerId, frameId);
  }

  ensureCelIndexBuffer(layerId: string, frameId: string): Uint8Array {
    this.getEditableCelCanvas(layerId, frameId);
    const result = indexBuffer.ensureCelIndexBuffer(
      this.cels.value,
      layerId,
      frameId,
      () => this.syncLayerCanvases(),
      this.palette,
      () => this.refs.getCanvasSize()
    );
    if (result.cels !== this.cels.value) {
      this.cels.value = result.cels;
    }
    return result.indexBuffer;
  }

  updateCelIndexBuffer(layerId: string, frameId: string, buffer: Uint8Array): void {
    this.cels.value = indexBuffer.updateCelIndexBuffer(
      this.cels.value,
      layerId,
      frameId,
      buffer,
      this.palette.colors.value,
    );
  }

  rebuildAllCelCanvases(): void {
    indexBuffer.rebuildAllCelCanvases(this.cels.value, this.palette.colors.value);
  }

  rebuildAllIndexBuffers(
    addMissingColors = false,
    options: { preserveUnindexed?: boolean } = {},
  ): void {
    this.cels.value = indexBuffer.rebuildAllIndexBuffers(
      this.cels.value,
      this.palette,
      addMissingColors,
      options,
    );
  }

  scanUsedColors(): Set<string> {
    return indexBuffer.scanUsedColors(this.cels.value, this.palette);
  }

  scanUsedColorsFromCanvas(): Set<string> {
    return indexBuffer.scanUsedColorsFromCanvas(this.cels.value);
  }

  scanPaletteIndexUsage(paletteIndex: number): indexBuffer.PaletteIndexUsage {
    return indexBuffer.scanPaletteIndexUsage(this.cels.value, paletteIndex);
  }

  // ===== Frame Navigation =====

  nextFrame() {
    const frames = this.frames.value;
    const currentIndex = frames.findIndex(f => f.id === this.currentFrameId.value);
    if (currentIndex < frames.length - 1) {
      this.goToFrame(frames[currentIndex + 1].id);
    }
  }

  prevFrame() {
    const frames = this.frames.value;
    const currentIndex = frames.findIndex(f => f.id === this.currentFrameId.value);
    if (currentIndex > 0) {
      this.goToFrame(frames[currentIndex - 1].id);
    }
  }

  goToFirstFrame() {
    const frames = this.frames.value;
    if (frames.length > 0) {
      this.goToFrame(frames[0].id);
    }
  }

  goToLastFrame() {
    const frames = this.frames.value;
    if (frames.length > 0) {
      this.goToFrame(frames[frames.length - 1].id);
    }
  }

  // ===== Playback (delegated to engine) =====

  togglePlayback() {
    const nowPlaying = this.playbackEngine.toggle();
    this.isPlaying.value = nowPlaying;
  }

  startPlayback() {
    this.playbackEngine.start();
    this.isPlaying.value = true;
  }

  stopPlayback() {
    this.playbackEngine.stop();
    this.isPlaying.value = false;
  }

  getCurrentFrame(): Frame | undefined {
    return this.frames.value.find(f => f.id === this.currentFrameId.value);
  }

  advanceFrame() {
    this.playbackEngine.advanceFrame();
  }

  setPlaybackMode(mode: PlaybackMode, tagId?: string) {
    this.playbackMode.value = mode;
    this.playbackEngine.playbackMode = mode;
    if (mode === 'tag' && tagId) {
      this.activeTagId.value = tagId;
      this.playbackEngine.activeTagId = tagId;
    } else if (mode === 'all') {
      this.activeTagId.value = null;
      this.playbackEngine.activeTagId = null;
    }
  }

  setFrameDuration(frameId: string, duration: number) {
    const frames = this.frames.value;
    const frameIndex = frames.findIndex(f => f.id === frameId);
    if (frameIndex === -1) return;

    const newFrames = [...frames];
    newFrames[frameIndex] = { ...frames[frameIndex], duration };
    this.frames.value = newFrames;
  }

  reorderFrame(fromIndex: number, toIndex: number) {
    const frames = [...this.frames.value];
    if (fromIndex < 0 || fromIndex >= frames.length) return;
    if (toIndex < 0 || toIndex >= frames.length) return;
    if (fromIndex === toIndex) return;

    const [removed] = frames.splice(fromIndex, 1);
    frames.splice(toIndex, 0, removed);
    frames.forEach((frame, idx) => { frame.order = idx; });

    this.frames.value = frames;
  }

  // ===== Frame Tags (delegated) =====

  addFrameTag(name: string, color: string, startFrameIndex: number, endFrameIndex: number): string | null {
    const result = tagManager.addFrameTag(
      this.tags.value,
      name,
      color,
      startFrameIndex,
      endFrameIndex,
      this.frames.value.length,
    );
    this.tags.value = result.tags;
    return result.tagId;
  }

  updateFrameTag(tagId: string, updates: Partial<Omit<FrameTag, 'id'>>): boolean {
    const result = tagManager.updateFrameTag(this.tags.value, tagId, updates, this.frames.value.length);
    this.tags.value = result.tags;
    return result.success;
  }

  toggleTagCollapsed(tagId: string) {
    this.tags.value = tagManager.toggleTagCollapsed(this.tags.value, tagId);
  }

  removeFrameTag(tagId: string) {
    this.tags.value = tagManager.removeFrameTag(this.tags.value, tagId);
    this.clearActiveTagIfMissing();
  }

  private clearActiveTagIfMissing(): void {
    const activeTagId = this.activeTagId.value;
    if (activeTagId && !this.tags.value.some((tag) => tag.id === activeTagId)) {
      this.activeTagId.value = null;
      this.playbackMode.value = 'all';
      this.playbackEngine.activeTagId = null;
      this.playbackEngine.playbackMode = 'all';
    }
  }

  getTagsForFrame(frameIndex: number): FrameTag[] {
    return tagManager.getTagsForFrame(this.tags.value, frameIndex);
  }

  // Legacy per-frame tag methods (kept for compatibility)
  addTag(frameId: string, name: string, color: string) {
    const frames = this.frames.value;
    const frameIndex = frames.findIndex(f => f.id === frameId);
    if (frameIndex === -1) return;

    const frame = frames[frameIndex];
    const newTag = { id: crypto.randomUUID(), name, color };
    const updatedFrame = { ...frame, tags: [...(frame.tags || []), newTag] };

    const newFrames = [...frames];
    newFrames[frameIndex] = updatedFrame;
    this.frames.value = newFrames;
  }

  removeTag(frameId: string, tagId: string) {
    const frames = this.frames.value;
    const frameIndex = frames.findIndex(f => f.id === frameId);
    if (frameIndex === -1) return;

    const frame = frames[frameIndex];
    if (!frame.tags) return;

    const updatedFrame = { ...frame, tags: frame.tags.filter(t => t.id !== tagId) };
    const newFrames = [...frames];
    newFrames[frameIndex] = updatedFrame;
    this.frames.value = newFrames;
  }

  // ===== UI State =====

  toggleTagsExpanded() {
    this.tagsExpanded.value = !this.tagsExpanded.value;
    localStorage.setItem('pf-tags-expanded', String(this.tagsExpanded.value));
  }

  setTagsExpanded(expanded: boolean) {
    this.tagsExpanded.value = expanded;
    localStorage.setItem('pf-tags-expanded', String(expanded));
  }

  setTagResizePreview(tagId: string | null, previewStart?: number, previewEnd?: number) {
    if (tagId === null) {
      this.tagResizePreview.value = null;
    } else {
      this.tagResizePreview.value = { tagId, previewStart: previewStart!, previewEnd: previewEnd! };
    }
  }

  // ===== Cel Selection (delegated) =====

  selectCel(layerId: string, frameId: string, additive: boolean = false) {
    const result = celSelection.selectCel(
      { selectedCelKeys: this.selectedCelKeys.value, selectionAnchor: this.selectionAnchor.value },
      layerId, frameId, additive
    );
    this.selectedCelKeys.value = result.selectedCelKeys;
  }

  deselectCel(layerId: string, frameId: string) {
    const result = celSelection.deselectCel(
      { selectedCelKeys: this.selectedCelKeys.value, selectionAnchor: this.selectionAnchor.value },
      layerId, frameId
    );
    this.selectedCelKeys.value = result.selectedCelKeys;
  }

  clearCelSelection() {
    this.selectedCelKeys.value = new Set();
  }

  setSelectionAnchor(layerId: string, frameId: string) {
    this.selectionAnchor.value = { layerId, frameId };
  }

  toggleCel(layerId: string, frameId: string) {
    const result = celSelection.toggleCel(
      { selectedCelKeys: this.selectedCelKeys.value, selectionAnchor: this.selectionAnchor.value },
      layerId, frameId
    );
    this.selectedCelKeys.value = result.selectedCelKeys;
  }

  selectCelRange(fromLayerId: string, fromFrameId: string, toLayerId: string, toFrameId: string) {
    this.selectedCelKeys.value = celSelection.selectCelRange(
      this.layers.layers.value,
      this.frames.value,
      fromLayerId, fromFrameId,
      toLayerId, toFrameId
    );
  }

  isCelSelected(layerId: string, frameId: string): boolean {
    return celSelection.isCelSelected(this.selectedCelKeys.value, layerId, frameId);
  }

  getSelectedCels(): Array<{ layerId: string; frameId: string }> {
    return celSelection.getSelectedCels(this.selectedCelKeys.value);
  }

  // ===== Cel Linking (delegated) =====

  linkCels(
    celKeys: string[],
    linkType: 'soft' | 'hard' = 'hard',
    suppliedLinkedCelId?: string,
  ): string | null {
    const result = celLinking.linkCels(this.cels.value, celKeys, linkType, suppliedLinkedCelId);
    this.cels.value = result.cels;
    return result.linkedCelId;
  }

  unlinkCels(celKeys: string[]) {
    this.cels.value = celLinking.unlinkCels(this.cels.value, celKeys);
  }

  getCelLinkGroup(linkedCelId: string): Array<{ key: string; cel: Cel }> {
    return celLinking.getCelLinkGroup(this.cels.value, linkedCelId);
  }

  ensureUnlinkedForEdit(layerId: string, frameId: string): boolean {
    const result = celLinking.ensureUnlinkedForEdit(
      this.cels.value,
      layerId, frameId,
      () => this.syncLayerCanvases()
    );
    if (result.cels !== this.cels.value) {
      this.cels.value = result.cels;
    }
    if (result.wasUnlinked) {
      this.syncLayerCanvases();
    }
    return result.wasUnlinked;
  }

  setCelOpacity(celKeys: string[], opacity: number) {
    this.cels.value = celLinking.setCelOpacity(this.cels.value, celKeys, opacity);
  }

  getLinkColor(linkedCelId: string): string {
    return celLinking.getLinkColor(linkedCelId);
  }

  // ===== Text Cels (delegated) =====

  getTextCelData(layerId: string, frameId: string): TextCelData | undefined {
    return textCels.getTextCelData(this.cels.value, layerId, frameId);
  }

  setTextCelData(layerId: string, frameId: string, data: TextCelData): void {
    this.cels.value = textCels.setTextCelData(this.cels.value, layerId, frameId, data);
  }

  updateTextCelData(layerId: string, frameId: string, updates: Partial<TextCelData>): void {
    this.cels.value = textCels.updateTextCelData(this.cels.value, layerId, frameId, updates);
  }

  clearTextCelData(layerId: string, frameId: string): void {
    this.cels.value = textCels.clearTextCelData(this.cels.value, layerId, frameId);
  }

  // ===== Lifecycle =====

  dispose() {
    this.disposed = true;
    this.stopPlayback();
    this.stopPaletteSync();
  }
}

export function createAnimationStore(dependencies: AnimationStoreDependencies) {
  const store = new AnimationStore(dependencies);
  dependencies.refs.registerAnimationSource(store);
  return store;
}
