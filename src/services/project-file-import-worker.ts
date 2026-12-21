import pako from 'pako';
import { decodeProjectFileWithDiagnostics, PROJECT_VERSION } from '../types/project';
import { openPixelForgeDb, createProjectRecord } from './persistence/project-database';
import type { ImportWorkerReply, ImportWorkerRequest } from './project-file-import-protocol';

self.onmessage = async (event: MessageEvent<ImportWorkerRequest>) => {
  const { file, projectId } = event.data;
  const reply = (message: ImportWorkerReply) => self.postMessage(message);
  try {
    const decoded = decodeProjectFileWithDiagnostics(
      JSON.parse(pako.inflate(new Uint8Array(await file.arrayBuffer()), { to: 'string' }))
    );
    const db = await openPixelForgeDb();
    await createProjectRecord(db, projectId, { ...decoded.project, version: PROJECT_VERSION });
    reply({ status: 'committed', projectId, compatibility: decoded.compatibility });
  } catch (error) {
    reply({
      status: 'failed',
      projectId,
      error: {
        name: error instanceof Error ? error.name : 'Error',
        message: error instanceof Error ? error.message : String(error),
      },
    });
  }
};
