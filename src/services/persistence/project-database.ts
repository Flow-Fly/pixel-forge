import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { ProjectFile, ProjectFileInput } from '../../types/project';
import type { CreativeRunRecoveryRecord } from '../../editor/creative-run-recovery';
import { ProjectAlreadyExistsError, type SaveProjectOptions } from './project-repository';

interface StoredProject {
  id: string;
  project: ProjectFileInput;
  lastModified: number;
  thumbnail?: Uint8Array;
}

interface StoredSetting {
  key: string;
  value: unknown;
}

export interface PixelForgeDB extends DBSchema {
  sprites: {
    key: string;
    value: StoredProject;
  };
  settings: {
    key: string;
    value: StoredSetting;
  };
  creativeRunRecovery: {
    key: string;
    value: CreativeRunRecoveryRecord;
  };
}

let pixelForgeDbPromise: Promise<IDBPDatabase<PixelForgeDB>> | null = null;

export function openPixelForgeDb(): Promise<IDBPDatabase<PixelForgeDB>> {
  if (!pixelForgeDbPromise) {
    pixelForgeDbPromise = openDB<PixelForgeDB>('pixel-forge-db', 2, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('sprites')) {
          db.createObjectStore('sprites', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('settings')) {
          db.createObjectStore('settings', { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains('creativeRunRecovery')) {
          db.createObjectStore('creativeRunRecovery', { keyPath: 'runId' });
        }
      },
    });
  }
  return pixelForgeDbPromise;
}

export async function createProjectRecord(
  db: IDBPDatabase<PixelForgeDB>,
  id: string,
  project: ProjectFile,
  options: SaveProjectOptions = {}
): Promise<void> {
  try {
    await db.add('sprites', {
      id,
      project,
      lastModified: Date.now(),
      thumbnail: options.thumbnail,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'ConstraintError') {
      throw new ProjectAlreadyExistsError(id);
    }
    throw error;
  }
}
