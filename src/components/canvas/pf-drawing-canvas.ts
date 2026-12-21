import { inspectPalettePixels } from './palette-inspection';
import { compareFramePixels } from './frame-differences';
import { compositeFrame } from '../../utils/canvas-utils';
import { html, css, type PropertyValueMap } from 'lit';
import { customElement, property, query } from 'lit/decorators.js';
import { BaseComponent } from '../../core/base-component';
import { toolStore, type ToolType } from '../../stores/tools';
import { CommitFloatCommand } from '../../commands/selection-commands';
import { defaultProjectContext, type ProjectContext } from '../../stores/project-context';
import { renderScheduler } from '../../services/render-scheduler';
import { onionSkinCache } from '../../services/onion-skin-cache';
import { ReferenceBitmapCache } from '../../services/reference-bitmap-cache';
import {
  createReferenceLayerRenderPlan,
  type ReferenceLayerRenderPlan,
} from '../../services/reference-render-plan';
import { ReferenceViewportRenderer } from '../../services/reference-viewport-renderer';
import {
  createArtworkCompositionPlan,
  drawArtworkComposition,
  type ArtworkCompositionPlan,
} from '../../services/export-composition';
import { OptimizedDrawingCommand } from '../../commands/optimized-drawing-command';
import type { ModifierKeys, Point, ToolPreview } from '../../tools/base-tool';
import { ToolController } from '../../tools/tool-controller';
import { rectClamp, type Rect } from '../../types/geometry';
import type { Layer } from '../../types/layer';
import { extractIndexRegion } from '../../utils/buffer-region';
import {
  getFont,
  getCursorX,
  renderCursor,
  getDefaultFont,
} from '../../utils/pixel-fonts';
import { TextTool } from '../../tools/text-tool';
import { productTelemetry, type ProductEventDimensions } from '../../services/telemetry';

/** Tools that paint pixels on the active layer (vs. select/navigate). */
const DRAWING_TOOLS = [
  'pencil',
  'eraser',
  'fill',
  'gradient',
  'line',
  'rectangle',
  'ellipse',
] as const;

const DRAWING_TOOL_SET = new Set<ToolType>(DRAWING_TOOLS);
const SELECTION_TOOL_SET = new Set<ToolType>([
  'marquee-rect',
  'lasso',
  'polygonal-lasso',
  'magic-wand',
]);
const VIEWPORT_TOOL_SET = new Set<ToolType>(['hand', 'zoom']);
const LAYER_WARNING_TOOL_SET = new Set<ToolType>([...DRAWING_TOOLS, 'text']);

function telemetryDrawingTool(
  tool: ToolType
): ProductEventDimensions['first_drawing_action']['tool'] {
  switch (tool) {
    case 'pencil':
    case 'eraser':
    case 'fill':
      return tool;
    case 'line':
    case 'rectangle':
    case 'ellipse':
      return 'shape';
    default:
      return 'other';
  }
}

type EditableLayer = Layer & { canvas: HTMLCanvasElement };

interface StrokeTarget {
  layerId: string;
  layer: EditableLayer;
  context: CanvasRenderingContext2D;
}

interface ActiveLayerLookup {
  layerId: string | null;
  layer: Layer | undefined;
}

interface StrokeChange {
  previousRegion: Uint8ClampedArray;
  newRegion: Uint8ClampedArray;
}

@customElement('pf-drawing-canvas')
export class PFDrawingCanvas extends BaseComponent {
  @property({ type: Number }) width = 64;
  @property({ type: Number }) height = 64;

  @query('canvas') canvas!: HTMLCanvasElement;

  static styles = css`
    :host {
      display: block;
      position: relative;
      width: 100%;
      height: 100%;
      background-color: #151a21; /* Dark transparency base for canvas area */
      overflow: hidden;
      box-shadow:
        0 0 0 1px var(--pf-color-border),
        0 20px 70px rgba(0, 0, 0, 0.42);
    }

    canvas {
      position: absolute;
      top: 50%;
      left: 50%;
      transform: translate(-50%, -50%);
      image-rendering: pixelated;
      /* Transparent background - checkerboard pattern shows through from viewport */
      box-shadow: none;
      /* Cursor is set dynamically based on active tool */
      cursor: crosshair;
    }

    /* Inherit cursor from host during pan mode (set by viewport) */
    :host([pan-cursor='grab']) canvas {
      cursor: grab !important;
    }
    :host([pan-cursor='grabbing']) canvas {
      cursor: grabbing !important;
    }
  `;

