import { effect } from '../../../core/signal';
import { compositeFrame } from '../../../utils/canvas-utils';
import { html, css } from 'lit';
import { ifDefined } from 'lit/directives/if-defined.js';
import { customElement, property, state } from 'lit/decorators.js';
import { BaseComponent } from '../../../core/base-component';
import { defaultProjectContext, type ProjectContext } from '../../../stores/project-context';
import { ReorderFrameCommand } from '../../../commands/animation-commands';
import type { Frame, FrameTag } from '../../../types/animation';

@customElement('pf-timeline-frame-cells')
export class PFTimelineFrameCells extends BaseComponent {
  static styles = css`
    :host {
      display: contents;
    }

    .frames {
      display: contents;
    }

    .frame-cell {
      width: 32px;
      height: 64px;
      flex-direction: column;
      gap: 8px;
      padding: 0;
      border: 0;
      background: transparent;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 11px;
      color: var(--pf-color-text-muted);
      border-right: 1px solid var(--pf-color-border);
      cursor: pointer;
      position: relative;
      box-sizing: border-box;
      flex-shrink: 0;
    }

    .frame-cell[aria-description]::after {
      content: '';
      position: absolute;
      inset-inline: 3px;
      bottom: 1px;
      height: 5px;
      border: 2px solid var(--pf-color-text-main, white);
      border-top: 0;
      border-radius: 0 0 2px 2px;
      pointer-events: none;
      opacity: var(--shared-impact-opacity, 0);
      z-index: 4;
    }

    .frame-cell:hover {
      background-color: var(--pf-color-bg-hover);
      color: var(--pf-color-text-main);
    }

    .frame-cell.active {
      background-color: var(--pf-color-primary-muted);
      color: var(--pf-color-primary);
    }

    .frame-cell.active .frame-number {
      font-weight: bold;
    }

    .frame-number {
      position: absolute;
      top: 23px;
      left: 1px;
      padding: 0 2px;
      border-radius: 0 0 3px;
      background: var(--pf-color-bg-dark, #070a10);
      color: var(--pf-color-text-main, white);
      font-size: 10px;
      line-height: 13px;
      z-index: 4;
      pointer-events: none;
      display: none;
    }
    .frame-cell.tick .frame-number,
    .frame-cell.active .frame-number {
      display: block;
    }
    .frame-cell.active .frame-number {
      background: var(--pf-color-primary, #f4cb84);
      color: var(--pf-color-bg-dark, #070a10);
    }
    :host(:not([dragging]))
      .frames:not(:has(.frame-cell:hover))
      .frame-cell:focus-visible
      .frame-number {
      display: block;
      top: 0;
      background: var(--pf-color-primary, #f4cb84);
      color: var(--pf-color-bg-dark, #070a10);
      left: 50%;
      transform: translateX(-50%);
      border-radius: 3px;
      z-index: 5;
    }
    :host(:not([dragging]))
      .frames:not(:has(.frame-cell:hover))
      .frame-cell:has(+ .frame-cell:focus-visible)
      .frame-number,
    :host(:not([dragging]))
      .frames:not(:has(.frame-cell:hover))
      .frame-cell:focus-visible
      + .frame-cell
      .frame-number {
      display: none;
    }
    @media (hover: hover) and (pointer: fine) {
      :host(:not([dragging])) .frame-cell:hover .frame-number {
        display: block;
        top: 0;
        background: var(--pf-color-primary, #f4cb84);
        color: var(--pf-color-bg-dark, #070a10);
        left: 50%;
        transform: translateX(-50%);
        border-radius: 3px;
        z-index: 5;
      }
      :host(:not([dragging])) .frame-cell:has(+ .frame-cell:hover) .frame-number,
      :host(:not([dragging])) .frame-cell:hover + .frame-cell .frame-number {
        display: none;
      }
    }

    .preview {
      margin-top: 12px;
      width: 30px;
      height: 30px;
      display: block;
      position: relative;
      z-index: 1;
      background: repeating-conic-gradient(#8882 0% 25%, transparent 0% 50%) 0 / 8px 8px;
      transition: transform 140ms ease;
      pointer-events: none;
    }
    .frame-cell:first-child .preview {
      transform-origin: left center;
    }
    .frame-cell:last-child .preview {
      transform-origin: right center;
    }
    .preview canvas {
      width: 100%;
      height: 100%;
      object-fit: contain;
      image-rendering: pixelated;
    }
    .frame-cell:focus-visible {
      outline: 2px solid var(--pf-color-primary);
      outline-offset: -2px;
    }
    :host(:not([dragging]))
      .frames:not(:has(.frame-cell:hover))
      .frame-cell:focus-visible
      .preview {
      transform: scale(1.55);
      z-index: 3;
    }
    :host(:not([dragging]))
      .frames:not(:has(.frame-cell:hover))
      .frame-cell:has(+ .frame-cell:focus-visible)
      .preview,
    :host(:not([dragging]))
      .frames:not(:has(.frame-cell:hover))
      .frame-cell:focus-visible
      + .frame-cell
      .preview {
      transform: scale(1.16);
      z-index: 2;
    }
    @media (hover: hover) and (pointer: fine) {
      :host(:not([dragging])) .frame-cell:hover .preview {
        transform: scale(1.55);
        z-index: 3;
      }
      :host(:not([dragging])) .frame-cell:has(+ .frame-cell:hover) .preview,
      :host(:not([dragging])) .frame-cell:hover + .frame-cell .preview {
        transform: scale(1.16);
        z-index: 2;
      }
    }
    @media (prefers-reduced-motion: reduce) {
      .preview {
        transition: none;
      }
    }

    /* Tag column tinting */
    .frame-cell.tag-tinted {
      position: relative;
    }

    .frame-cell.tag-tinted::before {
      content: '';
      position: absolute;
      inset: 0;
      pointer-events: none;
      opacity: 0.15;
      background-color: var(--tag-tint-color);
    }

    /* Drag and drop styles */
    .frame-cell.dragging {
      opacity: 0.5;
    }

    .frame-cell.drag-over-left {
      border-left: 2px solid var(--pf-color-accent);
    }

    .frame-cell.drag-over-right {
      border-right: 2px solid var(--pf-color-accent);
    }
  `;

