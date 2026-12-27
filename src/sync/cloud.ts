/** What syncing needs of a cloud drive. Google Drive is the first one; see google-drive.ts. */
export interface Cloud {
  account(): Promise<Account>;
  /** Differs from the last time when anything may have changed. Far cheaper than list(). */
  mark(): Promise<string>;
  /** Every file of the app's. A file that was just added or removed may not show yet. */
  list(): Promise<CloudFile[]>;
  read(id: string, start?: number, end?: number): Promise<Uint8Array<ArrayBuffer>>;
  /** Add a file. Files are never changed afterwards. */
  write(name: string, size: number, read: Read, onProgress?: (done: number) => void): Promise<CloudFile>;
  exists(id: string): Promise<boolean>;
  /** Delete a file for good. It is fine if it is gone already. */
  remove(id: string): Promise<void>;
}

export interface Account { id: string; name: string }
export interface CloudFile { id: string; name: string; size: number }
export type Read = (start: number, end: number) => Promise<Uint8Array>;

/**
 * Why the cloud could not be used: no connection, not signed in, no room left, too many requests
 * or a fault on its side, a file that is gone, or anything else.
 */
export type Trouble = 'offline' | 'sign-in' | 'full' | 'busy' | 'gone' | 'other';

export class CloudError extends Error {
  readonly trouble: Trouble;
  constructor(trouble: Trouble, message: string) {
    super(message);
    this.trouble = trouble;
  }
}

export const troubleOf = (error: unknown): Trouble => (error instanceof CloudError ? error.trouble : 'other');
