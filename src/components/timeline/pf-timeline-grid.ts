import { css, html, nothing } from 'lit';
import { customElement, query } from 'lit/decorators.js';
import { classMap } from 'lit/directives/class-map.js';
import { BaseComponent } from '../../core/base-component';
import { defaultProjectContext } from '../../stores/project-context';
import { SetCelOpacityCommand } from '../../commands/cel-opacity-command';
import type { Cel, Frame, FrameTag } from '../../types/animation';
import type { Layer } from '../../types/layer';
import '../ui/pf-context-menu';
import type { PFContextMenu, ContextMenuItem } from '../ui/pf-context-menu';
import './pf-timeline-tooltip';
import type { PFTimelineTooltip } from './pf-timeline-tooltip';
import {
  createCelUnlinkRequest,
  createFrameTagRequest,
  executeTimelineProjectState,
} from '../../editor/timeline-project-state';
import {
  getCelUnlinkUnavailableReason,
  buildSharedCelPresentationIndex,
  getSharedCelPresentation,
  sharedCelAccessibleName,
  type SharedCelPresentation,
} from './linked-cel-sharing';

type CelLinkPresentation = {
  isLinked: boolean;
  isHardLinked: boolean;
  linkColor: string | null;
  continuesLeft: boolean;
  continuesRight: boolean;
};

type CelPresentation = {
  key: string;
  hasContent: boolean;
  hasTint: boolean;
  tagColor: string | null;
  hasResizePreview: boolean;
  resizePreviewColor: string | null;
  sharedCel: SharedCelPresentation | null;
  link: CelLinkPresentation;
};

@customElement('pf-timeline-grid')
export class PFTimelineGrid extends BaseComponent {
  static styles = css`
    :host {
      display: flex;
      flex-direction: column;
    }

    .grid-row {
      display: flex;
      height: 32px;
      border-bottom: 1px solid var(--pf-color-border);
    }

    .cel {
      width: 32px;
      height: 100%;
      flex-shrink: 0;
      padding: 0;
      border: 0;
      border-right: 1px solid var(--pf-color-border);
      background: transparent;
      color: inherit;
      font: inherit;
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      box-sizing: border-box;
      position: relative;
    }

    .cel:hover {
      background-color: var(--pf-color-bg-hover);
    }

    .cel.active {
      background-color: var(--pf-color-primary-muted);
      box-shadow: inset 0 0 0 2px var(--pf-color-primary);
    }

    .cel.selected {
      background-color: var(--pf-color-primary-transparent);
      box-shadow: inset 0 0 0 2px var(--pf-color-accent, #4a9eff);
    }

    .cel.active.selected {
      background-color: var(--pf-color-primary-muted);
      // box-shadow: inset 0 0 0 2px var(--pf-color-primary), 0 0 0 2px var(--pf-color-accent, #4a9eff);
    }

    .cel-content {
      width: 5px;
      height: 5px;
      border-radius: 50%;
      background-color: var(--pf-color-text-muted);
      position: relative;
      z-index: 1;
      opacity: 0.8;
    }

    .cel.has-content .cel-content {
      background-color: var(--pf-color-text-main);
    }

    /* Tag column tinting - use real element to avoid ::before conflict with link lines */
    .tag-tint {
      position: absolute;
      inset: 0;
      pointer-events: none;
      opacity: 0.12;
      background-color: var(--tag-tint-color);
      z-index: 0;
    }

    /* Tag resize preview tint - shows during drag */
    .resize-preview-tint {
      position: absolute;
      inset: 0;
      pointer-events: none;
      opacity: 0.25;
      background-color: var(--resize-preview-color);
      z-index: 3;
      border: 2px dashed rgba(255, 255, 255, 0.4);
      box-sizing: border-box;
    }

    /* Collapsed tag cell styling */
    .cel.collapsed-tag {
      cursor: pointer;
    }

    .cel.collapsed-tag:hover {
      filter: brightness(1.1);
    }

    .collapsed-tag-block {
      width: 100%;
      height: 100%;
      opacity: 0.6;
    }

    /* Link pictogram (only for hard-linked shared cels) */
    .link-glyph {
      position: absolute;
      bottom: 2px;
      right: 2px;
      color: var(--link-line-color, var(--pf-color-text-main));
      font-size: 11px;
      line-height: 1;
      z-index: 2;
      text-shadow: 0 1px 1px var(--pf-color-bg-dark);
    }

    /* Soft link spanning lines */
    /* Line connecting to next cel (right side) */
    .cel.link-continues-right::after {
      content: '';
      position: absolute;
      top: 50%;
      left: 50%;
      right: 0;
      height: 2px;
      background-color: var(--link-line-color, var(--pf-color-text-muted));
      transform: translateY(-50%);
      z-index: 1;
    }

    /* Line connecting from previous cel (left side) */
    .cel.link-continues-left::before {
      content: '';
      position: absolute;
      top: 50%;
      left: 0;
      width: 50%;
      height: 2px;
      background-color: var(--link-line-color, var(--pf-color-text-muted));
      transform: translateY(-50%);
      z-index: 1;
    }

    /* Hard link / continuous layer lines (thicker for visual distinction) */
    .cel.hard-linked.link-continues-right::after {
      height: 6px;
    }

    .cel.hard-linked.link-continues-left::before {
      height: 6px;
    }

    .cel:focus-visible {
      outline: 2px solid var(--pf-color-text-main);
      outline-offset: -3px;
      z-index: 4;
    }
  `;

