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
    worker.onmessageerror = fail;
    worker.onmessage = (event: MessageEvent<ImportWorkerReply>) => {
      const message = event.data;
      if (!message || message.projectId !== projectId) return fail();
      stop();
      if (
        message.status === 'committed' &&
        message.compatibility &&
        Array.isArray(message.compatibility.repairedParentLayerIds) &&
        Array.isArray(message.compatibility.repairedCelIds) &&
        Array.isArray(message.compatibility.repairedPaletteEntryIds)
      ) {
        resolve(message.compatibility);
      } else if (
        message.status === 'failed' &&
        message.error &&
        typeof message.error.name === 'string' &&
        typeof message.error.message === 'string'
      ) {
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
