import { css, html } from 'lit';
import { TextTool } from '../../tools/text-tool';
import { keyboardService } from '../../services/keyboard/shortcuts';
import { togglePlayback } from '../../services/playback-action';
import { customElement, query } from 'lit/decorators.js';
import { BaseComponent } from '../../core/base-component';
import { shouldPreserveNativeKeyboardBehavior } from '../../services/keyboard/native-keyboard-behavior';
import { defaultProjectContext, type ProjectContext } from '../../stores/project-context';
import './pf-selection-overlay';
import './pf-marching-ants-overlay';
import './pf-brush-cursor-overlay';
import './pf-guided-number-overlay';
import './pf-transform-handles';
import './pf-reference-transform-handles';
import './pf-text-input';
import './pf-ruler';
import './pf-guides-overlay';

import {
  viewportStyles,
  initGridCanvas,
  resizeGridCanvas,
  drawGrids,
  createKeyboardState,
  handleKeyDown,
  handleKeyUp,
  handleWindowBlur,
  createPanState,
  handleGlobalMouseDown,
  handleMouseDown as panHandleMouseDown,
  startDragging as panStartDragging,
  handleGlobalMouseMove,
  handleGlobalMouseUp,
  handleMouseMove as panHandleMouseMove,
  handleMouseLeave,
  handleContextMenu,
  handleWheel as wheelHandleWheel,
  handleRotationStart,
  handleResizeStart,
  handleRotationEnd,
  commitTransform,
  cancelTransform,
  type KeyboardState,
  type PanState,
} from './viewport';

@customElement('pf-canvas-viewport')
export class PFCanvasViewport extends BaseComponent {
  static styles = [viewportStyles, css`
    :host([inspecting]) #grid-overlay,
    :host([inspecting]) pf-guided-number-overlay,
    :host([inspecting]) pf-selection-overlay,
    :host([inspecting]) pf-marching-ants-overlay,
    :host([inspecting]) pf-brush-cursor-overlay,
    :host([inspecting]) pf-reference-transform-handles,
    :host([inspecting]) pf-transform-handles,
    :host([inspecting]) pf-guides-overlay { visibility: hidden; }
    :host(:focus-visible) { outline: 2px solid var(--pf-color-accent); outline-offset: -2px; }
  `];

  @query('#grid-overlay') gridCanvas!: HTMLCanvasElement;
  private gridCtx: CanvasRenderingContext2D | null = null;

  // State trackers
  private keyboardState: KeyboardState = createKeyboardState();
  private panState: PanState = createPanState();
  private context: ProjectContext = defaultProjectContext;
  private panContext: ProjectContext | null = null;

  // ResizeObserver to detect flex layout changes
  private resizeObserver: ResizeObserver | null = null;

  connectedCallback() {
    super.connectedCallback();
    this.tabIndex = 0;
    this.setAttribute('aria-label', 'Editor canvas');
    this.addEventListener('pointerenter', this.onInspectionEnter);
    this.addEventListener('pointermove', this.onInspectionEnter);
    this.addEventListener('pointerleave', this.onInspectionLeave);
    this.addEventListener('focusin', this.onInspectionEnter);
    this.addEventListener('focusout', this.onInspectionLeave);
    for (const type of ['pointerdown', 'mousedown', 'dblclick', 'touchstart']) {
      this.addEventListener(type, this.guardInspectionPointer, true);
    }
    window.addEventListener('mouseup', this.endInspectionGesture);
    window.addEventListener('pointerup', this.endInspectionGesture);
    window.addEventListener('pointercancel', this.endInspectionGesture);
    window.addEventListener('keydown', this.guardInspectionKeyboard, true);
    this.subscribeToActiveProjectContext((context) => {
      this.context.frameDifferences.clear();
      this.context.paletteInspection.clear();
      this.context = context;
      context.frameDifferences.setEntryGuard(
        () => keyboardService.enabled.value && !TextTool.editingState.value.isEditing
      );
      this.updateContainerDimensions(context);
      this.resizeGrid();
      this.requestUpdate();
    });

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onWindowBlur);
    window.addEventListener('focus', this.onInspectionFocus);
    window.addEventListener('commit-transform', this.onCommitTransform);
    window.addEventListener('mousedown', this.onGlobalMouseDown);
    this.addEventListener('wheel', this.onWheel, { passive: false });