  @query('pf-context-menu') private contextMenu!: PFContextMenu;
  @query('pf-timeline-tooltip') private tooltip!: PFTimelineTooltip;

  // Track original opacity for undo/redo
  private contextMenuOriginalOpacity: number = 100;
  private context = defaultProjectContext;

  connectedCallback() {
    super.connectedCallback();
    this.subscribeToActiveProjectContext((context) => {
      this.context = context;
      this.requestUpdate();
    });
  }

  selectCel(layerId: string, frameId: string, e: MouseEvent) {
    const animation = this.context.animation;
    const anchor = animation.selectionAnchor.value;

    if (e.shiftKey && anchor) {
      // Range select from anchor to clicked cell
      animation.selectCelRange(anchor.layerId, anchor.frameId, layerId, frameId);
    } else if (e.metaKey || e.ctrlKey) {
      // Toggle individual cell (anchor unchanged)
      animation.toggleCel(layerId, frameId);
    } else {
      // Normal click: clear selection, select this cell, set anchor
      animation.clearCelSelection();
      animation.selectCel(layerId, frameId, false);
      animation.setSelectionAnchor(layerId, frameId);
    }

    // Always navigate to clicked cell
    this.context.layers.setActiveLayer(layerId);
    animation.goToFrame(frameId);
  }

  private handleCollapsedTagClick(tag: FrameTag) {
    void executeTimelineProjectState(
      this.context,
      createFrameTagRequest(this.context, {
        kind: 'tag.collapse',
        tagId: tag.id,
        collapsed: false,
      }),
    );
  }

  private handleCelMouseEnter(
    e: MouseEvent,
    layerId: string,
    frameId: string,
    layerName: string,
    frameIndex: number
  ) {
    const target = e.currentTarget as HTMLElement;
    if (!this.tooltip) return;

    const context = this.context;
    // For large canvases, use a capped preview size for performance
    const MAX_PREVIEW_SIZE = 128;
    const width = context.project.width.value;
    const height = context.project.height.value;
    const maxDim = Math.max(width, height);
    const previewScale = maxDim > MAX_PREVIEW_SIZE ? MAX_PREVIEW_SIZE / maxDim : 1;
    const previewWidth = Math.round(width * previewScale);
    const previewHeight = Math.round(height * previewScale);

    // Update tooltip with cel info
    this.tooltip.primaryText = layerName;
    this.tooltip.secondaryText = `Frame ${frameIndex + 1}`;
    this.tooltip.canvasWidth = previewWidth;
    this.tooltip.canvasHeight = previewHeight;

    // Show tooltip and render cel preview
    this.tooltip.show(target);
    requestAnimationFrame(() => {
      const ctx = this.tooltip.getContext();
      if (ctx) {
        ctx.clearRect(0, 0, previewWidth, previewHeight);
        // Get the cel's canvas and draw it scaled
        const celCanvas = context.animation.getCelCanvas(frameId, layerId);
        if (celCanvas) {
          ctx.drawImage(celCanvas, 0, 0, previewWidth, previewHeight);
        }
      }
    });
  }