  @property({ attribute: false }) sharedFrameIds: ReadonlySet<string> = new Set();

  @state() private draggedFrameIndex: number | null = null;
  @state() private dragOverFrameIndex: number | null = null;
  private context = defaultProjectContext;
  private draggedFrameContext: ProjectContext | null = null;

  private viewport: HTMLElement | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private pendingDraw = 0;
  private previews = new Map<string, HTMLCanvasElement>();
  private previewCells: HTMLElement[] = [];
  private focusId: string | null = null;
  private poseScrollLeft: number | null = null;
  private focusScroll: { target: HTMLButtonElement; scrollLeft: number } | null = null;

  protected firstUpdated() {
    this.viewport = (this.getRootNode() as ShadowRoot).host?.parentElement;
    this.viewport?.addEventListener('scroll', this.handleViewportScroll);
    this.resizeObserver = new ResizeObserver(this.schedulePreviews);
    if (this.viewport) this.resizeObserver.observe(this.viewport);
    this.schedulePreviews();
  }

  protected updated() {
    this.previewCells = [...this.renderRoot.querySelectorAll<HTMLElement>('.preview')];
    this.schedulePreviews();
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this.focusScroll = null;
    this.context.animation.previewFrameId.value = null;
    this.viewport?.removeEventListener('scroll', this.handleViewportScroll);
    this.resizeObserver?.disconnect();
    cancelAnimationFrame(this.pendingDraw);
    this.pendingDraw = 0;
    for (const canvas of this.previews.values()) canvas.remove();
    this.previews.clear();
  }

  private handleViewportScroll = () => {
    const poseScrollLeft = this.poseScrollLeft;
    this.poseScrollLeft = null;
    if (poseScrollLeft !== null && this.viewport?.scrollLeft === poseScrollLeft) {
      this.schedulePreviews();
      return;
    }
    const focusScroll = this.focusScroll;
    this.focusScroll = null;
    if (
      focusScroll &&
      this.viewport?.scrollLeft === focusScroll.scrollLeft &&
      this.shadowRoot?.activeElement === focusScroll.target
    ) {
      const frameId = focusScroll.target.dataset.frameId!;
      const index = this.context.animation.frames.value.findIndex((frame) => frame.id === frameId);
      this.showFrameMetadata(focusScroll.target, frameId, index);
    } else {
      this.handleMouseLeave();
    }
    this.schedulePreviews();
  };

