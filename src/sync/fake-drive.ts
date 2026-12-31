/*
 * A small stand-in for Google Drive, for tests and for trying sync without a Google account. It
 * answers the requests that google-drive.ts makes in the way the real one does, and can be told to
 * go wrong. `npm run fake-drive` serves it on this computer.
 */

interface Stored {
  id: string;
  name: string;
  mimeType: string;
  parents: string[];
  appProperties: Record<string, string>;
  bytes: Uint8Array<ArrayBuffer>;
  /** When it shows up in lists, and when it stops. */
  from: number;
  until: number;
  deleted: boolean;
}

export type Fault = 'before' | 'after' | 'busy' | null;

export class FakeDrive {
  /** The files of each account. */
  readonly files = new Map<string, Stored[]>();
  /** Decide whether a request goes wrong: lost on the way there, on the way back, or refused. */
  fault: (method: string, path: string) => Fault = () => null;
  /** How long a new or deleted file is wrong in lists. */
  lag: () => number = () => 0;
  now = () => Date.now();
  /** Bytes each account may keep. */
  room = Infinity;
  /** Tokens that no longer work. */
  readonly expired = new Set<string>();
  requests: string[] = [];
  private changes = 1;
  private made = 0;
  private readonly uploads = new Map<string, { owner: string; about: Partial<Stored>; size: number; bytes: Uint8Array<ArrayBuffer>; got: number; done?: Stored }>();
  private readonly origin: string;

  constructor(origin = 'http://drive.test') {
    this.origin = origin;
  }

