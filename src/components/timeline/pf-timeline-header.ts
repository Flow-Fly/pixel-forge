import { html, css } from 'lit';
import { keyed } from 'lit/directives/keyed.js';
import { customElement, property, state, query } from 'lit/decorators.js';
import type { TimelineWindow } from './timeline-window';
import { BaseComponent } from '../../core/base-component';
import { defaultProjectContext } from '../../stores/project-context';
import {
  SetFrameDurationCommand,
  AddFrameCommand,
  DeleteFrameCommand,
} from '../../commands/animation-commands';
import './pf-timeline-tooltip';
import './pf-tag-preview';
import '../ui/pf-context-menu';
import './timeline-header/pf-timeline-tag-bars';
import './timeline-header/pf-timeline-frame-cells';
import './timeline-header/pf-timeline-resize-preview';
import type { PFTimelineTooltip } from './pf-timeline-tooltip';
import type { PFTagPreview } from './pf-tag-preview';
import type { PFContextMenu, ContextMenuItem } from '../ui/pf-context-menu';
import type { PFTimelineResizePreview } from './timeline-header/pf-timeline-resize-preview';
import type { FrameTag } from '../../types/animation';
import {
  createCelUnlinkRequest,
  executeTimelineProjectState,
} from '../../editor/timeline-project-state';
import type {
  FrameTagRequest,
  FrameTagRequestInput,
} from '../../editor/timeline-project-state';
import type { ProjectTarget } from '../../editor/contracts';
import {
  getCelUnlinkUnavailableReason,
  getSharedCelPresentation,
  type SharedCelPresentation,
  sharedCelFrameIndex,
} from './linked-cel-sharing';

const DURATION_UNIT_KEY = 'pf-timeline-duration-unit';
const TAG_COLORS = [
  '#e74c3c',
  '#3498db',
  '#2ecc71',
  '#f39c12',
  '#9b59b6',
  '#1abc9c',
  '#e91e63',
  '#00bcd4',
  '#ff5722',
  '#607d8b',
  '#795548',
  '#8bc34a',
];

type TagRequestInput = FrameTagRequestInput;
type TagRequestBuilder = (request: TagRequestInput) => FrameTagRequest;

@customElement('pf-timeline-header')
export class PFTimelineHeader extends BaseComponent {
  @property({ attribute: false }) frameWindow?: TimelineWindow;

  static styles = css`
    :host {
      display: flex;
      align-items: flex-end;
      height: 114px;
      background-color: rgba(255, 255, 255, 0.018);
      border-bottom: 1px solid var(--pf-color-border);
      position: relative;
      text-transform: uppercase;
      letter-spacing: 0;
    }

    .linked-cel-context {
      position: absolute;
      top: 22px;
      display: flex;
      align-items: center;
      gap: 6px;
      min-width: 0;
      max-width: min(360px, calc(100vw - 230px));
      height: 22px;
      padding: 0 6px;
      border: 1px solid var(--pf-color-border-strong);
      border-radius: var(--pf-radius-sm);
      box-sizing: border-box;
      background: var(--pf-color-bg-surface);
      color: var(--pf-color-text-main);
      font-size: 10px;
      text-transform: none;
      z-index: 6;
    }

    .linked-cel-context:focus-within ~ pf-timeline-frame-cells {
      --shared-impact-opacity: 1;
    }

    @media (hover: hover) and (pointer: fine) {
      .linked-cel-context:hover ~ pf-timeline-frame-cells {
        --shared-impact-opacity: 1;
      }
    }

    .linked-cel-context strong {
      font-weight: 600;
    }

    .linked-cel-context .link-glyph {
      flex: 0 0 auto;
    }

    .linked-cel-context .copy {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .linked-cel-context button {
      flex: 0 0 auto;
      border: 1px solid var(--pf-color-border-strong);
      border-radius: var(--pf-radius-sm);
      background: var(--pf-color-bg-input);
      color: inherit;
      font: inherit;
      padding: 2px 5px;
      cursor: pointer;
    }

    .linked-cel-context button:focus-visible {
      outline: 2px solid var(--pf-color-text-main);
      outline-offset: 1px;
    }
  `;

