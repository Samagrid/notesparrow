import { CloudError, type Account, type Cloud, type CloudFile, type Read } from './cloud.ts';

/** Gives a token for Google Drive. `spoilt` is one that was just refused. */
export type GetToken = (spoilt?: string) => Promise<string>;

const FOLDER = 'application/vnd.google-apps.folder';
const OURS = `appProperties has { key='notesparrow' and value='1' } and trashed = false`;
const properties = { appProperties: { notesparrow: '1' } };
/** Google wants the pieces of a big upload in multiples of 256 KB. */
const PIECE = 4 * 1024 * 1024;
/** On a fast connection the pieces grow to this, so that less time goes on waiting between them. */
const BIG_PIECE = 16 * 1024 * 1024;
const FAST_MS = 5000;
const TRIES = 4;

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

/**
 * The app's own files in the user's Google Drive, in a folder called NoteSparrow. With the
 * `drive.file` permission the app cannot see any other file. The files carry a mark of their own,
 * so it does not matter if the user moves or renames the folder.
 */
export class GoogleDrive implements Cloud {
  private readonly token: GetToken;
  private readonly fetch: typeof fetch;
  private readonly base: string;
  private readonly pause: number;
  private folder: Promise<string> | null = null;

  constructor(token: GetToken, { fetch: get = fetch.bind(globalThis), base = 'https://www.googleapis.com', pause = 1000 } = {}) {
    this.token = token;
    this.fetch = get;
    this.base = base;
    this.pause = pause;
  }

  async account(): Promise<Account> {
    const { user } = await this.json('/drive/v3/about?fields=user(permissionId,emailAddress)');
    return { id: user.permissionId, name: user.emailAddress };
  }

  async mark(): Promise<string> {
    return (await this.json('/drive/v3/changes/startPageToken')).startPageToken;
  }

  async list(): Promise<CloudFile[]> {
    const files = (await this.all(OURS)).filter((f) => f.mimeType !== FOLDER);
    return files.map(({ id, name, size }) => ({ id, name, size: Number(size ?? 0) }));
  }

  private async all(q: string): Promise<{ id: string; name: string; size?: string; mimeType: string }[]> {
    const files = [];
    for (let page = ''; ;) {
      const query = new URLSearchParams({
        q, pageSize: '1000', orderBy: 'createdTime', fields: 'nextPageToken,files(id,name,size,mimeType)', ...(page && { pageToken: page }),
      });
      const got = await this.json(`/drive/v3/files?${query}`);
      files.push(...got.files);
      if (!(page = got.nextPageToken)) return files;
    }
  }

  async read(id: string, start?: number, end?: number): Promise<Uint8Array<ArrayBuffer>> {
    const headers = start === undefined ? undefined : { Range: `bytes=${start}-${end! - 1}` };
    return this.ask(`/drive/v3/files/${id}?alt=media`, { headers }, async (answer) => new Uint8Array(await answer.arrayBuffer()));
  }

  async exists(id: string): Promise<boolean> {
    try {
      return !(await this.json(`/drive/v3/files/${id}?fields=trashed`)).trashed;
    } catch (error) {
      if (error instanceof CloudError && error.trouble === 'gone') return false;
      throw error;
    }
  }

  async remove(id: string): Promise<void> {
    await this.ask(`/drive/v3/files/${id}`, { method: 'DELETE' }).catch((error) => {
      if (!(error instanceof CloudError && error.trouble === 'gone')) throw error;
    });
  }

  async write(name: string, size: number, read: Read, onProgress?: (done: number) => void): Promise<CloudFile> {
    try {
      return await this.writeIn(await this.home(), name, size, read, onProgress);
    } catch (error) {
      if (!(error instanceof CloudError && error.trouble === 'gone')) throw error;
      // The folder has been deleted since it was looked up.
      this.folder = null;
      return this.writeIn(await this.home(), name, size, read, onProgress);
    }
  }

