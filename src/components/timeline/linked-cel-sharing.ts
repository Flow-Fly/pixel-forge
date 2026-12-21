import type { ProjectContext } from '../../stores/project-context';
import type { Frame } from '../../types/animation';

export interface SharedCelPresentation {
  readonly affectedFrames: string;
  readonly frameNumbers: readonly number[];
  readonly members: readonly SharedCelMember[];
}

export interface SharedCelMember {
  readonly layerId: string;
  readonly layerName: string;
  readonly layerIndex: number;
  readonly frameId: string;
  readonly frameNumber: number;
}

export function getCelUnlinkUnavailableReason(context: ProjectContext): string | null {
  return context.guidedDrawing.active ? 'Unavailable during Guided Drawing.' : null;
}

export function getSharedCelPresentation(
  context: ProjectContext,
  layerId: string,
  frameId: string,
): SharedCelPresentation | null {
  const cel = context.animation.cels.value.get(context.animation.getCelKey(layerId, frameId));
  if (!cel?.linkedCelId || cel.linkType !== 'hard' || context.animation.isRuntimeEmptyCel(cel)) {
    return null;
  }

  const index = buildSharedCelPresentationIndex(context, cel.linkedCelId);
  return index.get(context.animation.getCelKey(layerId, frameId)) ?? null;
}

/** A snapshot owned by one render; no membership or labels survive into the next. */
export function buildSharedCelPresentationIndex(
  context: ProjectContext,
  linkedCelId?: string,
): ReadonlyMap<string, SharedCelPresentation> {
  const groups = collectSharedCelGroups(context, linkedCelId);
  const index = new Map<string, SharedCelPresentation>();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const presentation = createSharedCelPresentation(group);
    for (const member of group) index.set(member.key, presentation);
  }
  return index;
}

type KeyedSharedCelMember = SharedCelMember & { key: string };

function collectSharedCelGroups(context: ProjectContext, linkedCelId?: string) {
  const frames = context.animation.frames.value;
  const layers = context.layers.layers.value;
  const cels = context.animation.cels.value;
  const frameNumbers = new Map(frames.map((frame, index) => [frame.id, index + 1]));
  const layerIndexes = new Map(layers.map((layer, index) => [layer.id, index]));
  const groups = new Map<string, KeyedSharedCelMember[]>();
  for (const [key, cel] of cels) {
    if (!cel.linkedCelId || cel.linkType !== 'hard') continue;
    if (linkedCelId !== undefined && cel.linkedCelId !== linkedCelId) continue;
    const frameNumber = frameNumbers.get(cel.frameId);
    if (frameNumber === undefined) continue;
    const layerIndex = layerIndexes.get(cel.layerId) ?? layers.length;
    const member = {
      key,
      layerId: cel.layerId,
      layerName: layers[layerIndex]?.name ?? cel.layerId,
      layerIndex,
      frameId: cel.frameId,
      frameNumber,
    };
    const group = groups.get(cel.linkedCelId);
    if (group) group.push(member);
    else groups.set(cel.linkedCelId, [member]);
  }

  return groups;
}

function createSharedCelPresentation(group: KeyedSharedCelMember[]): SharedCelPresentation {
  group.sort((first, second) =>
    first.frameNumber - second.frameNumber ||
    first.layerIndex - second.layerIndex ||
    first.key.localeCompare(second.key),
  );
  const members = group.map(({ key: _key, ...member }) => member);
  const frameNumbers = members.map((member) => member.frameNumber);
  const usesMultipleLayers = members.some((member) => member.layerId !== members[0].layerId);
  const affectedFrames = usesMultipleLayers ? formatAffectedFrames(members) : frameNumbers.join(', ');
  return { frameNumbers, members, affectedFrames };
}

function formatAffectedFrames(members: readonly SharedCelMember[]): string {
  const frameLayerNames = new Map<string, number>();
  for (const member of members) {
    const key = `${member.frameNumber}:${member.layerName}`;
    frameLayerNames.set(key, (frameLayerNames.get(key) ?? 0) + 1);
  }

  return members
    .map((member) => {
      const key = `${member.frameNumber}:${member.layerName}`;
      const layerName = frameLayerNames.get(key) === 1
        ? member.layerName
        : `${member.layerName}, layer ${member.layerIndex + 1}`;
      return `${member.frameNumber} (${layerName})`;
    })
    .join(', ');
}

export function sharedCelAccessibleName(
  layerName: string,
  frameNumber: number,
  presentation: SharedCelPresentation,
): string {
  return `${layerName}, frame ${frameNumber}. Shared cel — affects frames ${presentation.affectedFrames}. Edits propagate to every affected frame.`;
}

export function sharedCelFrameIndex(
  frames: readonly Frame[],
  frameId: string,
): number {
  return frames.findIndex((frame) => frame.id === frameId);
}
