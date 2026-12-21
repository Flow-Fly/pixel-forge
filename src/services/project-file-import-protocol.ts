import type { ProjectCompatibilityDiagnostics } from '../types/project';

export interface ImportWorkerRequest {
  file: File;
  projectId: string;
}

export type ImportWorkerReply =
  | { status: 'uncertain'; projectId: string }
  | { status: 'committed'; projectId: string; compatibility: ProjectCompatibilityDiagnostics }
  | { status: 'failed'; projectId: string; error: { name: string; message: string } };