  @state() private durationUnit: 'ms' | 'fps' = 'ms';

  // Tag resize state
  @state() private resizingTagId: string | null = null;
  @state() private resizingEdge: 'left' | 'right' | null = null;
  @state() private resizePreviewIndex: number | null = null;

  // Pending tag creation state
  @state() private pendingTagName: string = '';
  @state() private pendingTagColor: string = '';
  @state() private pendingTagFrameIndex: number = -1;

  private menuAnchorElement: HTMLElement | null = null;
  private context = defaultProjectContext;
  private resizeContext = defaultProjectContext;
  private resizeTarget: ProjectTarget | null = null;
  private resizeExpectedRevision = 0;

  @query('pf-timeline-tooltip') private tooltip!: PFTimelineTooltip;
  @query('pf-context-menu') private contextMenu!: PFContextMenu;
  @query('pf-tag-preview') private tagPreview!: PFTagPreview;
  @query('pf-timeline-resize-preview') private resizePreview!: PFTimelineResizePreview;

  connectedCallback() {
    super.connectedCallback();
    this.subscribeToActiveProjectContext((context) => {
      this.context = context;
      this.requestUpdate();
    });
    const saved = localStorage.getItem(DURATION_UNIT_KEY);
    if (saved === 'fps' || saved === 'ms') {
      this.durationUnit = saved;
    }
    this.updateTagsCollapsedClass();
  }

  protected updated(changedProperties: Map<string, unknown>): void {
    super.updated(changedProperties);
    this.updateTagsCollapsedClass();
  }

  private updateTagsCollapsedClass() {
    const tagsExpanded = this.context.animation.tagsExpanded.value;
    this.classList.toggle('tags-collapsed', !tagsExpanded);
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    window.removeEventListener('mousemove', this.handleTagResizeMove);
    window.removeEventListener('mouseup', this.handleTagResizeEnd);
  }

  /** Set duration unit - called externally from playback controls */
  setDurationUnit(unit: 'ms' | 'fps') {
    this.durationUnit = unit;
    localStorage.setItem(DURATION_UNIT_KEY, unit);
  }

  // ==========================================
  // Frame hover handlers
  // ==========================================

  private handleFrameHoverStart(e: CustomEvent) {
    const { frameId, frameIndex, target } = e.detail;
    const context = this.context;
    const frame = context.animation.frames.value.find((f) => f.id === frameId);
    if (!frame || !this.tooltip) return;

    const durationText =
      this.durationUnit === 'fps'
        ? `${Math.round(1000 / frame.duration)}fps`
        : `${frame.duration}ms`;
    const tags = context.animation.getTagsForFrame(frameIndex);
    const tagText = tags.length > 0 ? tags.map((t) => t.name).join(', ') : '';

    this.tooltip.primaryText = `Frame ${frameIndex + 1} · ${durationText}`;
    this.tooltip.secondaryText = tagText;
    this.tooltip.metadataOnly = true;
    this.tooltip.show(target);
  }

  private handleFrameHoverEnd() {
    if (this.tooltip) {
      this.tooltip.hide();
    }
  }

  private createTagRequestBuilder(context: typeof this.context): TagRequestBuilder {
    const target = { projectId: context.project.id.value };
    const expectedRevision = context.project.revision.value;
    return (request) => ({ ...request, target, expectedRevision });
  }

  private createTagEditFields(
    tag: FrameTag,
    context: typeof this.context,
    tagRequest = this.createTagRequestBuilder(context),
  ): ContextMenuItem[] {
    return [
      {
        type: 'input',
        label: 'Tag Name',
        inputValue: tag.name,
        placeholder: 'Enter tag name',
        onInputSubmit: (name: string) => {
          if (name.trim()) {
            void executeTimelineProjectState(
              context,
              tagRequest({ kind: 'tag.rename', tagId: tag.id, name: name.trim() }),
            );
          }
        },
      },
      {
        type: 'color-picker',
        label: 'Tag Color',
        colors: TAG_COLORS,
        selectedColor: tag.color,
        onColorSelect: (color: string) => {
          void executeTimelineProjectState(
            context,
            tagRequest({ kind: 'tag.recolor', tagId: tag.id, color }),
          );
        },
      },
      { type: 'divider' },
    ];
  }