  /** Works like fetch(). A token is "test-" and the account's name. */
  readonly fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const request = new Request(input as string, init);
    const { pathname, search } = new URL(request.url);
    const path = pathname + search;
    this.requests.push(`${request.method} ${path}`);
    const fault = this.fault(request.method, path);
    if (fault === 'before') throw new TypeError('Failed to fetch');
    if (fault === 'busy') return problem(503, 'backendError');
    const answer = await this.answer(request, pathname, new URL(request.url).searchParams);
    if (fault === 'after') throw new TypeError('Failed to fetch');
    return answer;
  };

  of(owner: string): Stored[] {
    if (!this.files.has(owner)) this.files.set(owner, []);
    return this.files.get(owner)!;
  }

  listed(owner: string): Stored[] {
    const now = this.now();
    return this.of(owner).filter((f) => f.from <= now && now < f.until);
  }

  delete(owner: string, id: string): void {
    for (const f of this.of(owner)) {
      if (f.deleted || (f.id !== id && !f.parents.includes(id))) continue;
      f.deleted = true;
      f.until = this.now() + this.lag();
      this.changes++;
    }
  }

  private add(owner: string, about: Partial<Stored>, bytes: Uint8Array<ArrayBuffer>): Stored {
    const file: Stored = {
      name: '', mimeType: 'application/octet-stream', parents: [], appProperties: {}, ...about,
      id: `id${String(++this.made).padStart(6, '0')}`, bytes, from: this.now() + this.lag(), until: Infinity, deleted: false,
    };
    this.of(owner).push(file);
    this.changes++;
    return file;
  }

  private async answer(request: Request, path: string, query: URLSearchParams): Promise<Response> {
    const token = request.headers.get('Authorization')?.replace('Bearer ', '') ?? '';
    const session = query.get('upload_id');
    if (session) return this.piece(session, request);
    if (!token.startsWith('test-') || this.expired.has(token)) return problem(401, 'authError');
    const owner = token.slice(5).split('.')[0]!;
    const find = (id: string) => this.of(owner).find((f) => f.id === id && !f.deleted);

    if (path === '/drive/v3/about') return Response.json({ user: { permissionId: owner, emailAddress: `${owner}@example.com` } });
    if (path === '/drive/v3/changes/startPageToken') return Response.json({ startPageToken: String(this.changes) });
    if (path === '/drive/v3/files' && request.method === 'GET') {
      const folders = query.get('q')!.includes('mimeType');
      const all = this.listed(owner).filter((f) => f.appProperties.notesparrow === '1' && (!folders || f.mimeType.endsWith('.folder')));
      // Small pages, so that reading several of them is tested too.
      const at = Number(query.get('pageToken') ?? 0);
      const next = at + 5 < all.length ? { nextPageToken: String(at + 5) } : {};
      return Response.json({ ...next, files: all.slice(at, at + 5).map((f) => ({ id: f.id, name: f.name, size: String(f.bytes.length), mimeType: f.mimeType })) });
    }
    if (path === '/drive/v3/files') return Response.json({ id: this.add(owner, await request.json(), new Uint8Array()).id });

    if (path === '/upload/drive/v3/files') {
      if (query.get('uploadType') === 'multipart') {
        const all = new Uint8Array(await request.arrayBuffer());
        const line = /boundary=(.+)$/.exec(request.headers.get('Content-Type')!)![1]!;
        const text = new TextDecoder('latin1').decode(all);
        const about = JSON.parse(new TextDecoder().decode(all.subarray(text.indexOf('\r\n\r\n') + 4, text.indexOf(`\r\n--${line}`))));
        const start = text.indexOf('\r\n\r\n', text.indexOf(`\r\n--${line}`)) + 4;
        const bytes = all.slice(start, all.length - line.length - 6);
        return this.keep(owner, about, bytes);
      }
      const id = `up${++this.made}`;
      const size = Number(request.headers.get('X-Upload-Content-Length'));
      this.uploads.set(id, { owner, about: await request.json(), size, bytes: new Uint8Array(size), got: 0 });
      return new Response(null, { headers: { Location: `${this.origin}/upload/drive/v3/files?uploadType=resumable&upload_id=${id}` } });
    }

    const file = find(path.split('/').pop()!);
    if (!file) return problem(404, 'notFound');
    if (request.method === 'DELETE') {
      this.delete(owner, file.id);
      return new Response(null, { status: 204 });
    }
    if (query.get('alt') !== 'media') return Response.json({ trashed: false });
    const range = /bytes=(\d+)-(\d+)/.exec(request.headers.get('Range') ?? '');
    return range ? new Response(file.bytes.slice(Number(range[1]), Number(range[2]) + 1), { status: 206 }) : new Response(file.bytes);
  }

  private keep(owner: string, about: Partial<Stored>, bytes: Uint8Array<ArrayBuffer>): Response {
    const used = this.of(owner).reduce((sum, f) => sum + (f.deleted ? 0 : f.bytes.length), 0);
    if (used + bytes.length > this.room) return problem(403, 'storageQuotaExceeded');
    const parent = about.parents?.[0];
    if (parent && !this.of(owner).some((f) => f.id === parent && !f.deleted)) return problem(404, 'notFound');
    return Response.json({ id: this.add(owner, about, bytes).id });
  }

  private async piece(id: string, request: Request): Promise<Response> {
    const up = this.uploads.get(id);
    if (!up) return problem(404, 'notFound');
    const [, from] = /bytes (\d+|\*)/.exec(request.headers.get('Content-Range')!)!;
    if (from !== '*' && !up.done) {
      const bytes = new Uint8Array(await request.arrayBuffer());
      if (Number(from) !== up.got) return problem(400, 'badRequest');
      up.bytes.set(bytes, up.got);
      up.got += bytes.length;
    }
    if (up.got < up.size) {
      return new Response(null, { status: 308, headers: up.got ? { Range: `bytes=0-${up.got - 1}` } : {} });
    }
    up.done ??= this.add(up.owner, up.about, up.bytes);
    return Response.json({ id: up.done.id });
  }
}

const problem = (status: number, reason: string) => Response.json({ error: { message: reason, errors: [{ reason }] } }, { status });
