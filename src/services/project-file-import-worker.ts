import pako from 'pako';
import { decodeProjectFileWithDiagnostics, PROJECT_VERSION } from '../types/project';
import { openPixelForgeDb, createProjectRecord } from './persistence/project-database';
import type { ImportWorkerReply, ImportWorkerRequest } from './project-file-import-protocol';

self.onmessage = async (event: MessageEvent<ImportWorkerRequest>) => {
  const { file, projectId } = event.data;
  let result: ImportWorkerReply;
  try {
    const decoded = decodeProjectFileWithDiagnostics(
      JSON.parse(pako.inflate(new Uint8Array(await file.arrayBuffer()), { to: 'string' }))
    );
    const db = await openPixelForgeDb();
    await createProjectRecord(db, projectId, { ...decoded.project, version: PROJECT_VERSION });
    result = { status: 'committed', projectId, compatibility: decoded.compatibility };
  } catch (error) {
    result = {
      status: 'failed',
      projectId,
      error: {
        name: error instanceof Error ? error.name : 'Error',
        message: error instanceof Error ? error.message : String(error),
      },
    };
  }
  try {
    self.postMessage(result);
  } catch {
    // A reply failure cannot undo the durable create or prove it did not happen.
    self.postMessage({ status: 'uncertain', projectId } satisfies ImportWorkerReply);
  }
};
