import { DIFFERENCE_COLORS } from '../canvas/frame-differences';
import { html, css, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { BaseComponent } from '../../core/base-component';
import { defaultProjectContext } from '../../stores/project-context';
import { AddFrameCommand, DeleteFrameCommand } from '../../commands/animation-commands';
import { togglePlayback } from '../../services/playback-action';

const DURATION_UNIT_KEY = 'pf-timeline-duration-unit';

@customElement('pf-playback-controls')
export class PFPlaybackControls extends BaseComponent {
  static styles = css`
    :host {
      display: flex;
      gap: var(--pf-spacing-2);
      align-items: center;
    }

    button {
      background: var(--pf-color-bg-input);
      border: 1px solid var(--pf-color-border);
      color: var(--pf-color-text-secondary);
      padding: 5px 10px;
      border-radius: var(--pf-radius-sm);
      cursor: pointer;
      font-size: 12px;
      text-transform: uppercase;
      white-space: nowrap;
      letter-spacing: 0;
    }

    button:hover:not(:disabled) {
      background-color: var(--pf-color-bg-hover);
      border-color: var(--pf-color-border-strong);
      color: var(--pf-color-text-main);
    }

    button:focus-visible,
    .unit-toggle:focus-visible {
      outline: 2px solid var(--pf-color-accent);
      outline-offset: 2px;
    }

    button:disabled {
      cursor: not-allowed;
      opacity: 0.45;
    }

    button.active {
      background-color: var(--pf-color-primary-transparent);
      color: var(--pf-color-accent-hover);
      border-color: var(--pf-color-primary);
      box-shadow: var(--pf-shadow-glow);
    }

    .difference-toggle {
      flex-shrink: 0;
      white-space: nowrap;
    }
    .difference-status {
      flex-shrink: 0;
      display: grid;
      gap: 2px;
      font-size: 11px;
      line-height: 1.4;
      white-space: nowrap;
    }
    .difference-counts {
      display: flex;
      gap: 4px;
    }

    @media (max-width: 990px) {
      .difference-toggle > span { display: none; }
      .difference-word {
        position: absolute;
        width: 1px;
        height: 1px;
        overflow: hidden;
        clip-path: inset(50%);
      }
      .difference-counts { gap: 3px; }
    }

    .info-text {
      font-size: 12px;
      color: var(--pf-color-text-muted);
      margin-left: 8px;
      display: flex;
      align-items: center;
      gap: 4px;
    }

    .unit-toggle {
      background: transparent;
      border: 0;
      color: inherit;
      cursor: pointer;
      font: inherit;
      min-height: 0;
      padding: 2px 4px;
      border-radius: var(--pf-radius-sm);
      transition: background-color 0.15s;
    }

    .unit-toggle:hover {
      background-color: var(--pf-color-bg-hover);
      color: var(--pf-color-text-main);
    }

    @media (max-width: 760px), (max-height: 500px) and (orientation: landscape) {
      button,
      .unit-toggle {
        min-height: 44px;
        min-width: 44px;
      }
    }
  `;

  @state() private durationUnit: 'ms' | 'fps' = 'ms';
  @property({ type: Boolean }) compact = false;
  private context = defaultProjectContext;

  // fallow-ignore-next-line code-duplication -- Playback and timeline-header controls independently subscribe to the active project context.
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
  }

  togglePlay() {
    togglePlayback(this.context.animation);
  }

  addFrame() {
    if (this.context.guidedDrawing.active) return;
    void this.context.history.execute(new AddFrameCommand(true, undefined, this.context));
  }

  deleteFrame() {
    if (this.context.guidedDrawing.active) return;
    const currentFrameId = this.context.animation.currentFrameId.value;
    if (currentFrameId) {
      void this.context.history.execute(new DeleteFrameCommand(currentFrameId, this.context));
    }
  }

  private toggleUnit() {
    this.durationUnit = this.durationUnit === 'ms' ? 'fps' : 'ms';
    localStorage.setItem(DURATION_UNIT_KEY, this.durationUnit);

    // Dispatch event to notify timeline header
    this.dispatchEvent(
      new CustomEvent('unit-change', {
        detail: { unit: this.durationUnit },
        bubbles: true,
        composed: true,
      })
    );
  }

  private getEffectiveFPS(): number {
    const frames = this.context.animation.frames.value;
    if (frames.length === 0) return 0;

    const totalDuration = frames.reduce((sum, f) => sum + f.duration, 0);
    const avgDuration = totalDuration / frames.length;
    return Math.round(1000 / avgDuration);
  }

  private getTotalDuration(): number {
    const frames = this.context.animation.frames.value;
    if (frames.length === 0) return 0;

    return frames.reduce((sum, f) => sum + f.duration, 0);
  }

  private formatDuration(ms: number): string {
    if (ms >= 1000) {
      const seconds = ms / 1000;
      return `${seconds.toFixed(2)}s`;
    }
    return `${ms}ms`;
  }

  private renderFrameDifferences() {
    const differences = this.context.frameDifferences;
    const inspecting = differences.active;
    const status = differences.status.value;
    const differenceTitle = differences.available
      ? 'Frame differences (hold D; Escape to exit)'
      : 'Frame differences unavailable: needs a previous frame and no active edit or playback';
    return html`
      <button type="button" aria-label=${differenceTitle} title=${differenceTitle}
        aria-pressed=${String(inspecting)} class=${inspecting ? 'difference-toggle active' : 'difference-toggle'}
        ?disabled=${!differences.available} @click=${() => differences.toggle()}>
        Δ <span>Differences</span>
      </button>
      ${inspecting && status ? html`
        <span role="status" class="difference-status">
          <span><span class="difference-word">Frames </span>${status.previous} → ${status.current}:
            ${status.added + status.removed + status.changed === 0 ? 'No differences' : nothing}
          </span>
          <span class="difference-counts">
          <span style="color: rgb(${DIFFERENCE_COLORS.added.slice(0, 3).join(' ')})">+ <span class="difference-word">added </span>${status.added}</span> ·
          <span style="color: rgb(${DIFFERENCE_COLORS.removed.slice(0, 3).join(' ')})">− <span class="difference-word">removed </span>${status.removed}</span> ·
          <span style="color: rgb(${DIFFERENCE_COLORS.changed.slice(0, 3).join(' ')})">Δ <span class="difference-word">changed </span>${status.changed}</span>
          </span>
        </span>` : nothing}
    `;
  }

  render() {
    const animation = this.context.animation;
    const isPlaying = animation.isPlaying.value;
    const frameCount = animation.frames.value.length;
    const effectiveFPS = this.getEffectiveFPS();
    const totalDuration = this.getTotalDuration();
    const guidedProject = this.context.guidedDrawing.active;

      return html`
      <button type="button" aria-label="First frame" @click=${() => animation.goToFrame(animation.frames.value[0]?.id)}>|&lt;</button>
      <button type="button" class=${isPlaying ? 'active' : ''} aria-label=${isPlaying ? 'Pause playback' : 'Play playback'} @click=${this.togglePlay}>
        ${isPlaying ? 'Pause' : 'Play'}
      </button>
      <button type="button" aria-label="Last frame" @click=${() => animation.goToFrame(animation.frames.value[frameCount - 1]?.id)}>
        &gt;|
      </button>

      ${this.renderFrameDifferences()}

      ${this.compact
        ? nothing
        : html`
            <div
              style="width: 1px; height: 16px; background: var(--pf-color-border); margin: 0 4px;"
            ></div>

            <button
              type="button"
              @click=${this.addFrame}
              title=${guidedProject ? 'Guided projects keep one frame' : 'Add Duplicate Frame'}
              ?disabled=${guidedProject}
            >
              + Frame
            </button>
            <button
              type="button"
              @click=${this.deleteFrame}
              title=${guidedProject ? 'Guided projects keep one frame' : 'Delete Current Frame'}
              ?disabled=${guidedProject || frameCount <= 1}
            >
              - Frame
            </button>

            <span class="info-text">
              ${frameCount} Frames |
              <button
                type="button"
                class="unit-toggle"
                @click=${this.toggleUnit}
                aria-label="Toggle playback duration units"
                title="Click to toggle between duration and FPS"
              >
                ${
                  this.durationUnit === 'fps' ? `${effectiveFPS} FPS` : this.formatDuration(totalDuration)
                }
              </button>
            </span>
          `}
    `;
  }
}