  private ctx!: CanvasRenderingContext2D;
  private toolController!: ToolController;
  private previousImageData: ImageData | null = null;
  private context: ProjectContext = defaultProjectContext;
  private strokeContext: ProjectContext | null = null;

  // Index-buffer snapshot taken at stroke start, so the resulting command
  // can undo/redo palette indices along with the pixels
  private previousIndexSnapshot: Uint8Array | null = null;
  private strokeFrameId: string = '';
  private strokeTool: ToolType | null = null;
  private readonly referenceBitmapCache = new ReferenceBitmapCache();
  private readonly referenceViewportRenderer = new ReferenceViewportRenderer({
    cache: this.referenceBitmapCache,
    requestRedraw: () => this.requestReferenceRedraw(),
  });

  // Document-level event handlers for out-of-canvas tracking
  private boundDocumentMouseMove: ((e: MouseEvent) => void) | null = null;
  private boundDocumentMouseUp: ((e: MouseEvent) => void) | null = null;
  private isStrokeActive = false;
  private drawingPreview: ToolPreview | null = null;
  private readonly handleCancelActiveStrokeEvent = () => this.cancelActiveStroke();

  connectedCallback() {
    super.connectedCallback();
    window.addEventListener('pf-cancel-active-stroke', this.handleCancelActiveStrokeEvent);
    this.subscribeToActiveProjectContext((context) => {
      if (this.isStrokeActive && this.strokeContext !== context) {
        this.cancelActiveStroke();
      }
      this.context = context;
      if (!this.isStrokeActive) {
        this.strokeContext = null;
      }
      this.requestUpdate();
      this.scheduleCanvasRender(context);
    });
  }

  protected firstUpdated(
    _changedProperties: PropertyValueMap<any> | Map<PropertyKey, unknown>
  ): void {
    super.firstUpdated(_changedProperties);

    // Get context with performance hints
    this.ctx = this.canvas.getContext('2d', {
      alpha: true,
      desynchronized: true, // Hint for lower latency (may not be supported everywhere)
      willReadFrequently: false, // We mostly write, read only for history snapshots
    })!;

    // Explicit setting for pixel art - critical for crisp rendering
    this.ctx.imageSmoothingEnabled = false;
    this.toolController = new ToolController(this.ctx);
    this.toolController.setPreviewPresenter((preview) => this.setToolPreview(preview));

    // Initial tool load
    this.loadTool(toolStore.activeTool.value);

    // Initial render
    this.renderCanvas();
  }

  protected updated(_changedProperties: PropertyValueMap<any> | Map<PropertyKey, unknown>): void {
    super.updated(_changedProperties);

    // Check if tool changed
    const currentTool = toolStore.activeTool.value;
    if (!this.toolController.isActive(currentTool)) {
      this.loadTool(currentTool);
    }

    if (_changedProperties.has('width') || _changedProperties.has('height')) {
      this.resizeCanvas();
    }

    // Request full redraw for signal-triggered updates (layer visibility, frame changes, etc.)
    this.context.dirtyRect.requestFullRedraw();
    this.renderCanvas();
  }

  private async loadTool(toolName: ToolType) {
    if (this.isStrokeActive && !this.toolController.isActive(toolName)) {
      this.cancelActiveStroke();
    }
    this.commitFloatingSelectionForDrawingTool(toolName);

    const didLoadTool = await this.toolController.load(toolName);
    const cursor = this.toolController.cursor;
    if (didLoadTool && this.canvas && cursor) {
      // Set cursor based on tool (brush preview overlay shows alongside cursor)
      this.canvas.style.cursor = cursor;
    }
  }

  private commitFloatingSelectionForDrawingTool(toolName: ToolType) {
    if (!DRAWING_TOOL_SET.has(toolName)) return;

    const command = this.createCommitFloatCommand(this.context);
    if (command) {
      this.context.history.execute(command);
    }
  }

  private createCommitFloatCommand(context: ProjectContext): CommitFloatCommand | null {
    const state = context.selection.state.value;
    if (state.type !== 'floating') return null;

    const activeLayer = this.getActiveLayer(context).layer;
    if (!activeLayer?.canvas) return null;

    return new CommitFloatCommand(
      activeLayer.id,
      context.animation.currentFrameId.value,
      state.imageData,
      state.originalBounds,
      state.currentOffset,
      state.shape,
      state.mask,
      context
    );
  }