  // ==========================================
  // Frame context menu
  // ==========================================

  private handleFrameContextMenu(e: CustomEvent) {
    const { frameId, frameIndex, anchor } = e.detail;
    const context = this.context;
    const animation = context.animation;
    const frames = animation.frames.value;
    const frame = frames[frameIndex];
    if (!frame) return;

    this.menuAnchorElement = anchor;
    const existingTags = animation.getTagsForFrame(frameIndex);
    const originalDuration = frame.duration;
    const tagRequest = this.createTagRequestBuilder(context);

    const items: ContextMenuItem[] = [
      {
        type: 'slider',
        label: this.durationUnit === 'fps' ? 'Frame Rate (FPS)' : 'Duration',
        min: this.durationUnit === 'fps' ? 1 : 10,
        max: this.durationUnit === 'fps' ? 60 : 2000,
        step: this.durationUnit === 'fps' ? 1 : 10,
        value: this.durationUnit === 'fps' ? Math.round(1000 / frame.duration) : frame.duration,
        onSliderChange: (value: number) => {
          const durationMs = this.durationUnit === 'fps' ? Math.round(1000 / value) : value;
          animation.setFrameDuration(frameId, durationMs);
        },
        onSliderCommit: (value: number) => {
          const durationMs = this.durationUnit === 'fps' ? Math.round(1000 / value) : value;
          if (durationMs !== originalDuration) {
            void context.history.execute(
              new SetFrameDurationCommand(frameId, durationMs, originalDuration, context)
            );
          }
        },
      },
      { type: 'divider' },
      {
        type: 'item',
        label: '📋 Duplicate Frame',
        action: () => {
          void context.history.execute(new AddFrameCommand(true, frameId, context));
        },
      },
      {
        type: 'item',
        label: '🗑 Delete Frame',
        disabled: frames.length <= 1,
        action: () => {
          void context.history.execute(new DeleteFrameCommand(frameId, context));
        },
      },
      { type: 'divider' },
    ];

    if (existingTags.length > 0) {
      const tag = existingTags[0];
      items.push(
        {
          type: 'item',
          label: `✏️ Edit Tag "${tag.name}"`,
          keepOpen: true,
          action: () => this.showTagEditMenu(tag.id, context),
        },
        {
          type: 'item',
          label: '🏷️ Remove from Tag',
          action: () => {
            void executeTimelineProjectState(
              context,
              tagRequest({
                kind: 'tag.remove-frame',
                tagId: tag.id,
                frameIndex,
              }),
            );
          },
        }
      );
    } else {
      items.push({
        type: 'item',
        label: '🏷️ Add Tag',
        keepOpen: true,
        action: () => this.showAddTagMenu(frameIndex, context),
      });
    }

    this.contextMenu.show(anchor, items);
  }

  // ==========================================
  // Tag context menu
  // ==========================================