  private handleCelMouseLeave() {
    if (this.tooltip) {
      this.tooltip.hide();
    }
  }

  private showCelContextMenu(celKey: string, anchor: HTMLElement) {
    const context = this.context;
    const animation = context.animation;
    const cels = animation.cels.value;
    const cel = cels.get(celKey);
    const currentOpacity = cel?.opacity ?? 100;

    // Store for undo/redo
    this.contextMenuOriginalOpacity = currentOpacity;

    const items: ContextMenuItem[] = [
      {
        type: 'slider',
        label: 'Opacity',
        min: 0,
        max: 100,
        value: currentOpacity,
        unit: '%',
        onSliderChange: (value: number) => {
          // Live preview
          animation.setCelOpacity([celKey], value);
        },
        onSliderCommit: (value: number) => {
          // Add to history for undo/redo
          if (value !== this.contextMenuOriginalOpacity) {
            // Restore original, then execute command to record in history
            animation.setCelOpacity([celKey], this.contextMenuOriginalOpacity);
            const beforeOpacities = new Map<string, number>();
            beforeOpacities.set(celKey, this.contextMenuOriginalOpacity);
            void context.history.execute(
              new SetCelOpacityCommand([celKey], beforeOpacities, value, context)
            );
          }
        },
      },
    ];

    if (cel && getSharedCelPresentation(context, cel.layerId, cel.frameId)) {
      const request = createCelUnlinkRequest(context, cel.layerId, cel.frameId);
      const unavailableReason = getCelUnlinkUnavailableReason(context);
      items.push(
        { type: 'divider' },
        {
          type: 'item',
          label: unavailableReason
            ? `Unlink this cel (${unavailableReason})`
            : 'Unlink this cel',
          disabled: unavailableReason !== null,
          action: () => {
            void executeTimelineProjectState(context, request);
          },
        },
      );
    }

    this.contextMenu.show(anchor, items);
  }

  private handleCelContextMenu(e: MouseEvent, celKey: string) {
    e.preventDefault();
    e.stopPropagation();
    this.showCelContextMenu(celKey, e.currentTarget as HTMLElement);
  }

  private handleCelKeyDown(e: KeyboardEvent, celKey: string) {
    if (e.key !== 'ContextMenu' && !(e.shiftKey && e.key === 'F10')) return;
    e.preventDefault();
    e.stopPropagation();
    this.showCelContextMenu(celKey, e.currentTarget as HTMLElement);
  }

  /**
   * Get the tag color for a frame index (for column tinting).
   * Returns null if frame is not in any tag.
   */
  private getTagColorForFrame(frameIndex: number, tags: FrameTag[]): string | null {
    for (const tag of tags) {
      if (frameIndex >= tag.startFrameIndex && frameIndex <= tag.endFrameIndex) {
        return tag.color;
      }
    }
    return null;
  }

  /**
   * Check if a frame is within the tag resize preview range.
   * Returns the preview info if in range, null otherwise.
   */
  private getResizePreviewForFrame(
    frameIndex: number,
    tags: FrameTag[],
  ): { inPreview: boolean; color: string | null } {
    const preview = this.context.animation.tagResizePreview.value;
    if (!preview) return { inPreview: false, color: null };

    if (frameIndex >= preview.previewStart && frameIndex <= preview.previewEnd) {
      const tag = tags.find((t) => t.id === preview.tagId);
      return { inPreview: true, color: tag?.color ?? null };
    }
    return { inPreview: false, color: null };
  }

  /**
   * Build a map of frame index to collapsed tag (if any).
   * For collapsed tags, only the first frame should be rendered,
   * subsequent frames in the range are hidden.
   */
  private getFrameRenderInfo(
    tags: FrameTag[],
    totalFrames: number
  ): Map<number, { tag: FrameTag | null; isFirstOfCollapsed: boolean; isHidden: boolean }> {
    const info = new Map<
      number,
      { tag: FrameTag | null; isFirstOfCollapsed: boolean; isHidden: boolean }
    >();

    // Initialize all frames as normal (not hidden, no tag)
    for (let i = 0; i < totalFrames; i++) {
      info.set(i, { tag: null, isFirstOfCollapsed: false, isHidden: false });
    }

    // Mark frames that are in collapsed tags
    for (const tag of tags) {
      if (tag.collapsed) {
        for (let i = tag.startFrameIndex; i <= tag.endFrameIndex; i++) {
          if (i === tag.startFrameIndex) {
            // First frame of collapsed tag is rendered as the collapsed cell
            info.set(i, { tag, isFirstOfCollapsed: true, isHidden: false });
          } else {
            // Other frames in the collapsed tag are hidden
            info.set(i, { tag, isFirstOfCollapsed: false, isHidden: true });
          }
        }
      }
    }

    return info;
  }

