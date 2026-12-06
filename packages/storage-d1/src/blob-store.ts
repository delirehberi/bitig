export interface AttachmentBlobObject {
  arrayBuffer(): Promise<ArrayBuffer>;
}

export interface AttachmentBlobStore {
  put(
    key: string,
    value: Uint8Array | ArrayBuffer,
    options?: { httpMetadata?: { contentType?: string } },
  ): Promise<unknown>;
  get(key: string): Promise<AttachmentBlobObject | null>;
  delete(keys: string | string[]): Promise<unknown>;
}

export class InMemoryAttachmentBlobStore implements AttachmentBlobStore {
  readonly #blobs = new Map<string, Uint8Array>();

  put(key: string, value: Uint8Array | ArrayBuffer): Promise<unknown> {
    const bytes = value instanceof Uint8Array ? new Uint8Array(value) : new Uint8Array(value);
    this.#blobs.set(key, bytes);
    return Promise.resolve();
  }

  get(key: string): Promise<AttachmentBlobObject | null> {
    const bytes = this.#blobs.get(key);
    if (!bytes) return Promise.resolve(null);
    return Promise.resolve({
      arrayBuffer: () => {
        const copy = new Uint8Array(bytes.byteLength);
        copy.set(bytes);
        return Promise.resolve(copy.buffer);
      },
    });
  }

  delete(keys: string | string[]): Promise<unknown> {
    const list = Array.isArray(keys) ? keys : [keys];
    for (const key of list) {
      this.#blobs.delete(key);
    }
    return Promise.resolve();
  }
}

export function attachmentBlobKey(taskId: string, attachmentId: string): string {
  return `tasks/${taskId}/attachments/${attachmentId}`;
}
