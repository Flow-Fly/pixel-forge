import type { ProjectCompatibilityDiagnostics } from '../types/project';
import { ProjectAlreadyExistsError } from './persistence/project-repository';
import type { ImportWorkerReply } from './project-file-import-protocol';

export class ImportCommitUncertainError extends Error {
  constructor() {
    super('Import worker communication failed; the project may have been stored.');
    this.name = 'ImportCommitUncertainError';
  }
}

/** Null means construction failed before any request could mutate storage. */
export function importCompressedProject(
  file: File,
  projectId: string
): Promise<ProjectCompatibilityDiagnostics | null> {
  let worker: Worker;
  try {
    worker = new Worker(new URL('./project-file-import-worker.ts', import.meta.url), {
      type: 'module',
    });
  } catch {
    return Promise.resolve(null);
  }
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => fail(), 120_000);
    const stop = () => {
      clearTimeout(timeout);
      worker.terminate();
    };
    const fail = () => {
      stop();
      reject(new ImportCommitUncertainError());
    };
    worker.onerror = fail;
    worker.addEventListener('messageerror', fail);
    worker.onmessage = (event: MessageEvent<ImportWorkerReply>) => {
      const message = event.data;
      if (!message || message.projectId !== projectId) return fail();
      stop();
      if (message.status === 'committed' && validDiagnostics(message.compatibility)) {
        resolve(message.compatibility);
      } else if (message.status === 'failed' && validError(message.error)) {
        const error =
          message.error.name === 'ProjectAlreadyExistsError'
            ? new ProjectAlreadyExistsError(projectId)
            : Object.assign(new Error(message.error.message), { name: message.error.name });
        reject(error);
      } else {
        fail();
      }
    };
    try {
      worker.postMessage({ file, projectId });
    } catch {
      // A synchronous serialization failure cannot have delivered the request.
      stop();
      resolve(null);
    }
  });
}

function validDiagnostics(value: ProjectCompatibilityDiagnostics): boolean {
  if (!value) return false;
  return [value.repairedParentLayerIds, value.repairedCelIds, value.repairedPaletteEntryIds].every(
    (ids) => Array.isArray(ids) && ids.every((id) => typeof id === 'string')
  );
}

function validError(value: { name: string; message: string }): boolean {
  return !!value && typeof value.name === 'string' && typeof value.message === 'string';
}
