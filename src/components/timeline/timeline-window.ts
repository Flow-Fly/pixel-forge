import type { Frame, FrameTag } from '../../types/animation';

export const FRAME_WIDTH = 32;

export interface TimelineColumn {
  frame: Frame;
  index: number;
  position: number;
  collapsedTag?: FrameTag;
}

export interface TimelineWindow {
  columns: TimelineColumn[];
  start: number;
  end: number;
}

export function timelineColumns(frames: Frame[], tags: FrameTag[]): TimelineColumn[] {
  const collapsed = new Map(
    tags.filter((tag) => tag.collapsed).map((tag) => [tag.startFrameIndex, tag])
  );
  const columns: TimelineColumn[] = [];
  let hiddenThrough = -1;
  frames.forEach((frame, index) => {
    const collapsedTag = collapsed.get(index);
    if (index > hiddenThrough) {
      columns.push({ frame, index, position: columns.length, collapsedTag });
    }
    if (collapsedTag) hiddenThrough = Math.max(hiddenThrough, collapsedTag.endFrameIndex);
  });
  return columns;
}

export function visibleRange(scrollLeft: number, width: number) {
  // The grid can show seven more columns under the non-sticky 201px layer list.
  // Move in four-column steps, retaining the thumbnail buffer on either side.
  const block = FRAME_WIDTH * 4;
  return {
    start: Math.max(0, Math.floor(scrollLeft / block) * 4 - 8 - 4),
    end: Math.ceil((scrollLeft + width) / block) * 4 + 4,
  };
}

// A focused or dragged button must stay mounted, even across a long scroll jump.
// Gaps reserve the skipped columns without creating a DOM node for each one.
export function windowSlots(view: TimelineWindow, pins: number[]) {
  const { columns, start, end } = view;
  const first = Math.max(0, Math.min(start, columns.length - (end - start)));
  const positions = new Set<number>();
  for (let i = first; i < Math.min(end, columns.length); i++) positions.add(i);
  for (const pin of pins) {
    if (columns[pin]) positions.add(pin);
  }
  let previous = -1;
  return [...positions]
    .sort((a, b) => a - b)
    .map((position) => {
      const gap = (position - previous - 1) * FRAME_WIDTH;
      previous = position;
      return { ...columns[position], gap };
    });
}

export type TimelineSlot = TimelineColumn & { gap: number };