  resizeCanvas() {
    if (!this.canvas) return;

    // Set canvas to logical pixel dimensions
    // The viewport component handles zoom via CSS transform
    this.canvas.width = this.width;
    this.canvas.height = this.height;

    // Display size matches logical size - viewport scales it
    this.canvas.style.width = `${this.width}px`;
    this.canvas.style.height = `${this.height}px`;

    // Host matches canvas size
    this.style.width = `${this.width}px`;
    this.style.height = `${this.height}px`;

    // Re-apply context settings after resize (context may be reset)
    if (this.ctx) {
      this.ctx.imageSmoothingEnabled = false;
    }
  }

  renderCanvas(context: ProjectContext = this.context) {
    if (!this.ctx) return;
    if (context.frameDifferences.active) {
      this.renderFrameDifferences(context);
      return;
    }

    const inspection = context.paletteInspection.active;
    if (inspection) {
      if (context.paletteInspection.count.value === null) {
        const scratch = document.createElement('canvas');
        scratch.width = this.width;
        scratch.height = this.height;
        const target = scratch.getContext('2d')!;
        compositeFrame(inspection.frameId, target, { context });
        const pixels = target.getImageData(0, 0, this.width, this.height);
        const count = inspectPalettePixels(pixels, inspection.color);
        this.ctx.putImageData(pixels, 0, 0);
        context.paletteInspection.count.value = count;
      }
      return;
    }
    this.renderArtworkCanvas(context);
  }

  private renderFrameDifferences(context: ProjectContext) {
    const frames = context.animation.frames.value;
    const index = frames.findIndex(frame => frame.id === context.animation.currentFrameId.value);
    const scratch = document.createElement('canvas');
    scratch.width = this.width;
    scratch.height = this.height;
    const target = scratch.getContext('2d')!;
    compositeFrame(frames[index - 1].id, target, { context });
    const previous = target.getImageData(0, 0, this.width, this.height);
    compositeFrame(frames[index].id, target, { context });
    const result = compareFramePixels(previous, target.getImageData(0, 0, this.width, this.height));
    this.ctx.putImageData(result.pixels, 0, 0);
    const { added, removed, changed } = result.counts;
    context.frameDifferences.status.value = { previous: index, current: index + 1, added, removed, changed };
  }

  private renderArtworkCanvas(context: ProjectContext) {
    const referencePlan = createReferenceLayerRenderPlan(context.layers.layers.value);
    const hasReferences = this.hasReferenceEntries(referencePlan);
    const fullRedraw = context.dirtyRect.consumeFullRedraw() || hasReferences;
    const dirtyRect = fullRedraw ? null : context.dirtyRect.consumePendingDirty();
    if (fullRedraw && hasReferences) {
      context.dirtyRect.consumePendingDirty();
    }

    if (dirtyRect && !fullRedraw) {
      // Partial redraw - clip to dirty region
      this.ctx.save();
      this.ctx.beginPath();
      this.ctx.rect(dirtyRect.x, dirtyRect.y, dirtyRect.width, dirtyRect.height);
      this.ctx.clip();

      // Clear just the dirty region
      this.ctx.clearRect(dirtyRect.x, dirtyRect.y, dirtyRect.width, dirtyRect.height);

      // Render layers (clipped)
      this.renderLayers(context);

      this.ctx.restore();
    } else {
      // Full redraw
      this.ctx.clearRect(0, 0, this.width, this.height);

      // Draw onion skins if enabled (only on full redraw)
      this.drawOnionSkins(context);

      this.renderReferenceEntries(referencePlan.belowArtwork);

      // Render all layers
      this.renderLayers(context);

      this.renderReferenceEntries(referencePlan.aboveArtwork);
    }

    // Selection overlay always needs to be drawn
    this.drawSelection();
  }

  private hasReferenceEntries(plan: ReferenceLayerRenderPlan): boolean {
    return plan.belowArtwork.length > 0 || plan.aboveArtwork.length > 0;
  }

  private renderReferenceEntries(entries: ReferenceLayerRenderPlan['belowArtwork']) {
    if (entries.length === 0) return;

    this.referenceViewportRenderer.render(this.ctx, entries);
  }

  /**
   * Render visible layers. The caller owns any dirty-region clipping.
   */
  private renderLayers(context: ProjectContext) {
    const layers = context.layers.layers.value;
    const currentFrameId = context.animation.currentFrameId.value;

    const plan = createArtworkCompositionPlan({
      frameId: currentFrameId,
      layers,
      cels: context.animation.cels.value,
      getCelKey: context.animation.getCelKey,
    });

    drawArtworkComposition(this.ctx, this.applyToolPreview(plan, context, currentFrameId));
    this.renderTextCursor(currentFrameId, context);
  }

