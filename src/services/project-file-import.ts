import { v4 as uuidv4 } from 'uuid';
import { importCompressedProject, ImportCommitUncertainError } from './project-file-import-client';
import {
  decodeProjectFileWithDiagnostics,
  type ProjectFileDecodeResult,
  type ProjectFileInput,
} from '../types/project';
import { dispatchProjectCompatibilityWarning } from '../serialization/project-load';
import { projectLibrary, type ProjectLibraryService } from './project-library';
import { workspaceStore, type WorkspaceStore } from '../stores/workspace';
import { createProjectContext } from '../stores/project-context';
import { productTelemetry, type TelemetryClient } from './telemetry';

type ImportProjectLibrary = Pick<ProjectLibraryService, 'deleteProject' | 'importProjectFile'> &
  Partial<Pick<ProjectLibraryService, 'inspectImportedProject'>>;
type ImportWorkspace = Pick<WorkspaceStore, 'openProject'>;

export interface ProjectFileImportResult {
  projectId: string;
  opened: boolean;
}

export type ProjectFileImportOutcome =
  | {
      file: File;
      ok: true;
      result: ProjectFileImportResult;
    }
  | {
      file: File;
      ok: false;
      error: unknown;
    };

export interface ProjectFileImportDependencies {
  projectLibrary: ImportProjectLibrary;
  workspace: ImportWorkspace;
  telemetry?: TelemetryClient;
  importCompressedProject?: typeof importCompressedProject;
}

export class ProjectFileImportService {
  private readonly projectLibrary: ImportProjectLibrary;
  private readonly workspace: ImportWorkspace;
  private readonly telemetry: TelemetryClient;
  private readonly importCompressedProject?: typeof importCompressedProject;
  private importQueue: Promise<void> = Promise.resolve();

  constructor(dependencies: ProjectFileImportDependencies) {
    this.importCompressedProject = dependencies.importCompressedProject;
    this.projectLibrary = dependencies.projectLibrary;
    this.workspace = dependencies.workspace;
    this.telemetry = dependencies.telemetry ?? productTelemetry;
  }

  async importFile(file: File): Promise<ProjectFileImportResult> {
    const { projectId, compatibility } = await this.persistFile(file);
    let openResult: Awaited<ReturnType<ImportWorkspace['openProject']>>;

    try {
      openResult = await this.workspace.openProject(projectId, {
        activate: true,
        saveActiveContext: true,
      });
    } catch (error) {
      try {
        await this.projectLibrary.deleteProject(projectId);
      } catch {
        // Keep the original open failure; the complete record remains recoverable.
      }
      throw error;
    }

    this.telemetry.record({
      name: 'project_created',
      dimensions: { source: 'import' },
    });
    dispatchProjectCompatibilityWarning(compatibility);
    return { projectId, opened: openResult.ok };
  }

  private async persistFile(file: File) {
    const targetId = getFileExtension(file.name) === 'pf' ? uuidv4() : '';
    let compatibility: ProjectFileDecodeResult['compatibility'] | null = null;
    if (getFileExtension(file.name) === 'pf' && this.importCompressedProject) {
      compatibility = await this.persistCompressedFile(file, targetId);
    }
    let projectId = targetId;
    if (!compatibility) {
      const decoded = await this.decodeProjectFile(file);
      compatibility = decoded.compatibility;
      projectId =
        getFileExtension(file.name) === 'pf'
          ? await this.projectLibrary.importProjectFile(decoded.project, targetId)
          : await this.projectLibrary.importProjectFile(decoded.project);
    }
    return { projectId, compatibility };
  }

  private async persistCompressedFile(file: File, targetId: string) {
    try {
      return await this.importCompressedProject!(file, targetId);
    } catch (error) {
      if (error instanceof ImportCommitUncertainError) {
        try {
          await this.projectLibrary.inspectImportedProject?.(targetId);
        } catch {
          // Preserve the original communication failure.
        }
      }
      throw error;
    }
  }

  importFiles(files: Iterable<File>): Promise<ProjectFileImportOutcome[]> {
    const batch = Array.from(files);
    const importBatch = this.importQueue.then(() => this.importBatch(batch));
    this.importQueue = importBatch.then(
      () => undefined,
      () => undefined
    );
    return importBatch;
  }

  private async decodeProjectFile(file: File): Promise<ProjectFileDecodeResult> {
    const extension = getFileExtension(file.name);

    if (extension === 'ase' || extension === 'aseprite') {
      return await decodeAsepriteProjectFile(file);
    }

    return await decodePixelForgeProjectFile(file, extension);
  }

  private async importBatch(files: File[]): Promise<ProjectFileImportOutcome[]> {
    const outcomes: ProjectFileImportOutcome[] = [];

    for (const file of files) {
      try {
        outcomes.push({ file, ok: true, result: await this.importFile(file) });
      } catch (error) {
        outcomes.push({ file, ok: false, error });
      }
    }

    return outcomes;
  }
}

export const projectFileImportService = new ProjectFileImportService({
  projectLibrary,
  workspace: workspaceStore,
  importCompressedProject,
});

async function decodePixelForgeProjectFile(
  file: File,
  extension: string
): Promise<ProjectFileDecodeResult> {
  if (extension === 'pf') {
    const { default: pako } = await import('pako');
    const compressed = new Uint8Array(await file.arrayBuffer());
    return decodeProjectFileWithDiagnostics(
      JSON.parse(pako.inflate(compressed, { to: 'string' })) as ProjectFileInput
    );
  }

  if (extension === 'json') {
    return decodeProjectFileWithDiagnostics(JSON.parse(await file.text()) as ProjectFileInput);
  }

  throw new Error(`Unsupported project file: ${file.name}`);
}

async function decodeAsepriteProjectFile(file: File): Promise<ProjectFileDecodeResult> {
  const context = createProjectContext();

  try {
    const { importAseFile } = await import('./aseprite-service');
    await importAseFile(await file.arrayBuffer(), context);
    context.project.name.value = getFileStem(file.name);
    return {
      project: await context.project.saveProject(),
      compatibility: {
        repairedParentLayerIds: [],
        repairedCelIds: [],
        repairedPaletteEntryIds: [],
      },
    };
  } finally {
    context.dispose();
  }
}

function getFileExtension(filename: string): string {
  return filename.split('.').pop()?.toLowerCase() ?? '';
}

function getFileStem(filename: string): string {
  const extensionStart = filename.lastIndexOf('.');
  return extensionStart > 0 ? filename.slice(0, extensionStart) : filename;
}
