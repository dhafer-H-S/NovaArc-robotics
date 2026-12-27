import { getEncoding } from 'istextorbinary';
import { map, type MapStore } from 'nanostores';
import { Buffer } from 'node:buffer';
import { computeFileModifications } from '~/utils/diff';
import { createScopedLogger } from '~/utils/logger';
import { unreachable } from '~/utils/unreachable';

const logger = createScopedLogger('FilesStore');

const utf8TextDecoder = new TextDecoder('utf8', { fatal: true });

export interface File {
  type: 'file';
  content: string;
  isBinary: boolean;
}

export interface Folder {
  type: 'folder';
}

type Dirent = File | Folder;

export type FileMap = Record<string, Dirent | undefined>;

export class FilesStore {
  #projectId: string | null = null;

  /**
   * Tracks the number of files without folders.
   */
  #size = 0;

  /**
   * @note Keeps track of all modified files with their original content since the last user message.
   * Needs to be reset when the user sends another message and all changes have to be submitted
   * for the model to be aware of the changes.
   */
  #modifiedFiles: Map<string, string> = import.meta.hot?.data.modifiedFiles ?? new Map();

  /**
   * Map of files that mirrors what's been written to the container.
   */
  files: MapStore<FileMap> = import.meta.hot?.data.files ?? map({});

  constructor() {
    if (import.meta.hot) {
      import.meta.hot.data.files = this.files;
      import.meta.hot.data.modifiedFiles = this.#modifiedFiles;
    }
  }

  get filesCount() {
    return this.#size;
  }

  setProjectId(projectId: string) {
    this.#projectId = projectId;
  }

  getFile(filePath: string) {
    const dirent = this.files.get()[filePath];

    if (dirent?.type !== 'file') {
      return undefined;
    }

    return dirent;
  }

  getFileModifications() {
    return computeFileModifications(this.files.get(), this.#modifiedFiles);
  }

  resetFileModifications() {
    this.#modifiedFiles.clear();
  }

  /**
   * Synchronously reflect a file write into the in-memory store.
   * Called by WorkbenchStore when an action-runner file action completes so the
   * file tree updates immediately.
   */
  notifyFileWritten(absolutePath: string, content: string) {
    // Ensure all ancestor folder entries exist.
    const segments = absolutePath.split('/').filter(Boolean);

    for (let i = 1; i < segments.length - 1; i++) {
      const folderPath = '/' + segments.slice(0, i + 1).join('/');

      if (!this.files.get()[folderPath]) {
        this.files.setKey(folderPath, { type: 'folder' });
      }
    }

    const existing = this.files.get()[absolutePath];

    if (!existing) {
      this.#size++;
    }

    this.files.setKey(absolutePath, { type: 'file', content, isBinary: false });
  }

  async saveFile(filePath: string, content: string) {
    if (!this.#projectId) {
      logger.error('saveFile called before projectId was set');
      return;
    }

    try {
      const oldContent = this.getFile(filePath)?.content;

      if (oldContent === undefined) {
        unreachable('Expected content to be defined');
      }

      const res = await fetch(
        `/api/container/${this.#projectId}/file?path=${encodeURIComponent(filePath)}`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
          body: content,
        },
      );

      if (!res.ok) {
        throw new Error(`Failed to write file ${filePath}: ${res.status} ${await res.text()}`);
      }

      if (!this.#modifiedFiles.has(filePath)) {
        this.#modifiedFiles.set(filePath, oldContent);
      }

      // Update in-memory store immediately
      this.files.setKey(filePath, { type: 'file', content, isBinary: false });

      logger.info('File updated');
    } catch (error) {
      logger.error('Failed to update file content\n\n', error);
      throw error;
    }
  }
}

function isBinaryFile(buffer: Uint8Array | undefined) {
  if (buffer === undefined) {
    return false;
  }

  return getEncoding(convertToBuffer(buffer), { chunkLength: 100 }) === 'binary';
}

/**
 * Converts a `Uint8Array` into a Node.js `Buffer` by copying the prototype.
 */
function convertToBuffer(view: Uint8Array): Buffer {
  const buffer = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);

  Object.setPrototypeOf(buffer, Buffer.prototype);

  return buffer as Buffer;
}