  /**
   * Render the editor-only text cursor above canonical artwork.
   */
  private renderTextCursor(frameId: string, context: ProjectContext) {
    const editingState = TextTool.editingState.value;
    if (![editingState.isEditing, editingState.cursorVisible, editingState.layerId].every(Boolean)) {
      return;
    }

    const layerId = editingState.layerId as string;
    const layer = context.layers.layers.value.find((l) => l.id === layerId);
    const textData = layer?.textData;
    if (![layer, layer?.type === 'text', textData].every(Boolean)) return;

    const textCelData = context.animation.getTextCelData(layerId, frameId);
    if (!textCelData) return;

    const { content, x, y } = textCelData;
    const { font: fontId, color } = textData!;
    const font = [getFont(fontId), getDefaultFont()].find(Boolean)!;

    const cursorX = getCursorX(content, editingState.cursorPosition, font, x);
    this.ctx.save();
    this.ctx.globalAlpha = 1;
    this.ctx.globalCompositeOperation = 'source-over';
    renderCursor(this.ctx, cursorX, y, font.charHeight, color);
    this.ctx.restore();
  }

  private applyToolPreview(
    plan: ArtworkCompositionPlan,
    context: ProjectContext,
    frameId: string,
  ): ArtworkCompositionPlan {
    const preview = this.drawingPreview;
    if (!preview || preview.projectId !== context.project.id.value ||
        preview.expectedRevision !== context.project.revision.value || preview.frameId !== frameId) {
      return plan;
    }
    const cel = context.animation.cels.value.get(context.animation.getCelKey(preview.layerId, frameId));
    if (!cel || (preview.celId && cel.id !== preview.celId)) return plan;
    return {
      ...plan,
      steps: plan.steps.map((step) => {
        if ((step.kind === 'image' || step.kind === 'group-cel') && step.layerId === preview.layerId) {
          return { ...step, canvas: preview.canvas };
        }
        return step;
      }),
    };
  }

  private drawOnionSkins(context: ProjectContext) {
    const { enabled, prevFrames, nextFrames, opacityStep, tint } =
      context.animation.onionSkin.value;
    if (!enabled) return;

    const frames = context.animation.frames.value;
    const currentFrameId = context.animation.currentFrameId.value;
    const currentIndex = frames.findIndex((f) => f.id === currentFrameId);
    if (currentIndex === -1) return;

    const activeLayerId = context.layers.activeLayerId.value;
    if (!activeLayerId) return;

    const cels = context.animation.cels.value;

    // Helper to draw a frame with onion skin effect
    const drawFrame = (index: number, isPrev: boolean, distance: number) => {
      if (index < 0 || index >= frames.length) return;

      const frame = frames[index];
      const key = context.animation.getCelKey(activeLayerId, frame.id);
      const cel = cels.get(key);

      if (cel && cel.canvas) {
        const opacity = Math.max(0.1, 1 - distance * opacityStep);
        const tintColor = isPrev ? '#ff0000' : '#0000ff';

        this.ctx.save();
        this.ctx.globalAlpha = opacity;

        if (tint) {
          // Try to get cached tinted bitmap (fast path)
          const cachedBitmap = onionSkinCache.getSync(cel.id, tintColor, opacity);

          if (cachedBitmap) {
            // Cache hit - draw the cached bitmap
            this.ctx.drawImage(cachedBitmap, 0, 0);
          } else {
            // Cache miss - use sync fallback and populate cache for next time
            const tempCanvas = document.createElement('canvas');
            tempCanvas.width = this.width;
            tempCanvas.height = this.height;
            const tempCtx = tempCanvas.getContext('2d')!;

            tempCtx.drawImage(cel.canvas, 0, 0);
            tempCtx.globalCompositeOperation = 'source-in';
            tempCtx.fillStyle = tintColor;
            tempCtx.fillRect(0, 0, this.width, this.height);

            this.ctx.drawImage(tempCanvas, 0, 0);

            // Async populate cache for next render (fire and forget)
            onionSkinCache.populate(cel.id, cel.canvas, tintColor, opacity);
          }
        } else {
          this.ctx.drawImage(cel.canvas, 0, 0);
        }

        this.ctx.restore();
      }
    };

    // Draw previous frames
    for (let i = 1; i <= prevFrames; i++) {
      drawFrame(currentIndex - i, true, i);
    }

    // Draw next frames
    for (let i = 1; i <= nextFrames; i++) {
      drawFrame(currentIndex + i, false, i);
    }
  }