  private renderLayerRow(
    layer: Layer,
    frames: Frame[],
    frameRenderInfo: Map<
      number,
      { tag: FrameTag | null; isFirstOfCollapsed: boolean; isHidden: boolean }
    >,
    tags: FrameTag[],
    sharedCels: ReadonlyMap<string, SharedCelPresentation>,
  ) {
    return html`
      <div class="grid-row">
        ${frames.map((frame, frameIndex) =>
          this.renderFrameCell(layer, frame, frameIndex, frameRenderInfo, tags, sharedCels)
        )}
      </div>
    `;
  }

  private renderFrameCell(
    layer: Layer,
    frame: Frame,
    frameIndex: number,
    frameRenderInfo: Map<
      number,
      { tag: FrameTag | null; isFirstOfCollapsed: boolean; isHidden: boolean }
    >,
    tags: FrameTag[],
    sharedCels: ReadonlyMap<string, SharedCelPresentation>,
  ) {
    const renderInfo = frameRenderInfo.get(frameIndex);

    if (renderInfo?.isHidden) return '';
    if (renderInfo?.isFirstOfCollapsed && renderInfo.tag) {
      return this.renderCollapsedTagCell(renderInfo.tag);
    }

    return this.renderNormalCel(layer, frame, frameIndex, tags, sharedCels);
  }

  private renderCollapsedTagCell(tag: FrameTag) {
    return html`
      <div
        class="cel collapsed-tag"
        @click=${() => this.handleCollapsedTagClick(tag)}
        title="${tag.name} - Click to expand"
      >
        <div class="collapsed-tag-block" style="background-color: ${tag.color};"></div>
      </div>
    `;
  }

  private renderNormalCel(
    layer: Layer,
    frame: Frame,
    frameIndex: number,
    tags: FrameTag[],
    sharedCels: ReadonlyMap<string, SharedCelPresentation>,
  ) {
    const animation = this.context.animation;
    const presentation = this.getCelPresentation(layer, frame, frameIndex, tags, sharedCels);
    const isActive =
      layer.id === this.context.layers.activeLayerId.value &&
      frame.id === animation.currentFrameId.value;
    const isSelected = animation.selectedCelKeys.value.has(presentation.key);
    const celClasses = {
      cel: true,
      active: isActive,
      selected: isSelected,
      'has-content': presentation.hasContent,
      linked: presentation.link.isLinked,
      'hard-linked': presentation.link.isHardLinked,
      'link-continues-left': presentation.link.continuesLeft,
      'link-continues-right': presentation.link.continuesRight,
    };
    const style = this.getCelStyle(
      presentation.hasTint,
      presentation.tagColor,
      presentation.link.isLinked,
      presentation.link.isHardLinked
        ? presentation.link.linkColor
        : 'var(--pf-color-text-muted)',
      presentation.hasResizePreview,
      presentation.resizePreviewColor
    );

    const sharedCel = presentation.sharedCel;
    const accessibleName = sharedCel
      ? sharedCelAccessibleName(layer.name, frameIndex + 1, sharedCel)
      : `${layer.name}, frame ${frameIndex + 1}`;

    return html`
      <button
        type="button"
        class=${classMap(celClasses)}
        style="${style}"
        aria-label=${accessibleName}
        aria-current=${isActive ? 'true' : nothing}
        aria-pressed=${String(isSelected)}
        @click=${(e: MouseEvent) => this.selectCel(layer.id, frame.id, e)}
        @contextmenu=${(e: MouseEvent) => this.handleCelContextMenu(e, presentation.key)}
        @keydown=${(e: KeyboardEvent) => this.handleCelKeyDown(e, presentation.key)}
        @mouseenter=${(e: MouseEvent) =>
          this.handleCelMouseEnter(e, layer.id, frame.id, layer.name, frameIndex)}
        @mouseleave=${this.handleCelMouseLeave}
      >
        ${presentation.hasTint ? html`<span class="tag-tint"></span>` : ''}
        ${presentation.hasResizePreview ? html`<span class="resize-preview-tint"></span>` : ''}
        <span class="cel-content"></span>
        ${presentation.link.isHardLinked ? html`<span class="link-glyph" aria-hidden="true">⛓</span>` : ''}
      </button>
    `;
  }