  private handleTagContextMenu(e: CustomEvent) {
    const { tagId, anchor } = e.detail;
    const context = this.context;
    const animation = context.animation;
    const tag = animation.tags.value.find((t) => t.id === tagId);
    if (!tag) return;

    const isActiveLoop = animation.activeTagId.value === tagId;
    this.menuAnchorElement = anchor;
    const totalFrames = animation.frames.value.length;
    const tagRequest = this.createTagRequestBuilder(context);

    const items: ContextMenuItem[] = [
      ...this.createTagEditFields(tag, context, tagRequest),
      {
        type: 'input',
        inputType: 'number',
        label: 'Start Frame',
        inputValue: String(tag.startFrameIndex + 1),
        inputMin: 1,
        inputMax: totalFrames,
        onNumberChange: (value: number) => {
          const newStart = value - 1;
          if (newStart >= 0 && newStart <= tag.endFrameIndex) {
            void executeTimelineProjectState(
              context,
              tagRequest({
                kind: 'tag.range',
                tagId,
                startFrameIndex: newStart,
                endFrameIndex: tag.endFrameIndex,
              }),
            );
          }
        },
      },
      {
        type: 'input',
        inputType: 'number',
        label: 'End Frame',
        inputValue: String(tag.endFrameIndex + 1),
        inputMin: 1,
        inputMax: totalFrames,
        onNumberChange: (value: number) => {
          const newEnd = value - 1;
          if (newEnd >= tag.startFrameIndex && newEnd < totalFrames) {
            void executeTimelineProjectState(
              context,
              tagRequest({
                kind: 'tag.range',
                tagId,
                startFrameIndex: tag.startFrameIndex,
                endFrameIndex: newEnd,
              }),
            );
          }
        },
      },
      { type: 'divider' },
      {
        type: 'item',
        label: isActiveLoop ? '⏹ Stop Loop' : '🔁 Loop This Tag',
        action: () => {
          if (isActiveLoop) {
            animation.setPlaybackMode('all');
          } else {
            animation.setPlaybackMode('tag', tagId);
          }
        },
      },
      { type: 'divider' },
      {
        type: 'item',
        label: '🗑 Delete Tag',
        action: () => {
          void executeTimelineProjectState(
            context,
            tagRequest({ kind: 'tag.delete', tagId }),
          );
        },
      },
    ];

    this.contextMenu.show(anchor, items);
  }

  private showTagEditMenu(tagId: string, context = this.context) {
    const animation = context.animation;
    const tag = animation.tags.value.find((t) => t.id === tagId);
    if (!tag || !this.menuAnchorElement) return;
    const tagRequest = this.createTagRequestBuilder(context);

    const items: ContextMenuItem[] = [
      ...this.createTagEditFields(tag, context, tagRequest),
      {
        type: 'item',
        label: '🗑 Delete Tag',
        action: () => {
          void executeTimelineProjectState(
            context,
            tagRequest({ kind: 'tag.delete', tagId }),
          );
        },
      },
    ];

    this.contextMenu.show(this.menuAnchorElement, items);
  }

  private showAddTagMenu(frameIndex: number, context = this.context) {
    if (!this.menuAnchorElement) return;

    this.pendingTagName = 'New Tag';
    this.pendingTagColor = TAG_COLORS[0];
    this.pendingTagFrameIndex = frameIndex;
    const tagTarget = { projectId: context.project.id.value };
    const tagExpectedRevision = context.project.revision.value;

    const items: ContextMenuItem[] = [
      {
        type: 'input',
        label: 'Tag Name',
        inputValue: 'New Tag',
        placeholder: 'Enter tag name',
        onInputChange: (name: string) => {
          this.pendingTagName = name;
        },
      },
      {
        type: 'color-picker',
        label: 'Tag Color',
        colors: TAG_COLORS,
        selectedColor: TAG_COLORS[0],
        onColorSelect: (color: string) => {
          this.pendingTagColor = color;
        },
      },
      { type: 'divider' },
      {
        type: 'item',
        label: '✓ Create Tag',
        action: () => {
          const name = this.pendingTagName.trim() || 'New Tag';
          void executeTimelineProjectState(context, {
            kind: 'tag.create',
            target: tagTarget,
            expectedRevision: tagExpectedRevision,
            name,
            color: this.pendingTagColor,
            startFrameIndex: this.pendingTagFrameIndex,
            endFrameIndex: this.pendingTagFrameIndex,
          });
          this.pendingTagName = '';
          this.pendingTagColor = '';
          this.pendingTagFrameIndex = -1;
        },
      },
    ];

    this.contextMenu.show(this.menuAnchorElement, items);
  }

  // ==========================================
  // Tag hover handlers (for collapsed tags)
  // ==========================================

  private handleTagHoverStart(e: CustomEvent) {
    const { tagId, target } = e.detail;
    const rect = (target as HTMLElement).getBoundingClientRect();

    if (this.tagPreview) {
      this.tagPreview.showWithDelay(tagId, rect.left + rect.width / 2, rect.top);
    }
  }

