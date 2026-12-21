import { html, css } from 'lit';
import { customElement, state, property, query } from 'lit/decorators.js';
import { BaseComponent } from '../../../core/base-component';
import {
  DeletePaletteColorCommand,
  type DeletePaletteColorReplacement,
} from '../../../commands/palette-command';
import { defaultProjectContext, type ProjectContext } from '../../../stores/project-context';
import { findClosestColorIndex } from '../../../stores/palette/indexed-color';

interface PendingDeleteColor {
  context: ProjectContext;
  paletteIndex: number;
  color: string;
  pixelCount: number;
  frameCount: number;
  nearestColor: string | null;
}

@customElement('pf-palette-grid')
export class PFPaletteGrid extends BaseComponent {
  static styles = css`
    :host {
      display: block;
    }

    .palette-grid {
      display: grid;
      grid-template-columns: repeat(8, 1fr);
      gap: 1px;
      background-color: var(--pf-color-border);
      border: 1px solid var(--pf-color-border);
      box-shadow: 0 1px 0 rgba(255, 255, 255, 0.035) inset;
    }

    .swatch-container {
      position: relative;
      aspect-ratio: 1;
    }

    .swatch {
      display: block;
      min-width: 0;
      min-height: 0;
      padding: 0;
      border: 0;
      border-radius: 0;
      width: 100%;
      height: 100%;
      cursor: pointer;
      position: relative;
      transition: transform 0.1s ease;
    }

    .swatch:focus-visible {
      outline: 2px solid var(--pf-color-accent);
      outline-offset: -2px;
      z-index: 2;
    }

    .inspection-status { font-size: 11px; min-height: 1.4em; line-height: 1.4; margin-block: 4px; }

    .swatch-container:hover .swatch {
      transform: scale(1.1);
      z-index: 1;
      box-shadow: 0 0 4px rgba(0, 0, 0, 0.5);
    }

    .new-color-badge {
      position: absolute;
      inset-block-start: 0;
      inset-inline-start: 0;
      z-index: 12;
      display: block;
      min-inline-size: 24px;
      min-block-size: 24px;
      padding: 0;
      background: transparent;
      border: 0;
      color: var(--pf-color-accent, #4a9eff);
      cursor: pointer;
    }

    .new-color-badge::before {
      content: '';
      position: absolute;
      inset-block-start: 3px;
      inset-inline-start: 3px;
      inline-size: 7px;
      block-size: 7px;
      background: currentColor;
      border-radius: 50%;
      box-shadow:
        0 0 0 1px rgba(0, 0, 0, 0.55),
        0 0 0 2px rgba(255, 255, 255, 0.35);
      transition: transform 0.1s ease;
    }

    .new-color-badge:hover::before,
    .new-color-badge:focus-visible::before {
      transform: scale(1.2);
    }

    .new-color-badge:focus-visible {
      outline: 2px solid var(--pf-color-accent, #4a9eff);
      outline-offset: -2px;
    }

    .swatch-delete {
      position: absolute;
      top: -4px;
      right: -4px;
      width: 14px;
      height: 14px;
      background: rgba(197, 48, 48, 0.9);
      border: 1px solid rgba(0, 0, 0, 0.3);
      border-radius: var(--pf-radius-sm);
      color: white;
      font-size: 10px;
      line-height: 12px;
      text-align: center;
      cursor: pointer;
      opacity: 0;
      transition: opacity 0.1s ease;
      z-index: 10;
      padding: 0;
    }

    .swatch-container:hover .swatch-delete {
      opacity: 1;
    }

    .swatch-delete:hover {
      background: #c53030;
      transform: scale(1.1);
    }

    /* Usage indicator */
    .swatch-used::after {
      content: '';
      position: absolute;
      bottom: 2px;
      right: 2px;
      width: 5px;
      height: 5px;
      background: white;
      border-radius: 50%;
      box-shadow: 0 0 2px rgba(0, 0, 0, 0.8);
      pointer-events: none;
    }

    /* Drag-drop styles */
    .palette-grid.drag-active {
      outline: 2px dashed var(--pf-color-accent, #4a9eff);
      outline-offset: 2px;
    }

    .swatch-container.drag-before::before {
      content: '';
      position: absolute;
      left: -2px;
      top: 0;
      bottom: 0;
      width: 3px;
      background: var(--pf-color-accent, #4a9eff);
      border-radius: 1px;
      z-index: 15;
    }

    .swatch-container.drag-after::after {
      content: '';
      position: absolute;
      right: -2px;
      top: 0;
      bottom: 0;
      width: 3px;
      background: var(--pf-color-accent, #4a9eff);
      border-radius: 1px;
      z-index: 15;
    }

    .swatch-container.dragging {
      opacity: 0.4;
    }

    /* Replace mode */
    @keyframes wiggle {
      0%,
      100% {
        transform: rotate(-2deg);
      }
      50% {
        transform: rotate(2deg);
      }
    }

    .palette-grid.replace-mode .swatch-container .swatch {
      animation: wiggle 0.3s ease-in-out infinite;
      cursor: crosshair;
    }

    .palette-grid.replace-mode .swatch-container .swatch:hover {
      animation: none;
      transform: scale(1.15);
      box-shadow: var(--pf-shadow-glow-hover);
    }

    .palette-grid.replace-mode .swatch-delete {
      display: none;
    }

    .delete-dialog {
      width: min(320px, calc(100vw - 32px));
      padding: 16px;
      color: var(--pf-color-text-main);
      background: rgba(13, 16, 21, 0.98);
      border: 1px solid var(--pf-color-border);
      border-radius: var(--pf-radius-md);
      box-shadow: var(--pf-shadow-lg);
    }

    .delete-dialog::backdrop {
      background: rgba(0, 0, 0, 0.64);
      backdrop-filter: blur(4px);
    }

    .delete-dialog form {
      display: grid;
      gap: 12px;
    }

    .delete-dialog h2,
    .delete-dialog p {
      margin: 0;
    }

    .delete-dialog h2 {
      font-size: 13px;
      text-transform: uppercase;
      letter-spacing: 0;
    }

    .delete-dialog p {
      color: var(--pf-color-text-muted);
      font-size: 12px;
      line-height: 1.4;
    }

    .delete-actions {
      display: grid;
      gap: 8px;
    }

    .delete-actions button {
      min-height: 30px;
      padding: 6px 10px;
      color: var(--pf-color-text-main);
      background: var(--pf-color-bg);
      border: 1px solid var(--pf-color-border);
      border-radius: var(--pf-radius-sm);
      cursor: pointer;
      text-align: left;
    }

    .delete-actions button:hover,
    .delete-actions button:focus-visible {
      border-color: var(--pf-color-accent);
    }

    .delete-actions button:disabled {
      opacity: 0.5;
      cursor: not-allowed;
    }

    .delete-actions .cancel {
      text-align: center;
    }
  `;

