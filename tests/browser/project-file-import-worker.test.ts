import { describe, expect, it } from 'vitest';
import pako from 'pako';
import { importCompressedProject } from '../../src/services/project-file-import-client';
import { projectRepository } from '../../src/services/persistence/indexed-db';
import { decodeProjectFileWithDiagnostics, PROJECT_VERSION } from '../../src/types/project';

describe('compressed import module worker', () => {
  it('creates a complete canonical record off-thread, preserves collisions, and rejects invalid input', async () => {
    const id = crypto.randomUUID();
    const input = {
      version: PROJECT_VERSION,
      name: 'Generated worker fixture',
      width: 2,
      height: 2,
      palette: ['#000000'],
      paletteEntries: [{ id: 'black', color: '#000000' }],
      layers: [
        {
          id: 'paint',
          name: 'Paint',
          type: 'image',
          visible: true,
          locked: false,
          opacity: 255,
          blendMode: 'normal',
          continuous: false,
          parentId: 'missing',
          data: {},
        },
      ],
      frames: [
        {
          id: 'frame',
          duration: 100,
          cels: [{ id: 'cel', layerId: 'paint', data: {}, opacity: 100 }],
        },
      ],
      animation: { fps: 12, currentFrameIndex: 0 },
      tags: [],
    };
    const canonical = decodeProjectFileWithDiagnostics(input);
    const file = new File([pako.deflate(JSON.stringify(input))], 'generated.pf');
    let heartbeat = false;
    const pending = importCompressedProject(file, id);
    await new Promise<void>((resolve) =>
      setTimeout(() => {
        heartbeat = true;
        resolve();
      }, 0)
    );
    try {
      expect(await pending).toEqual(canonical.compatibility);
      expect(heartbeat).toBe(true);
      expect(await projectRepository.load(id)).toEqual(canonical.project);
      await expect(importCompressedProject(file, id)).rejects.toMatchObject({
        name: 'ProjectAlreadyExistsError',
      });
      expect(await projectRepository.load(id)).toEqual(canonical.project);
      const invalidId = crypto.randomUUID();
      await expect(
        importCompressedProject(new File(['broken'], 'broken.pf'), invalidId)
      ).rejects.toBeInstanceOf(Error);
      expect(await projectRepository.load(invalidId)).toBeNull();
    } finally {
      await projectRepository.delete(id);
    }
  });
});