  private getCelPresentation(
    layer: Layer,
    frame: Frame,
    frameIndex: number,
    tags: FrameTag[],
    sharedCels: ReadonlyMap<string, SharedCelPresentation>,
  ): CelPresentation {
    const animation = this.context.animation;
    const key = animation.getCelKey(layer.id, frame.id);
    const cel = animation.cels.value.get(key);
    const isRuntimeEmpty = !!cel && animation.isRuntimeEmptyCel(cel);
    const tagColor = this.getTagColorForFrame(frameIndex, tags);
    const resizePreview = this.getResizePreviewForFrame(frameIndex, tags);
    const sharedCel = sharedCels.get(key) ?? null;

    return {
      key,
      hasContent: !!cel && !isRuntimeEmpty,
      hasTint: tagColor !== null,
      tagColor,
      hasResizePreview: resizePreview.inPreview,
      resizePreviewColor: resizePreview.color,
      sharedCel,
      link: this.getCelLinkPresentation(
        layer.id,
        frameIndex,
        cel,
        isRuntimeEmpty,
        sharedCel !== null,
      ),
    };
  }

  private getCelLinkPresentation(
    layerId: string,
    frameIndex: number,
    cel: Cel | undefined,
    isRuntimeEmpty: boolean,
    isHardLinked: boolean,
  ): CelLinkPresentation {
    const linkedCelId = isRuntimeEmpty ? undefined : cel?.linkedCelId;
    const isLinked = linkedCelId != null;
    const continuity = this.getLinkContinuity(layerId, frameIndex, linkedCelId);

    return {
      isLinked,
      isHardLinked,
      linkColor: linkedCelId != null ? this.context.animation.getLinkColor(linkedCelId) : null,
      continuesLeft: continuity.left,
      continuesRight: continuity.right,
    };
  }

  private getLinkContinuity(layerId: string, frameIndex: number, linkedCelId: string | undefined) {
    if (!linkedCelId) return { left: false, right: false };

    const animation = this.context.animation;
    const frames = animation.frames.value;
    return {
      left: this.frameHasLink(layerId, frames[frameIndex - 1], linkedCelId),
      right: this.frameHasLink(layerId, frames[frameIndex + 1], linkedCelId),
    };
  }

  private frameHasLink(layerId: string, frame: Frame | undefined, linkedCelId: string): boolean {
    if (!frame) return false;
    const key = this.context.animation.getCelKey(layerId, frame.id);
    return this.context.animation.cels.value.get(key)?.linkedCelId === linkedCelId;
  }

  private getCelStyle(
    hasTint: boolean,
    tagColor: string | null,
    isLinked: boolean,
    linkColor: string | null,
    hasResizePreview: boolean,
    resizePreviewColor: string | null
  ): string {
    return [
      hasTint ? `--tag-tint-color: ${tagColor}` : '',
      isLinked ? `--link-line-color: ${linkColor}` : '',
      hasResizePreview ? `--resize-preview-color: ${resizePreviewColor}` : '',
    ]
      .filter(Boolean)
      .join('; ');
  }

  render() {
    const layerStore = this.context.layers;
    const layers = [...layerStore.layers.value].reverse();
    const animation = this.context.animation;
    const frames = animation.frames.value;
    const tags = animation.tags.value;
    const frameRenderInfo = this.getFrameRenderInfo(tags, frames.length);
    const sharedCels = buildSharedCelPresentationIndex(this.context);

    return html`
      ${layers.map((layer) => this.renderLayerRow(layer, frames, frameRenderInfo, tags, sharedCels))}
      <pf-context-menu></pf-context-menu>
      <pf-timeline-tooltip></pf-timeline-tooltip>
    `;
  }
}