  @property({ type: Boolean }) replaceMode = false;
  @property({ type: String }) replaceColor: string | null = null;

  @state() private dragOverIndex: number | null = null;
  @state() private isDragging = false;
  @state() private draggedIndex: number | null = null;
  @state() private pendingDelete: PendingDeleteColor | null = null;

  @query('.delete-dialog') private deleteDialog?: HTMLDialogElement;

  private context = defaultProjectContext;

  connectedCallback() {
    super.connectedCallback();
    this.subscribeToActiveProjectContext((context) => {
      this.context.paletteInspection.clear();
      this.context = context;
      this.requestUpdate();
    });
  }

  disconnectedCallback() {
    this.context.paletteInspection.clear();
    super.disconnectedCallback();
  }

  private get colors() {
    return this.context.colors;
  }

  private get palette() {
    return this.context.palette;
  }

  private selectColor(color: string) {
    this.colors.setPrimaryColor(color);
    this.colors.updateLightnessVariations(color);
  }

  private handleSwatchClick(color: string, index: number, e: Event) {
    if (this.replaceMode) {
      e.stopPropagation();
      this.dispatchEvent(
        new CustomEvent('replace-target', {
          detail: { index },
          bubbles: true,
          composed: true,
        })
      );
    } else {
      this.selectColor(color);
    }
  }

  private handleSwatchRightClick(e: MouseEvent, color: string, index: number) {
    e.preventDefault();
    this.dispatchEvent(
      new CustomEvent('swatch-edit', {
        detail: { color, index, anchor: e.currentTarget, context: this.context },
        bubbles: true,
        composed: true,
      })
    );
  }