  private handleTagHoverEnd() {
    if (this.tagPreview) {
      this.tagPreview.hide();
    }
  }

  // ==========================================
  // Tag resize handlers
  // ==========================================

  private handleTagResizeStart(e: CustomEvent) {
    const { tagId, edge } = e.detail;
    this.resizingTagId = tagId;
    this.resizingEdge = edge;
    this.resizeContext = this.context;
    this.resizeTarget = { projectId: this.context.project.id.value };
    this.resizeExpectedRevision = this.context.project.revision.value;

    window.addEventListener('mousemove', this.handleTagResizeMove);
    window.addEventListener('mouseup', this.handleTagResizeEnd);
  }

  private handleTagResizeMove = (e: MouseEvent) => {
    if (!this.resizingTagId || !this.resizingEdge) return;
    const animation = this.resizeContext.animation;

    const rect = this.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const frameWidth = 32;
    const frameIndex = Math.floor(x / frameWidth);

    const maxFrameIndex = animation.frames.value.length - 1;
    const clampedIndex = Math.max(0, Math.min(maxFrameIndex, frameIndex));

    this.resizePreviewIndex = clampedIndex;

    const tag = animation.tags.value.find((t) => t.id === this.resizingTagId);
    if (tag) {
      const previewStart =
        this.resizingEdge === 'left'
          ? Math.min(clampedIndex, tag.endFrameIndex)
          : tag.startFrameIndex;
      const previewEnd =
        this.resizingEdge === 'right'
          ? Math.max(clampedIndex, tag.startFrameIndex)
          : tag.endFrameIndex;
      animation.setTagResizePreview(this.resizingTagId, previewStart, previewEnd);

      // Update resize preview component
      if (this.resizePreview) {
        this.resizePreview.tagId = this.resizingTagId;
        this.resizePreview.edge = this.resizingEdge;
        this.resizePreview.previewIndex = clampedIndex;
        this.resizePreview.headerRect = rect;
      }
    }
  };

  private getPendingTagRange(): {
    readonly tagId: string;
    readonly target: ProjectTarget;
    readonly expectedRevision: number;
    readonly startFrameIndex: number;
    readonly endFrameIndex: number;
  } | null {
    if (!this.resizingTagId || !this.resizingEdge || this.resizePreviewIndex === null) return null;
    if (!this.resizeTarget) return null;

    const tag = this.resizeContext.animation.tags.value.find(
      (item) => item.id === this.resizingTagId,
    );
    if (!tag) return null;

    const { startFrameIndex: nextStart, endFrameIndex: nextEnd } = calculateTagResizeRange(
      tag,
      this.resizingEdge,
      this.resizePreviewIndex,
    );
    if (nextStart === tag.startFrameIndex && nextEnd === tag.endFrameIndex) return null;

    return {
      tagId: this.resizingTagId,
      target: this.resizeTarget,
      expectedRevision: this.resizeExpectedRevision,
      startFrameIndex: nextStart,
      endFrameIndex: nextEnd,
    };
  }

  private commitTagResize(): void {
    const range = this.getPendingTagRange();
    if (!range) return;

    void executeTimelineProjectState(this.resizeContext, {
      kind: 'tag.range',
      target: range.target,
      expectedRevision: range.expectedRevision,
      tagId: range.tagId,
      startFrameIndex: range.startFrameIndex,
      endFrameIndex: range.endFrameIndex,
    });
  }

  private handleTagResizeEnd = () => {
    this.commitTagResize();

    this.resizeContext.animation.setTagResizePreview(null);
    this.resizingTagId = null;
    this.resizingEdge = null;
    this.resizePreviewIndex = null;
    this.resizeTarget = null;

    if (this.resizePreview) {
      this.resizePreview.tagId = null;
      this.resizePreview.edge = null;
      this.resizePreview.previewIndex = null;
      this.resizePreview.hide();
    }

    window.removeEventListener('mousemove', this.handleTagResizeMove);
    window.removeEventListener('mouseup', this.handleTagResizeEnd);
  };

