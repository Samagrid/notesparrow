/* Serves the stand-in for Google Drive on this computer. It forgets everything when it stops. */
import { createServer } from 'node:http';
import { FakeDrive } from './fake-drive.ts';

const PORT = Number(process.env.PORT ?? 8787);
const origin = `http://127.0.0.1:${PORT}`;
const drive = new FakeDrive(origin);

createServer(async (request, response) => {
  const allow = {
    'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': '*',
    'Access-Control-Allow-Headers': request.headers['access-control-request-headers'] ?? '*',
    'Access-Control-Expose-Headers': 'Location, Range', 'Access-Control-Allow-Private-Network': 'true',
  };
  if (request.method === 'OPTIONS') return response.writeHead(204, allow).end();
  // For tests: what is in the drive, and ways to make it fail.
  if (request.url === '/state') {
    const files = [...drive.files].flatMap(([owner]) => drive.listed(owner).map((f) => ({ owner, name: f.name, size: f.bytes.length })));
    return response.writeHead(200, allow).end(JSON.stringify({ files, requests: drive.requests.length }));
  }
  if (request.url?.startsWith('/set?')) {
    const set = new URL(request.url, origin).searchParams;
    if (set.has('expired')) set.get('expired') ? drive.expired.add(set.get('expired')!) : drive.expired.clear();
    if (set.has('room')) drive.room = Number(set.get('room'));
    if (set.has('fault')) drive.fault = () => (set.get('fault') || null) as never;
    if (set.has('slow')) slow = Number(set.get('slow'));
    return response.writeHead(204, allow).end();
  }
  const parts: Buffer[] = [];
  for await (const part of request) parts.push(part as Buffer);
  await new Promise((done) => setTimeout(done, slow));
  try {
    const answer = await drive.fetch(origin + request.url, {
      method: request.method, headers: request.headers as Record<string, string>, body: parts.length ? Buffer.concat(parts) : undefined,
    });
    response.writeHead(answer.status, { ...Object.fromEntries(answer.headers), ...allow });
    response.end(Buffer.from(await answer.arrayBuffer()));
  } catch {
    response.destroy(); // a request that gets lost
  }
}).listen(PORT, '127.0.0.1', () => console.log(`Fake Google Drive at ${origin}`));

let slow = 0;