  private async handleDeleteColor(e: Event, index: number) {
    e.stopPropagation();
    const context = this.context;
    const paletteIndex = index + 1;
    const usage = context.animation.scanPaletteIndexUsage(paletteIndex);

    if (usage.pixelCount === 0) {
      void context.history.execute(
        new DeletePaletteColorCommand(paletteIndex, 'transparent', context)
      );
      return;
    }

    this.pendingDelete = this.getPendingDeleteColor(
      context,
      index,
      usage.pixelCount,
      usage.frameIds.length
    );
    await this.updateComplete;

    if (this.deleteDialog && !this.deleteDialog.open) {
      this.deleteDialog.returnValue = 'cancel';
      this.deleteDialog.showModal();
    }
  }

  private getPendingDeleteColor(
    context: ProjectContext,
    index: number,
    pixelCount: number,
    frameCount: number
  ): PendingDeleteColor {
    const color = context.palette.mainColors.value[index];
    const remainingColors = context.palette.mainColors.value.filter(
      (_, colorIndex) => colorIndex !== index
    );
    const nearestIndex =
      remainingColors.length > 0 ? findClosestColorIndex(color, remainingColors) : 0;

    return {
      context,
      paletteIndex: index + 1,
      color,
      pixelCount,
      frameCount,
      nearestColor: nearestIndex > 0 ? remainingColors[nearestIndex - 1] : null,
    };
  }

  private handleDeleteDialogClose() {
    const pendingDelete = this.pendingDelete;
    const replacement = this.getDeleteDialogReplacement(this.deleteDialog?.returnValue);
    this.pendingDelete = null;

    if (pendingDelete && replacement) {
      void pendingDelete.context.history.execute(
        new DeletePaletteColorCommand(
          pendingDelete.paletteIndex,
          replacement,
          pendingDelete.context
        )
      );
    }
  }

  private getDeleteDialogReplacement(
    choice: string | undefined
  ): DeletePaletteColorReplacement | null {
    if (choice === 'transparent') return 'transparent';
    if (choice === 'nearest' && this.pendingDelete?.nearestColor) return 'nearest';
    return null;
  }

  private handleMarkAsKept(e: Event, color: string) {
    e.stopPropagation();
    this.palette.clearNewFlag(color);
  }