  private unlinkCel(context: typeof this.context, layerId: string, frameId: string) {
    void executeTimelineProjectState(
      context,
      createCelUnlinkRequest(context, layerId, frameId),
    );
  }

  private renderSharedCelContext(sharedCel: SharedCelPresentation | null) {
    const context = this.context;
    const layerId = context.layers.activeLayerId.value;
    const frameId = context.animation.currentFrameId.value;
    if (!layerId || !frameId) return '';

    if (!sharedCel) return '';

    const frameIndex = sharedCelFrameIndex(context.animation.frames.value, frameId);
    if (frameIndex < 0) return '';
    const visualFrameIndex = getVisualFrameIndex(frameIndex, context.animation.tags.value);
    const unavailableReason = getCelUnlinkUnavailableReason(context);
    const unlinkLabel = unavailableReason
      ? `Unlink this cel. ${unavailableReason}`
      : 'Unlink this cel';

    return html`
      <div
        class="linked-cel-context"
        data-shared-cel-context
        role="group"
        aria-label="Shared cel — affects frames ${sharedCel.affectedFrames}"
        style="left: ${visualFrameIndex * 32}px"
      >
        <span class="link-glyph" aria-hidden="true">⛓</span>
        <span class="copy">
          <strong>Shared cel</strong> — affects frames ${sharedCel.affectedFrames}
        </span>
        <button
          type="button"
          ?disabled=${unavailableReason !== null}
          title=${unavailableReason ?? 'Unlink this cel'}
          aria-label=${unlinkLabel}
          @click=${() => this.unlinkCel(context, layerId, frameId)}
        >
          Unlink this cel
        </button>
      </div>
    `;
  }

  render() {
    const layerId = this.context.layers.activeLayerId.value;
    const frameId = this.context.animation.currentFrameId.value;
    const sharedCel = layerId ? getSharedCelPresentation(this.context, layerId, frameId) : null;
    const sharedFrameIds = new Set(sharedCel?.members.map(member => member.frameId));
    return html`
      ${keyed(this.context, this.renderSharedCelContext(sharedCel))}
      <pf-timeline-tag-bars
        .resizingTagId=${this.resizingTagId}
        @tag-context-menu=${this.handleTagContextMenu}
        @tag-hover-start=${this.handleTagHoverStart}
        @tag-hover-end=${this.handleTagHoverEnd}
        @tag-resize-start=${this.handleTagResizeStart}
      ></pf-timeline-tag-bars>

      <pf-timeline-frame-cells
        .frameWindow=${this.frameWindow}
        .sharedFrameIds=${sharedFrameIds}
        @frame-context-menu=${this.handleFrameContextMenu}
        @frame-hover-start=${this.handleFrameHoverStart}
        @frame-hover-end=${this.handleFrameHoverEnd}
      ></pf-timeline-frame-cells>

      <pf-timeline-resize-preview></pf-timeline-resize-preview>

      <pf-timeline-tooltip></pf-timeline-tooltip>
      <pf-context-menu></pf-context-menu>
      <pf-tag-preview></pf-tag-preview>
    `;
  }
}

function getVisualFrameIndex(frameIndex: number, tags: readonly FrameTag[]): number {
  let visualOffset = 0;

  for (const tag of [...tags].sort((first, second) => first.startFrameIndex - second.startFrameIndex)) {
    if (!tag.collapsed) continue;
    if (frameIndex < tag.startFrameIndex) break;
    if (frameIndex <= tag.endFrameIndex) {
      return tag.startFrameIndex + visualOffset;
    }
    visualOffset -= tag.endFrameIndex - tag.startFrameIndex;
  }

  return frameIndex + visualOffset;
}

function calculateTagResizeRange(
  tag: FrameTag,
  edge: 'left' | 'right',
  previewIndex: number,
): { readonly startFrameIndex: number; readonly endFrameIndex: number } {
  return {
    startFrameIndex: edge === 'left'
      ? Math.min(previewIndex, tag.endFrameIndex)
      : tag.startFrameIndex,
    endFrameIndex: edge === 'right'
      ? Math.max(previewIndex, tag.startFrameIndex)
      : tag.endFrameIndex,
  };
}