  drawSelection() {
    // Selection rendering is now handled by pf-selection-overlay component
    // This method is kept for backwards compatibility but does nothing
  }

  private getCanvasCoordinates(e: MouseEvent): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    const scaleX = this.canvas.width / rect.width;
    const scaleY = this.canvas.height / rect.height;

    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    };
  }

  private getModifiers(e: MouseEvent): ModifierKeys {
    return {
      shift: e.shiftKey,
      ctrl: e.ctrlKey || e.metaKey,
      alt: e.altKey,
      button: e.button,
    };
  }

  /**
   * Clamp coordinates to canvas bounds for out-of-canvas tracking.
   */
  private clampToCanvas(x: number, y: number): { x: number; y: number } {
    return {
      x: Math.max(0, Math.min(this.canvas.width - 1, x)),
      y: Math.max(0, Math.min(this.canvas.height - 1, y)),
    };
  }

  private getClampedMousePoint(e: MouseEvent): Point {
    const point = this.getCanvasCoordinates(e);
    return this.clampToCanvas(point.x, point.y);
  }

  private emitCanvasCursor(point: Point) {
    const cursorEvent = new CustomEvent('canvas-cursor', {
      detail: { x: Math.floor(point.x), y: Math.floor(point.y) },
      bubbles: true,
      composed: true,
    });
    this.dispatchEvent(cursorEvent);
    window.dispatchEvent(cursorEvent);
  }

  private shouldSkipToolMovement(context: ProjectContext): boolean {
    return context.viewport.isSpacebarDown.value || context.viewport.isPanning.value;
  }

  private scheduleCanvasRender(context: ProjectContext = this.context) {
    renderScheduler.scheduleRender(() => {
      if (context !== this.context) return;
      this.renderCanvas(context);
    });
  }

  private requestReferenceRedraw() {
    this.context.dirtyRect.requestFullRedraw();
    this.scheduleCanvasRender(this.context);
  }

  /**
   * Clean up document-level listeners.
   */
  private cleanupDocumentListeners() {
    if (this.boundDocumentMouseMove) {
      document.removeEventListener('mousemove', this.boundDocumentMouseMove);
      this.boundDocumentMouseMove = null;
    }
    if (this.boundDocumentMouseUp) {
      document.removeEventListener('mouseup', this.boundDocumentMouseUp);
      this.boundDocumentMouseUp = null;
    }
    this.isStrokeActive = false;
  }

  private cancelActiveStroke() {
    if (!this.isStrokeActive) return;

    const context = this.strokeContext ?? this.context;
    this.toolController.onCancel();
    this.clearToolPreview();
    this.cleanupDocumentListeners();
    context.dirtyRect.resetStroke();
    context.dirtyRect.requestFullRedraw();
    this.clearStrokeSnapshots();
  }

  private setToolPreview(preview: ToolPreview | null) {
    if (preview && preview.projectId !== this.context.project.id.value) {
      this.clearToolPreview();
      return;
    }
    this.drawingPreview = preview;
    this.context.dirtyRect.requestFullRedraw();
    this.scheduleCanvasRender(this.context);
  }

  private clearToolPreview() {
    if (!this.drawingPreview) return;
    this.drawingPreview = null;
    this.context.dirtyRect.requestFullRedraw();
    this.scheduleCanvasRender(this.context);
  }

  disconnectedCallback() {
    this.context.frameDifferences.clear();
    this.context.paletteInspection.clear();
    window.removeEventListener('pf-cancel-active-stroke', this.handleCancelActiveStrokeEvent);
    this.cancelActiveStroke();
    this.clearToolPreview();
    super.disconnectedCallback();
    // Clean up any active document listeners when component is destroyed
    this.cleanupDocumentListeners();
    this.referenceBitmapCache.clear();
  }

  private handleMouseDown(e: MouseEvent) {
    if (this.context.frameDifferences.active) return;
    const context = this.context;
    const currentTool = toolStore.activeTool.value;
    if (!this.shouldHandleCanvasMouseDown(e, currentTool, context)) return;

    const target = this.getStrokeTarget(context);
    if (!target) {
      this.showLayerWarningForTool(currentTool, context);
      return;
    }

    this.startStroke(e, currentTool, target, context);
  }

  private shouldHandleCanvasMouseDown(
    e: MouseEvent,
    currentTool: ToolType,
    context: ProjectContext
  ): boolean {
    if (this.isPanGesture(e, context)) return false;
    if (VIEWPORT_TOOL_SET.has(currentTool)) return false;
    if (this.isQuickToolGesture(e, currentTool)) return false;
    return this.toolController.hasActiveTool;
  }

  private isPanGesture(e: MouseEvent, context: ProjectContext): boolean {
    return e.button === 1 || context.viewport.isSpacebarDown.value;
  }

  private isQuickToolGesture(e: MouseEvent, currentTool: ToolType): boolean {
    if (SELECTION_TOOL_SET.has(currentTool)) return false;
    return e.altKey || e.metaKey || e.ctrlKey;
  }

  private getStrokeTarget(context: ProjectContext): StrokeTarget | null {
    const { layerId, layer } = this.getActiveLayer(context);
    if (!layerId || !this.isEditableLayer(layer)) return null;

    const currentFrameId = context.animation.currentFrameId.value;
    const editableLayer = this.getLayerForEdit(context, layerId, layer, currentFrameId);
    const targetContext = editableLayer.canvas.getContext('2d');
    if (!targetContext) return null;

    return { layerId, layer: editableLayer, context: targetContext };
  }

  private getActiveLayer(context: ProjectContext): ActiveLayerLookup {
    const layerId = context.layers.activeLayerId.value;
    const layer = context.layers.layers.value.find((item) => item.id === layerId);
    return { layerId, layer };
  }

  private isEditableLayer(layer: Layer | undefined): layer is EditableLayer {
    if (layer?.type === 'reference') return false;
    if (!layer?.canvas) return false;
    return !layer.locked && layer.visible;
  }

  private getLayerForEdit(
    context: ProjectContext,
    layerId: string,
    layer: EditableLayer,
    frameId: string
  ): EditableLayer {
    const wasUnlinked = context.animation.ensureUnlinkedForEdit(layerId, frameId);
    if (!wasUnlinked) return layer;

    const freshLayer = context.layers.layers.value.find((item) => item.id === layerId);
    return this.isEditableLayer(freshLayer) ? freshLayer : layer;
  }

  private startStroke(
    e: MouseEvent,
    currentTool: ToolType,
    target: StrokeTarget,
    context: ProjectContext
  ) {
    const point = this.getCanvasCoordinates(e);
    const modifiers = this.getModifiers(e);

    this.strokeContext = context;
    this.strokeTool = currentTool;
    if (!this.toolController.ownsProjectTransaction) {
      this.captureStrokeSnapshot(target, currentTool, context);
    }
    context.dirtyRect.resetStroke();
    this.toolController.onDown(target.context, context, point, modifiers);
    this.attachDocumentListeners();
    this.scheduleCanvasRender(context);
  }

  private captureStrokeSnapshot(target: StrokeTarget, toolName: ToolType, context: ProjectContext) {
    this.previousImageData = target.context.getImageData(0, 0, this.width, this.height);

    this.strokeFrameId = context.animation.currentFrameId.value;
    this.previousIndexSnapshot = this.getPreviousIndexSnapshot(
      context,
      target.layerId,
      this.strokeFrameId,
      toolName
    );
  }

  private getPreviousIndexSnapshot(
    context: ProjectContext,
    layerId: string,
    frameId: string,
    toolName: ToolType
  ): Uint8Array | null {
    const indexBuffer = DRAWING_TOOL_SET.has(toolName)
      ? context.animation.ensureCelIndexBuffer(layerId, frameId)
      : context.animation.getCelIndexBuffer(layerId, frameId);

    return indexBuffer ? new Uint8Array(indexBuffer) : null;
  }

  private attachDocumentListeners() {
    this.isStrokeActive = true;
    this.boundDocumentMouseMove = this.handleDocumentMouseMove.bind(this);
    this.boundDocumentMouseUp = this.handleDocumentMouseUp.bind(this);
    document.addEventListener('mousemove', this.boundDocumentMouseMove);
    document.addEventListener('mouseup', this.boundDocumentMouseUp);
  }

  private showLayerWarningForTool(toolName: ToolType, context: ProjectContext) {
    if (!LAYER_WARNING_TOOL_SET.has(toolName)) return;

    const { layerId, layer } = this.getActiveLayer(context);
    const warning = this.getLayerWarning(layerId, layer);
    if (warning) {
      this.showWarning(warning);
    }
  }

  private getLayerWarning(layerId: string | null, layer: Layer | undefined): string | null {
    if (!layerId || !layer) return 'No layer selected';
    return this.getBlockedLayerWarning(layer);
  }

  private getBlockedLayerWarning(layer: Layer): string | null {
    if (layer.locked) return 'Layer is locked';
    if (!layer.visible) return 'Layer is hidden';
    if (layer.type === 'reference') return 'Reference layers cannot be painted';
    return null;
  }

  /**
   * Document-level mouse move handler for out-of-canvas tracking.
   * Coordinates are clamped to canvas bounds.
   */
  private handleDocumentMouseMove(e: MouseEvent) {
    if (!this.canContinueStroke()) return;

    const context = this.strokeContext ?? this.context;
    if (this.shouldSkipToolMovement(context)) return;

    const point = this.getClampedMousePoint(e);
    const modifiers = this.getModifiers(e);

    // Emit cursor position (clamped) for brush overlay and status bar
    this.emitCanvasCursor(point);

    this.toolController.onDrag(point, modifiers);
    this.scheduleCanvasRender(context);
  }

  /**
   * Document-level mouse up handler for out-of-canvas tracking.
   * Finalizes the stroke regardless of cursor position.
   */
  private handleDocumentMouseUp(e: MouseEvent) {
    if (!this.isStrokeActive) return;
    const context = this.strokeContext ?? this.context;

    // Clean up document listeners first
    this.cleanupDocumentListeners();

    if (!this.toolController.hasActiveTool) {
      this.clearToolPreview();
      this.clearStrokeSnapshots();
      return;
    }

    const point = this.getClampedMousePoint(e);
    const modifiers = this.getModifiers(e);

    this.toolController.onUp(point, modifiers);

    // Get stroke bounds before flushing
    const strokeBounds = context.dirtyRect.flushStroke();

    this.renderFinalStrokeState(context);
    this.commitStrokeIfChanged(strokeBounds, context);
    this.clearStrokeSnapshots();
  }

  private canContinueStroke(): boolean {
    return this.isStrokeActive && this.toolController.hasActiveTool;
  }

  private renderFinalStrokeState(context: ProjectContext) {
    renderScheduler.flush();
    context.dirtyRect.requestFullRedraw();
    this.renderCanvas(context);
  }

  private commitStrokeIfChanged(strokeBounds: Rect | null, context: ProjectContext) {
    if (this.toolController.ownsProjectTransaction) return;

    const bounds = this.getUsableStrokeBounds(strokeBounds);
    if (!bounds) return;

    const target = this.getActiveLayerContext(context);
    if (!target) return;

    const strokeChange = this.readStrokeChange(target.context, bounds);
    if (!strokeChange) return;

    const command = this.createStrokeCommand(target.layerId, bounds, strokeChange, context);
    const tool = this.strokeTool ?? toolStore.activeTool.value;
    void context.history.execute(command).then(() => {
      productTelemetry.record({
        name: 'first_drawing_action',
        dimensions: { tool: telemetryDrawingTool(tool) },
      });
    });
    this.invalidateOnionSkinCel(target.layerId, context);
  }

  private getUsableStrokeBounds(strokeBounds: Rect | null): Rect | null {
    if (!strokeBounds) return null;

    const bounds = rectClamp(strokeBounds, this.width, this.height);
    return this.isEmptyRect(bounds) ? null : bounds;
  }

  private isEmptyRect(bounds: Rect): boolean {
    return bounds.width <= 0 || bounds.height <= 0;
  }

  private getActiveLayerContext(
    context: ProjectContext
  ): Pick<StrokeTarget, 'layerId' | 'context'> | null {
    const { layerId, layer } = this.getActiveLayer(context);
    if (!layerId || !this.hasCanvas(layer)) return null;

    const canvasContext = layer.canvas.getContext('2d');
    if (!canvasContext) return null;

    return { layerId, context: canvasContext };
  }

  private hasCanvas(layer: Layer | undefined): layer is EditableLayer {
    return Boolean(layer?.canvas);
  }

  private readStrokeChange(context: CanvasRenderingContext2D, bounds: Rect): StrokeChange | null {
    if (!this.previousImageData) return null;

    const previousRegion = this.extractRegion(this.previousImageData, bounds);
    const newImageData = context.getImageData(bounds.x, bounds.y, bounds.width, bounds.height);

    if (this.uint8ArrayEquals(previousRegion, newImageData.data)) return null;
    return {
      previousRegion,
      newRegion: new Uint8ClampedArray(newImageData.data),
    };
  }

  private createStrokeCommand(
    layerId: string,
    bounds: Rect,
    strokeChange: StrokeChange,
    context: ProjectContext
  ): OptimizedDrawingCommand {
    return new OptimizedDrawingCommand(
      layerId,
      bounds,
      strokeChange.previousRegion,
      strokeChange.newRegion,
      this.toolController.commandName,
      this.createStrokeIndexBufferData(layerId, bounds, context),
      context
    );
  }

  private createStrokeIndexBufferData(layerId: string, bounds: Rect, context: ProjectContext) {
    const currentIndexBuffer = context.animation.getCelIndexBuffer(layerId, this.strokeFrameId);
    if (!this.previousIndexSnapshot || !currentIndexBuffer) return undefined;

    return {
      frameId: this.strokeFrameId,
      canvasWidth: this.width,
      previousIndexData: extractIndexRegion(this.previousIndexSnapshot, this.width, bounds),
      newIndexData: extractIndexRegion(currentIndexBuffer, this.width, bounds),
    };
  }

  private invalidateOnionSkinCel(layerId: string, context: ProjectContext) {
    const celKey = context.animation.getCelKey(layerId, context.animation.currentFrameId.value);
    const cel = context.animation.cels.value.get(celKey);
    if (cel) {
      onionSkinCache.invalidateCel(cel.id);
    }
  }

  private clearStrokeSnapshots() {
    this.previousImageData = null;
    this.previousIndexSnapshot = null;
    this.strokeContext = null;
    this.strokeTool = null;
  }

  private handleMouseMove(e: MouseEvent) {
    if (this.context.frameDifferences.active) return;
    // When stroke is active, document-level handler handles all movement
    // This avoids duplicate processing
    if (this.isStrokeActive) return;

    const point = this.getCanvasCoordinates(e);

    // Emit cursor position for status bar and brush cursor overlay
    this.emitCanvasCursor(point);

    // Skip tool interaction during pan operations
    if (this.shouldSkipToolMovement(this.context)) return;

    if (!this.toolController.hasActiveTool) return;
    const modifiers = this.getModifiers(e);

    // Only handle hover (onMove) since drag is handled by document listener when stroke is active
    this.toolController.onMove(point, modifiers);
  }

  private handleMouseLeave = (_e: MouseEvent) => {
    // Notify brush cursor overlay that cursor left canvas
    window.dispatchEvent(new CustomEvent('canvas-cursor-leave'));

    // Don't commit stroke here - document-level listeners handle out-of-canvas tracking
    // The stroke will be finalized when mouse is released anywhere
  };

  private handleMouseUp(_e: MouseEvent) {
    if (this.context.frameDifferences.active) return;
    // When stroke is active, document-level handler handles mouseup
    // This avoids duplicate processing since both canvas and document receive the event
    if (this.isStrokeActive) return;

    // This handles cases where mouseup happens without a prior mousedown on this canvas
    // (e.g., tool was not active, or layer was locked)
  }

  /**
   * Extract a rectangular region from full ImageData.
   */
  private extractRegion(fullImageData: ImageData, bounds: Rect): Uint8ClampedArray {
    const result = new Uint8ClampedArray(bounds.width * bounds.height * 4);
    const fullWidth = fullImageData.width;

    for (let y = 0; y < bounds.height; y++) {
      const srcOffset = ((bounds.y + y) * fullWidth + bounds.x) * 4;
      const dstOffset = y * bounds.width * 4;
      result.set(fullImageData.data.subarray(srcOffset, srcOffset + bounds.width * 4), dstOffset);
    }

    return result;
  }

  /**
   * Compare two Uint8ClampedArray for equality.
   */
  private uint8ArrayEquals(a: Uint8ClampedArray, b: Uint8ClampedArray): boolean {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) return false;
    }
    return true;
  }

  /**
   * Show a warning message (dispatches event to app level)
   */
  private showWarning(message: string) {
    window.dispatchEvent(
      new CustomEvent('show-warning-toast', {
        detail: { message },
      })
    );
  }

  render() {
    // Access signals to register them with SignalWatcher for reactive updates
    // This ensures canvas re-renders when these values change
    void this.context.frameDifferences.active;
    void this.context.paletteInspection.active;
    void this.context.history.version.value;
    void this.context.layers.layers.value;
    void this.context.animation.currentFrameId.value;
    void this.context.animation.cels.value; // For text cel updates
    void TextTool.editingState.value; // For cursor blinking and text updates

    return html`
      <canvas
        @mousedown=${this.handleMouseDown}
        @mousemove=${this.handleMouseMove}
        @mouseup=${this.handleMouseUp}
        @mouseleave=${this.handleMouseLeave}
      ></canvas>
    `;
  }
}