    // Update container dimensions for zoomToFit
    this.updateContainerDimensions(this.context);

    // Use ResizeObserver to detect size changes from flex layout
    this.resizeObserver = new ResizeObserver(() => {
      this.handleResize();
    });
    this.resizeObserver.observe(this);

    // Center canvas on launch
    requestAnimationFrame(() => {
      this.context.viewport.resetView();
      this.initGrid();
      this.requestUpdate();
    });
  }

  disconnectedCallback() {
    this.context.frameDifferences.clear();
    this.context.paletteInspection.clear();
    this.context.frameDifferences.setEntryGuard(() => false);
    this.removeEventListener('pointerenter', this.onInspectionEnter);
    this.removeEventListener('pointermove', this.onInspectionEnter);
    this.removeEventListener('pointerleave', this.onInspectionLeave);
    this.removeEventListener('focusin', this.onInspectionEnter);
    this.removeEventListener('focusout', this.onInspectionLeave);
    for (const type of ['pointerdown', 'mousedown', 'dblclick', 'touchstart']) {
      this.removeEventListener(type, this.guardInspectionPointer, true);
    }
    window.removeEventListener('mouseup', this.endInspectionGesture);
    window.removeEventListener('pointerup', this.endInspectionGesture);
    window.removeEventListener('pointercancel', this.endInspectionGesture);
    window.removeEventListener('keydown', this.guardInspectionKeyboard, true);
    super.disconnectedCallback();
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onWindowBlur);
    window.removeEventListener('focus', this.onInspectionFocus);
    window.removeEventListener('commit-transform', this.onCommitTransform);
    window.removeEventListener('mousedown', this.onGlobalMouseDown);
    this.removeEventListener('wheel', this.onWheel);

    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }

    window.removeEventListener('mousemove', this.onGlobalMouseMove);
    window.removeEventListener('mouseup', this.onGlobalMouseUp);
  }

  private onInspectionFocus = () => {
    if (this.matches(':hover, :focus-within')) this.context.paletteInspection.clear();
    this.context.frameDifferences.canvasActive.value = this.matches(':hover, :focus-within');
  };
  private onInspectionEnter = () => {
    this.context.paletteInspection.clear();
    this.context.frameDifferences.canvasActive.value = true;
  };
  private onInspectionLeave = () => {
    this.context.frameDifferences.canvasActive.value = this.matches(':focus-within');
  };
  private endInspectionGesture = () => {
    this.context.frameDifferences.gestureActive.value = false;
  };
  private guardInspectionPointer = (event: Event) => {
    this.context.paletteInspection.clear();
    if (this.context.frameDifferences.active) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    if (event.type !== 'dblclick') {
      this.context.frameDifferences.gestureActive.value = true;
    }
  };
  private guardInspectionKeyboard = (event: KeyboardEvent) => {
    const insideDialog = event.composedPath().some(target =>
      target instanceof Element && target.matches('dialog[open], pf-dialog[open], [role="dialog"]')
    );
    if (insideDialog) {
      this.context.frameDifferences.canvasActive.value = false;
      this.context.frameDifferences.clear();
      this.context.paletteInspection.clear();
      return;
    }
    if (!this.context.frameDifferences.active) return;
    if (this.preserveInspectionKey(event)) return;
    if (event.key === 'Escape') {
      this.context.frameDifferences.clear();
      this.context.paletteInspection.clear();
    } else if (event.key === 'Enter') {
      togglePlayback(this.context.animation);
    }
    event.preventDefault();
    event.stopImmediatePropagation();
  };

  private preserveInspectionKey(event: KeyboardEvent): boolean {
    const modified = event.ctrlKey || event.metaKey || event.altKey;
    if (modified && !event.key.startsWith('Arrow')) return true;
    if (event.key === 'Escape') return false;
    return shouldPreserveNativeKeyboardBehavior(event) || event.key === 'Tab' ||
      this.isDifferenceHoldKey(event);
  }

  private isDifferenceHoldKey(event: KeyboardEvent): boolean {
    return event.key.toLowerCase() === 'd' &&
      !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey;
  }

  private initGrid() {
    if (!this.gridCanvas) return;
    this.gridCtx = initGridCanvas(this.gridCanvas);
    this.resizeGrid();
  }

  private handleResize = () => {
    this.updateContainerDimensions(this.context);
    this.context.viewport.clampPanToBounds();
    this.resizeGrid();
    this.requestUpdate();
  };

  private resizeGrid() {
    resizeGridCanvas(this.gridCanvas, this.gridCtx, this.clientWidth, this.clientHeight);
  }

  private updateContainerDimensions = (context: ProjectContext) => {
    context.viewport.containerWidth.value = this.clientWidth;
    context.viewport.containerHeight.value = this.clientHeight;
  };

  render() {
    const { grid, project, viewport } = this.context;
    this.toggleAttribute('inspecting', this.context.frameDifferences.active);
    const panX = viewport.panX.value;
    const panY = viewport.panY.value;
    const zoom = viewport.zoom.value;
    const isSpaceDown = viewport.isSpacebarDown.value;
    const isPanning = viewport.isPanning.value;

    // Access grid signals for reactive updates
    void grid.pixelGridEnabled.value;
    void grid.tileGridEnabled.value;
    void grid.tileGridSize.value;
    void grid.pixelGridColor.value;
    void grid.pixelGridOpacity.value;
    void grid.tileGridColor.value;
    void grid.tileGridOpacity.value;

    // Access project dimensions for grid redraw on project load
    void project.width.value;
    void project.height.value;

    // Update host attributes for cursor styling
    this.toggleAttribute('space-down', isSpaceDown && !isPanning);
    this.toggleAttribute('panning', isPanning);

    // Update slotted drawing canvas cursor for pan mode
    const drawingCanvas = this.querySelector('pf-drawing-canvas');
    if (drawingCanvas) {
      if (isPanning) {
        drawingCanvas.setAttribute('pan-cursor', 'grabbing');
      } else if (isSpaceDown) {
        drawingCanvas.setAttribute('pan-cursor', 'grab');
      } else {
        drawingCanvas.removeAttribute('pan-cursor');
      }
    }

    // Draw grids after render
    requestAnimationFrame(() => this.renderGrids());

    return html`
      <div
        class="viewport-content"
        style="transform: translate(${panX}px, ${panY}px) scale(${zoom})"
        @mousedown=${this.onMouseDown}
        @mousemove=${this.onMouseMove}
        @mouseleave=${this.onMouseLeave}
        @contextmenu=${this.onContextMenu}
      >
        <slot></slot>
      </div>
      <canvas id="grid-overlay"></canvas>
      <pf-guided-number-overlay></pf-guided-number-overlay>
      <pf-selection-overlay></pf-selection-overlay>
      <pf-marching-ants-overlay></pf-marching-ants-overlay>
      <pf-brush-cursor-overlay></pf-brush-cursor-overlay>
      <pf-reference-transform-handles></pf-reference-transform-handles>
      <pf-transform-handles
        @rotation-start=${this.onRotationStart}
        @rotation-end=${this.onRotationEnd}
        @resize-start=${this.onResizeStart}
        @resize-end=${this.onResizeEnd}
      ></pf-transform-handles>
      <pf-text-input></pf-text-input>
      <pf-guides-overlay></pf-guides-overlay>
      <div class="ruler-corner"></div>
      <pf-ruler orientation="horizontal"></pf-ruler>
      <pf-ruler orientation="vertical"></pf-ruler>
    `;
  }

  private renderGrids() {
    if (!this.gridCtx) {
      this.initGrid();
      if (!this.gridCtx) return;
    }
    drawGrids(this.gridCanvas, this.gridCtx, this.clientWidth, this.clientHeight, this.context);
  }

  // ============================================
  // Event handler bindings
  // ============================================

  private readonly keyboardCallbacks = {
    requestUpdate: () => this.requestUpdate(),
    getClientWidth: () => this.clientWidth,
    getClientHeight: () => this.clientHeight,
    commitTransform: () => commitTransform(this.context),
    cancelTransform: () => cancelTransform(this.context),
    setDragging: (value: boolean) => {
      this.panState.isDragging = value;
    },
    getDragging: () => this.panState.isDragging,
  };

  private readonly panCallbacks = {
    requestUpdate: () => this.requestUpdate(),
    querySelector: (selector: string) => this.querySelector(selector),
    getBoundingClientRect: () => this.getBoundingClientRect(),
  };

  private readonly wheelCallbacks = {
    requestUpdate: () => this.requestUpdate(),
    getBoundingClientRect: () => this.getBoundingClientRect(),
  };

  private onKeyDown = (e: KeyboardEvent) => {
    if (shouldPreserveNativeKeyboardBehavior(e)) return;

    handleKeyDown(e, this.keyboardState, this.keyboardCallbacks, this.context);
  };

  private onKeyUp = (e: KeyboardEvent) => {
    handleKeyUp(e, this.keyboardState, this.keyboardCallbacks, this.context);
  };

  private onWindowBlur = () => {
    this.context.frameDifferences.clear();
    this.context.paletteInspection.clear();
    this.context.frameDifferences.canvasActive.value = false;
    this.endInspectionGesture();
    handleWindowBlur(this.keyboardState);
  };

  private onGlobalMouseDown = (e: MouseEvent) => {
    handleGlobalMouseDown(e, this.panState, (ev) => this.startDrag(ev, this.context), this.context);
  };

  private onMouseDown = (e: MouseEvent) => {
    panHandleMouseDown(
      e,
      this.panState,
      this.panCallbacks,
      (ev) => this.startDrag(ev, this.context),
      this.context
    );
  };

  private startDrag = (e: MouseEvent, context: ProjectContext) => {
    this.panContext = context;
    panStartDragging(
      e,
      this.panState,
      this.panCallbacks,
      () => {
        window.addEventListener('mousemove', this.onGlobalMouseMove);
        window.addEventListener('mouseup', this.onGlobalMouseUp);
      },
      context
    );
  };

  private onGlobalMouseMove = (e: MouseEvent) => {
    handleGlobalMouseMove(e, this.panState, this.panCallbacks, this.panContext ?? this.context);
  };

  private onGlobalMouseUp = () => {
    handleGlobalMouseUp(
      this.panState,
      this.panCallbacks,
      () => {
        window.removeEventListener('mousemove', this.onGlobalMouseMove);
        window.removeEventListener('mouseup', this.onGlobalMouseUp);
        this.panContext = null;
      },
      this.panContext ?? this.context
    );
  };

  private onMouseMove = (e: MouseEvent) => {
    panHandleMouseMove(e, this.panState, () => this.getBoundingClientRect(), this.context);
  };

  private onMouseLeave = () => {
    handleMouseLeave(this.panState, this.context);
  };

  private onContextMenu = (e: MouseEvent) => {
    handleContextMenu(e);
  };

  private onWheel = (e: WheelEvent) => {
    wheelHandleWheel(e, this.keyboardState, this.wheelCallbacks, this.context);
  };

  private onRotationStart = (e: Event) => {
    const detail = (e as CustomEvent<{ context?: ProjectContext }>).detail;
    handleRotationStart(detail?.context ?? this.context);
  };

  private onRotationEnd = () => {
    handleRotationEnd();
  };

  private onResizeStart = (e: Event) => {
    const detail = (e as CustomEvent<{ context?: ProjectContext }>).detail;
    handleResizeStart(detail?.context ?? this.context);
  };

  private onResizeEnd = () => {
    // Resize drag ended - transform will be committed when user
    // clicks outside or presses Enter
  };

  private onCommitTransform = (e: Event) => {
    const detail = (e as CustomEvent<{ context?: ProjectContext }>).detail;
    commitTransform(detail?.context ?? this.context);
  };
}