  // Drag-drop handlers
  private handleDragStart(index: number, color: string, e: DragEvent) {
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('application/x-palette-index', String(index));
      e.dataTransfer.setData('application/x-palette-color', color);
    }
    this.isDragging = true;
    this.draggedIndex = index;
  }

  private handleDragEnd() {
    this.isDragging = false;
    this.draggedIndex = null;
    this.dragOverIndex = null;
  }

  private handleDragOver(index: number, e: DragEvent) {
    e.preventDefault();
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = 'move';
    }
    if (this.dragOverIndex !== index) {
      this.dragOverIndex = index;
    }
  }

  private handleDragLeave() {
    this.dragOverIndex = null;
  }

  private handleDrop(targetIndex: number, e: DragEvent) {
    e.preventDefault();
    e.stopPropagation();

    const fromIndex = this.getDroppedPaletteIndex(e);

    if (fromIndex !== null) {
      this.moveDroppedPaletteColor(fromIndex, targetIndex);
    } else {
      this.insertDroppedColor(e, targetIndex);
    }

    this.resetDragState();
  }

  private handleGridDragOver(e: DragEvent) {
    e.preventDefault();
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = 'move';
    }
  }

  private handleGridDrop(e: DragEvent) {
    e.preventDefault();
    const color = e.dataTransfer?.getData('application/x-palette-color');
    const paletteIndexStr = e.dataTransfer?.getData('application/x-palette-index');

    if (color && !paletteIndexStr) {
      this.palette.addColor(color);
    }

    this.resetDragState();
  }

  private resetDragState() {
    this.isDragging = false;
    this.draggedIndex = null;
    this.dragOverIndex = null;
  }

  private getDroppedPaletteIndex(e: DragEvent): number | null {
    const value = e.dataTransfer?.getData('application/x-palette-index');
    if (!value) return null;

    return Number.parseInt(value, 10);
  }

  private moveDroppedPaletteColor(fromIndex: number, targetIndex: number) {
    if (fromIndex === targetIndex || fromIndex === targetIndex - 1) return;

    const adjustedTarget = fromIndex < targetIndex ? targetIndex - 1 : targetIndex;
    this.palette.moveColor(fromIndex, adjustedTarget);
  }

  private insertDroppedColor(e: DragEvent, targetIndex: number) {
    const color = e.dataTransfer?.getData('application/x-palette-color');
    if (color) {
      this.palette.insertColorAt(targetIndex + 1, color);
    }
  }

  private renderSwatch(color: string, index: number, usedColors: Set<string>) {
    const isUsed = usedColors.has(color.toLowerCase());
    const isNew = this.palette.isNewColor(color);

    return html`
      <div
        class="swatch-container ${isNew ? 'new-color' : ''} ${this.dragOverIndex === index ? 'drag-before' : ''} ${this.draggedIndex === index ? 'dragging' : ''}"
        @dragover=${(e: DragEvent) => this.handleDragOver(index, e)}
        @dragleave=${this.handleDragLeave}
        @drop=${(e: DragEvent) => this.handleDrop(index, e)}
      >
        <button
          type="button"
          aria-label="Palette color ${index + 1}, ${color.toUpperCase()}${isUsed ? ", in use" : ""}"
          @pointerenter=${() => this.context.paletteInspection.setSource('hover', index)}
          @pointerleave=${() => this.context.paletteInspection.setSource('hover', null)}
          @focus=${() => this.context.paletteInspection.setSource('focus', index)}
          @blur=${() => this.context.paletteInspection.setSource('focus', null)}
          class="swatch ${isUsed ? 'swatch-used' : ''}"
          style="background-color: ${color}"
          title="${this.getSwatchTitle(color, isUsed)}"
          draggable="${!this.replaceMode}"
          @click=${(e: Event) => this.handleSwatchClick(color, index, e)}
          @contextmenu=${(e: MouseEvent) => this.handleSwatchRightClick(e, color, index)}
          @dragstart=${(e: DragEvent) => this.handleDragStart(index, color, e)}
          @dragend=${this.handleDragEnd}
        ></button>
        <button
          class="swatch-delete"
          @click=${(e: Event) => this.handleDeleteColor(e, index)}
          title="Remove from palette"
          aria-label="Remove ${color} from palette"
        >
          ×
        </button>
        ${
          isNew
            ? html`
                <button
                  class="new-color-badge"
                  @click=${(e: Event) => this.handleMarkAsKept(e, color)}
                  title="Mark as kept"
                  aria-label="Mark ${color} as kept"
                ></button>
              `
            : ''
        }
      </div>
    `;
  }

  private getSwatchTitle(color: string, isUsed: boolean): string {
    const label = this.replaceMode ? `Click to replace with ${this.replaceColor}` : color;
    return isUsed ? `${label} (in use)` : label;
  }

  render() {
    const inspection = this.context.paletteInspection.active;
    const count = this.context.paletteInspection.count.value;
    const colors = this.palette.mainColors.value;
    const usedColors = this.palette.usedColors.value;

    return html`
      <div
        class="palette-grid ${this.isDragging || this.dragOverIndex !== null ? 'drag-active' : ''} ${this.replaceMode ? 'replace-mode' : ''}"
        @dragover=${this.handleGridDragOver}
        @drop=${this.handleGridDrop}
      >
        ${colors.map((color, index) => this.renderSwatch(color, index, usedColors))}
      </div>
      <div class="inspection-status" role="status" aria-label=${inspection && count !== null
        ? `Palette color ${inspection.index + 1}, ${inspection.color}: ${count} visible pixels` : ''}>${inspection && count !== null
        ? `${inspection.index + 1} · ${inspection.color} · ${count} visible pixels`
        : ''}</div>
      ${this.renderDeleteDialog()}
    `;
  }

  private renderDeleteDialog() {
    const pendingDelete = this.pendingDelete ?? {
      paletteIndex: 0,
      color: '',
      pixelCount: 0,
      frameCount: 0,
      nearestColor: null,
    };
    const nearestLabel = pendingDelete.nearestColor
      ? `Replace with nearest palette color (${pendingDelete.nearestColor})`
      : 'Replace with nearest palette color';

    return html`
      <dialog
        class="delete-dialog"
        aria-labelledby="delete-color-title"
        aria-describedby="delete-color-summary"
        @close=${this.handleDeleteDialogClose}
      >
        <form method="dialog">
          <h2 id="delete-color-title">Delete palette color</h2>
          <p id="delete-color-summary">
            Used in ${pendingDelete.pixelCount} pixels across ${pendingDelete.frameCount} frames.
          </p>
          <div class="delete-actions">
            <button value="nearest" ?disabled=${!pendingDelete.nearestColor}>
              ${nearestLabel}
            </button>
            <button value="transparent">Replace with transparency</button>
            <button class="cancel" value="cancel">Cancel</button>
          </div>
        </form>
      </dialog>
    `;
  }
}