  private async writeIn(folder: string, name: string, size: number, read: Read, onProgress?: (done: number) => void): Promise<CloudFile> {
    const about = JSON.stringify({ name, parents: [folder], ...properties });
    const type = name.endsWith('.pdf') ? 'application/pdf' : 'application/octet-stream';
    if (size <= PIECE) {
      const line = `notesparrow-${crypto.randomUUID()}`;
      const body = new Blob([
        `--${line}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${about}\r\n--${line}\r\nContent-Type: ${type}\r\n\r\n`,
        await read(0, size) as Uint8Array<ArrayBuffer>, `\r\n--${line}--`,
      ]);
      const { id } = await this.json('/upload/drive/v3/files?uploadType=multipart&fields=id', {
        method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${line}` }, body,
      });
      return { id, name, size };
    }
    const to = await this.ask('/upload/drive/v3/files?uploadType=resumable&fields=id', {
      method: 'POST', body: about,
      headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': type, 'X-Upload-Content-Length': String(size) },
    }, async (answer) => answer.headers.get('Location'));
    if (!to) throw new CloudError('other', 'Google Drive did not say where to send the file.');
    for (let at = 0, length = PIECE; ;) {
      const piece = await read(at, Math.min(size, at + length));
      const began = Date.now();
      const end = at + piece.length;
      const send = { method: 'PUT', headers: { 'Content-Range': `bytes ${at}-${end - 1}/${size}` }, body: piece as Uint8Array<ArrayBuffer> };
      const next = await this.ask(to, send, async (answer) => (answer.status === 308 ? taken(answer) ?? end : JSON.parse(await answer.text()).id), async () => {
        // Something went wrong on the way, so ask how much has arrived.
        const answer = await this.fetch(to, { method: 'PUT', headers: { 'Content-Range': `bytes */${size}` } });
        if (answer.status === 308) return taken(answer) ?? 0;
        return answer.ok ? (JSON.parse(await answer.text()).id as string) : undefined;
      });
      if (typeof next === 'string') {
        onProgress?.(1);
        return { id: next, name, size };
      }
      length = Date.now() - began < FAST_MS ? Math.min(BIG_PIECE, length * 2) : PIECE;
      at = next;
      onProgress?.(at / size);
    }
  }

  /** The folder to put files in. If two devices have each made one, all of them use the older. */
  private home(): Promise<string> {
    this.folder ??= (async () => {
      const [first] = await this.all(`${OURS} and mimeType = '${FOLDER}'`);
      if (first) return first.id;
      const made = await this.json('/drive/v3/files?fields=id', {
        method: 'POST', headers: { 'Content-Type': 'application/json; charset=UTF-8' },
        body: JSON.stringify({
          name: 'NoteSparrow', mimeType: FOLDER, ...properties,
          description: 'NoteSparrow keeps your notes here, so that all your devices have them. Please leave the files as they are.',
        }),
      });
      return made.id as string;
    })();
    this.folder.catch(() => { this.folder = null; });
    return this.folder;
  }

  private json(path: string, init?: RequestInit): Promise<any> {
    return this.ask(path, init, (answer) => answer.json());
  }

  /** Ask Google, and try again if that can help. `resume` may find out that there is no need to. */
  private async ask<T = void>(
    path: string, init: RequestInit = {}, take: (answer: Response) => Promise<T> = async () => undefined as T,
    resume?: () => Promise<T | undefined>,
  ): Promise<T> {
    let token = await this.token();
    let fresh = false;
    for (let tries = 1; ; tries++) {
      let trouble: CloudError;
      try {
        const answer = await this.fetch(path.startsWith('http') ? path : this.base + path, {
          ...init, headers: { ...init.headers, Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(180_000),
        });
        if (answer.ok || answer.status === 308) return await take(answer);
        if (answer.status === 401 && !fresh) {
          fresh = true;
          token = await this.token(token);
          continue;
        }
        trouble = await whatIsWrong(answer);
      } catch (error) {
        if (error instanceof CloudError) throw error;
        trouble = new CloudError('offline', 'Google Drive could not be reached.');
      }
      if (tries >= TRIES || (trouble.trouble !== 'busy' && trouble.trouble !== 'offline')) throw trouble;
      await wait(this.pause * 2 ** (tries - 1) * (1 + Math.random() / 2));
      const done = await resume?.().catch(() => undefined);
      if (done !== undefined) return done;
    }
  }
}

/** How many bytes of an upload have arrived. */
function taken(answer: Response): number | undefined {
  const range = /-(\d+)$/.exec(answer.headers.get('Range') ?? '');
  return range ? Number(range[1]) + 1 : undefined;
}

async function whatIsWrong(answer: Response): Promise<CloudError> {
  const { status } = answer;
  const { error } = await answer.json().catch(() => ({})) as { error?: { message?: string; errors?: { reason?: string }[] } };
  const reason = error?.errors?.[0]?.reason ?? '';
  if (status === 401) return new CloudError('sign-in', 'Google asks you to sign in again.');
  if (status === 404 || status === 410) return new CloudError('gone', 'A file is no longer in Google Drive.');
  if (reason === 'storageQuotaExceeded') return new CloudError('full', 'Your Google Drive is full.');
  if (/insufficientPermissions|insufficientFilePermissions|appNotAuthorizedToFile/.test(reason)) {
    return new CloudError('sign-in', 'NoteSparrow does not have permission to use your Google Drive.');
  }
  if (status === 429 || status >= 500 || /rateLimit/i.test(reason)) return new CloudError('busy', 'Google Drive is busy.');
  return new CloudError('other', error?.message ?? `Google Drive answered with error ${status}.`);
}