  private schedulePreviews = () => {
    if (this.pendingDraw || !this.isConnected) return;
    const context = this.context;
    this.pendingDraw = requestAnimationFrame(() => {
      this.pendingDraw = 0;
      if (context !== this.context || !this.viewport) return;
      const cells = this.previewCells;
      const start = Math.max(0, Math.floor(this.viewport.scrollLeft / 32) - 4);
      const end = Math.min(
        cells.length,
        Math.ceil((this.viewport.scrollLeft + this.viewport.clientWidth) / 32) + 4
      );
      const retained = new Set<string>();
      for (let index = start; index < end; index++) {
        const cell = cells[index];
        const left = index * 32 - this.viewport.scrollLeft;
        cell.style.transformOrigin = previewTransformOrigin(left, this.viewport.clientWidth);
        const frameId = cell.dataset.frameId!;
        retained.add(frameId);
        let canvas = this.previews.get(frameId);
        if (!canvas) {
          canvas = document.createElement('canvas');
          const width = context.project.width.value;
          const height = context.project.height.value;
          const scale = Math.min(1, 64 / Math.max(width, height));
          canvas.width = Math.max(1, Math.round(width * scale));
          canvas.height = Math.max(1, Math.round(height * scale));
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.imageSmoothingEnabled = false;
            ctx.scale(canvas.width / width, canvas.height / height);
            compositeFrame(frameId, ctx, { context });
          }
          this.previews.set(frameId, canvas);
        }
        if (canvas.parentElement !== cell) cell.replaceChildren(canvas);
      }
      for (const [id, canvas] of this.previews) {
        if (!retained.has(id)) {
          canvas.remove();
          this.previews.delete(id);
        }
      }
    });
  };

  private routeKeyDown(event: KeyboardEvent) {
    if (event.shiftKey && ['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    this.handleKeyDown(event);
  }

  private handleKeyDown(event: KeyboardEvent) {
    if (['ArrowLeft', 'ArrowRight', 'Home', 'End', 'Enter', ' '].includes(event.key)) {
      event.stopPropagation();
    }
    const buttons = [...this.renderRoot.querySelectorAll<HTMLButtonElement>('button')];
    const current = buttons.indexOf(event.currentTarget as HTMLButtonElement);
    let next = current;
    if (event.key === 'ArrowLeft') next = Math.max(0, current - 1);
    else if (event.key === 'ArrowRight') next = Math.min(buttons.length - 1, current + 1);
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = buttons.length - 1;
    else return;
    event.preventDefault();
    buttons.forEach((button, index) => {
      button.tabIndex = index === next ? 0 : -1;
    });
    this.focusId = buttons[next].dataset.frameId!;
    buttons[next].focus({ preventScroll: true });
    const previousScroll = this.viewport?.scrollLeft;
    this.dispatchEvent(
      new CustomEvent('frame-focus-scroll', {
        detail: { column: next },
        bubbles: true,
        composed: true,
      })
    );
    this.focusScroll =
      this.viewport && previousScroll !== this.viewport.scrollLeft
        ? { target: buttons[next], scrollLeft: this.viewport.scrollLeft }
        : null;
  }

  connectedCallback() {
    super.connectedCallback();
    if (this.hasUpdated) this.firstUpdated();
    this.subscribeToActiveProjectContext((context) => {
      this.context = context;
      this.focusId = null;
      this.focusScroll = null;
      this.poseScrollLeft = null;
      this.requestUpdate();
      const stopPreviews = effect(() => {
        void context.project.revision.value;
        void context.project.width.value;
        void context.project.height.value;
        void context.layers.layers.value;
        void context.animation.cels.value;
        void context.animation.frames.value;
        void context.palette.colors.value;
        cancelAnimationFrame(this.pendingDraw);
        this.pendingDraw = 0;
        for (const canvas of this.previews.values()) canvas.remove();
        this.previews.clear();
        this.schedulePreviews();
      });
      const stopReveal = effect(() => {
        const frameId = context.animation.poseRevealFrameId.value;
        if (!frameId) return;
        context.animation.poseRevealFrameId.value = null;
        this.revealPose(frameId);
      });
      const stopScrubbing = effect(() => {
        const animation = context.animation;
        const frameId = animation.previewFrameId.value;
        const frames = animation.frames.value;
        const tags = animation.tags.value;
        if (
          animation.isPlaying.value ||
          (frameId &&
            !frames.some(
              (frame, index) => frame.id === frameId && !this.isFrameHidden(index, tags)
            ))
        ) {
          animation.previewFrameId.value = null;
        }
      });
      return () => {
        stopPreviews();
        stopScrubbing();
        stopReveal();
        context.animation.previewFrameId.value = null;
      };
    });
  }

  private revealPose(frameId: string) {
    const frames = this.context.animation.frames.value;
    const tags = this.context.animation.tags.value;
    let index = frames.findIndex(frame => frame.id === frameId);
    while (index > 0 && this.isFrameHidden(index, tags)) index--;
    const buttons = [...this.renderRoot.querySelectorAll<HTMLButtonElement>('button')];
    const column = buttons.findIndex(button => button.dataset.frameId === frames[index]?.id);
    if (column < 0) return;
    if (this.shadowRoot?.activeElement) {
      buttons.forEach((button, offset) => { button.tabIndex = offset === column ? 0 : -1; });
      this.focusId = buttons[column].dataset.frameId!;
      buttons[column].focus({ preventScroll: true });
    }
    const previousScroll = this.viewport?.scrollLeft;
    this.dispatchEvent(new CustomEvent('frame-focus-scroll', {
      detail: { column }, bubbles: true, composed: true,
    }));
    this.poseScrollLeft = this.viewport && previousScroll !== this.viewport.scrollLeft
      ? this.viewport.scrollLeft : null;
  }

  private selectFrame(frameId: string) {
    // Clear cel selection when clicking a frame header
    this.context.animation.previewFrameId.value = null;
    this.context.animation.clearCelSelection();
    this.context.animation.goToFrame(frameId);
  }

  private handleContextMenu(e: MouseEvent, frameId: string, frameIndex: number) {
    e.preventDefault();
    this.dispatchEvent(
      new CustomEvent('frame-context-menu', {
        detail: { frameId, frameIndex, anchor: e.currentTarget, event: e },
        bubbles: true,
        composed: true,
      })
    );
  }

  private handleMouseEnter(e: Event, frameId: string, frameIndex: number) {
    const target = e.currentTarget as HTMLElement;
    const finePointer = matchMedia('(hover: hover) and (pointer: fine)').matches;
    if (e.type === 'mouseenter' && !finePointer) return;
    if (e.type === 'focus' && !target.matches(':focus-visible')) return;
    this.showFrameMetadata(target, frameId, frameIndex);
  }

  private showFrameMetadata(target: HTMLElement, frameId: string, frameIndex: number) {
    if (this.draggedFrameIndex !== null) return;
    if (!this.context.animation.isPlaying.value)
      this.context.animation.previewFrameId.value = frameId;
    this.dispatchEvent(
      new CustomEvent('frame-hover-start', {
        detail: { frameId, frameIndex, target },
        bubbles: true,
        composed: true,
      })
    );
  }

  private handleMouseLeave() {
    this.context.animation.previewFrameId.value = null;
    this.dispatchEvent(
      new CustomEvent('frame-hover-end', {
        bubbles: true,
        composed: true,
      })
    );
  }

  // Drag-drop handlers
  private handleDragStart(index: number, e: DragEvent) {
    this.context.animation.previewFrameId.value = null;
    this.setAttribute('dragging', '');
    this.draggedFrameIndex = index;
    this.draggedFrameContext = this.context;
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', String(index));
    }
    // Hide tooltip during drag
    this.dispatchEvent(
      new CustomEvent('frame-hover-end', {
        bubbles: true,
        composed: true,
      })
    );
  }

  private handleDragEnd() {
    this.removeAttribute('dragging');
    this.draggedFrameIndex = null;
    this.dragOverFrameIndex = null;
    this.draggedFrameContext = null;
  }

  private handleDragOver(index: number, e: DragEvent) {
    e.preventDefault();
    if (this.draggedFrameIndex !== null && this.draggedFrameIndex !== index) {
      this.dragOverFrameIndex = index;
    }
  }

  private handleDragLeave() {
    this.dragOverFrameIndex = null;
  }

  private handleDrop(targetIndex: number, e: DragEvent) {
    e.preventDefault();
    if (this.draggedFrameIndex === null || this.draggedFrameIndex === targetIndex) return;

    const context = this.draggedFrameContext ?? this.context;
    void context.history.execute(
      new ReorderFrameCommand(this.draggedFrameIndex, targetIndex, context)
    );

    this.removeAttribute('dragging');
    this.draggedFrameIndex = null;
    this.dragOverFrameIndex = null;
    this.draggedFrameContext = null;
  }

  private getDragOverClass(index: number): string {
    if (this.dragOverFrameIndex === null || this.draggedFrameIndex === null) return '';
    if (this.dragOverFrameIndex !== index) return '';

    return this.draggedFrameIndex < index ? 'drag-over-right' : 'drag-over-left';
  }

  /**
   * Check if a frame index is hidden (inside a collapsed tag but not the first frame).
   */
  private isFrameHidden(frameIndex: number, tags: FrameTag[]): boolean {
    for (const tag of tags) {
      if (tag.collapsed && frameIndex > tag.startFrameIndex && frameIndex <= tag.endFrameIndex) {
        return true;
      }
    }
    return false;
  }

  /**
   * Get the tag color for a frame index (for column tinting).
   */
  private getTagColorForFrame(frameIndex: number, tags: FrameTag[]): string | null {
    for (const tag of tags) {
      if (frameIndex >= tag.startFrameIndex && frameIndex <= tag.endFrameIndex) {
        return tag.color;
      }
    }
    return null;
  }

  private getSharedImpact(frames: Frame[], tags: FrameTag[]): Map<string, string> {
    if (this.sharedFrameIds.size === 0) return new Map();
    const sharedImpact = new Map<string, number[]>();
    let representative = '';
    frames.forEach((frame, index) => {
      if (!this.isFrameHidden(index, tags)) representative = frame.id;
      if (!this.sharedFrameIds.has(frame.id)) return;
      const numbers = sharedImpact.get(representative) ?? [];
      numbers.push(index + 1);
      sharedImpact.set(representative, numbers);
    });

    return new Map([...sharedImpact].map(([frameId, numbers]) => [
      frameId, `Shared cel affects frames ${numbers.join(', ')}.`,
    ]));
  }

  render() {
    const animation = this.context.animation;
    const frames = animation.frames.value;
    const currentFrameId = animation.currentFrameId.value;
    const tags = animation.tags.value;

    const sharedImpact = this.getSharedImpact(frames, tags);

    const visibleFrames = frames.filter((_, index) => !this.isFrameHidden(index, tags));
    const tabId = visibleFrames.some((frame) => frame.id === this.focusId)
      ? this.focusId
      : (visibleFrames.find((frame) => frame.id === currentFrameId)?.id ?? visibleFrames[0]?.id);
    return html`<span class="frames">
      ${frames.map((frame, index) => {
        // Skip frames that are hidden (inside collapsed tags)
        if (this.isFrameHidden(index, tags)) {
          return '';
        }

        const affectedFrames = sharedImpact.get(frame.id);
        const isDragging = this.draggedFrameIndex === index;
        const dragOverClass = this.getDragOverClass(index);
        const tagColor = this.getTagColorForFrame(index, tags);
        const hasTint = tagColor !== null;

        return html`
          <button
            type="button"
            data-frame-id=${frame.id}
            tabindex=${frame.id === tabId ? 0 : -1}
            aria-label=${`Frame ${index + 1}, ${frame.duration} milliseconds`}
            aria-keyshortcuts="Shift+ArrowLeft Shift+ArrowRight"
            aria-pressed=${frame.id === currentFrameId}
            aria-description=${ifDefined(affectedFrames)}
            @keydown=${this.routeKeyDown}
            @focus=${(e: FocusEvent) => this.handleMouseEnter(e, frame.id, index)}
            @blur=${this.handleMouseLeave}
            class="frame-cell ${index === 0 || (index + 1) % 5 === 0 ? 'tick' : ''} ${frame.id === currentFrameId ? 'active' : ''} ${isDragging ? 'dragging' : ''} ${dragOverClass} ${hasTint ? 'tag-tinted' : ''}"
            style="${hasTint ? `--tag-tint-color: ${tagColor}` : ''}"
            @click=${() => {
              this.focusId = frame.id;
              this.selectFrame(frame.id);
            }}
            @contextmenu=${(e: MouseEvent) => this.handleContextMenu(e, frame.id, index)}
            @mouseenter=${(e: MouseEvent) => this.handleMouseEnter(e, frame.id, index)}
            @mouseleave=${this.handleMouseLeave}
            draggable="true"
            @dragstart=${(e: DragEvent) => this.handleDragStart(index, e)}
            @dragend=${this.handleDragEnd}
            @dragover=${(e: DragEvent) => this.handleDragOver(index, e)}
            @dragleave=${this.handleDragLeave}
            @drop=${(e: DragEvent) => this.handleDrop(index, e)}
          >
            <span class="frame-number">${index + 1}</span>
            <span class="preview" data-frame-id=${frame.id} aria-hidden="true"></span>
          </button>
        `;
      })}
    </span>`;
  }
}

function previewTransformOrigin(left: number, viewportWidth: number): string {
  if (left < 12) return 'left center';
  if (left + 32 > viewportWidth - 12) return 'right center';
  return 'center';
}
