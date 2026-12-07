/* eslint-disable @typescript-eslint/no-explicit-any -- the proxy is plain JavaScript that ships in the image; its seams are loosely typed */
import { mkdtempSync, rmSync, writeFileSync, unlinkSync } from 'node:fs';
import { createServer as createHttpServer, request as httpRequest, type Server as HttpServer } from 'node:http';
import { connect, createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { podNetworkAllows, podNetworkHostProblem } from '@manythreads/shared';
// @ts-expect-error -- plain JavaScript file that ships in the image
import { createProxy, DENY_STATUS, hostAllowed, isNotPublic, parseAuthority, parseList, validEntry } from '../../../../deploy/images/agent-pod/egress-proxy.mjs';

// P47-10: the allow-list proxy a closed pod's web traffic goes through. A real proxy on a local port, real sockets, a name server and an "internet" that are test doubles: a listed host and its
// wildcard forms are let through, everything else is refused with a clear 403 line, a name that resolves to a private address is refused even when it is listed, the list is read again without a
// restart, and nothing of what travels (a header, a path, a query, a body, the bytes of a tunnel) is written to the log.

describe('the list and the rules', () => {
  it('reads one name per line, drops comments, blanks, repeats and anything that is not a valid name', () => {
    const text = '# the allowed sites\nPyPI.org\n\n*.Office.com  # all of it\nregistry.npmjs.org\npypi.org\nhttps://nope.example.com\n10.0.0.1\nlocalhost\n*.com\na.*.example.com\n';
    expect(parseList(text)).toEqual(['pypi.org', '*.office.com', 'registry.npmjs.org']);
    expect(parseList('')).toEqual([]);
  });

  it('an exact name matches itself only; a wildcard matches every name under it and not the bare name; an address never matches', () => {
    const list = ['pypi.org', '*.office.com'];
    expect(hostAllowed(list, 'pypi.org')).toBe(true);
    expect(hostAllowed(list, 'PyPI.org.')).toBe(true);
    expect(hostAllowed(list, 'files.pypi.org')).toBe(false);
    expect(hostAllowed(list, 'outlook.office.com')).toBe(true);
    expect(hostAllowed(list, 'a.b.office.com')).toBe(true);
    expect(hostAllowed(list, 'office.com')).toBe(false);
    expect(hostAllowed(list, 'evil-office.com')).toBe(false);
    expect(hostAllowed(list, 'office.com.evil.io')).toBe(false);
    expect(hostAllowed(['*.example.com', '10.0.0.1'], '10.0.0.1')).toBe(false);
    expect(hostAllowed(list, '')).toBe(false);
  });

  it('agrees with the site about every name (the same rule is written in the image and in the shared package)', () => {
    const list = ['pypi.org', '*.office.com', 'registry.npmjs.org', '*.githubusercontent.com'];
    for (const h of ['pypi.org', 'x.pypi.org', 'outlook.office.com', 'office.com', 'a.b.githubusercontent.com', 'githubusercontent.com', 'registry.npmjs.org', 'evil.org', 'localhost', '1.2.3.4']) { // secret-scan:ignore (fixture addresses)
      expect(hostAllowed(list, h), h).toBe(podNetworkAllows(list, h));
    }
    for (const e of ['pypi.org', '*.office.com', 'localhost', '*.com', 'a.*.b.com', 'UPPER.com', '10.0.0.1', 'a_b.com', 'xn--bcher-kva.example', '-a.example.com']) {
      expect(validEntry(e), e).toBe(podNetworkHostProblem(e) === null);
    }
  });

  it('never connects to a loopback, private, link-local, CGNAT, documentation, multicast or mapped address', () => {
    for (const a of ['127.0.0.1', '10.1.2.3', '172.16.0.9', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255', '::1', '::', 'fe80::1', 'fd00::5', '::ffff:10.0.0.1', '64:ff9b::a00:1', 'ff02::1', 'not an address']) { // secret-scan:ignore (fixture addresses)
      expect(isNotPublic(a), a).toBe(true);
    }
    for (const a of ['93.184.216.34', '8.8.8.8', '140.82.112.3', '2606:4700:4700::1111', '::ffff:93.184.216.34']) expect(isNotPublic(a), a).toBe(false); // secret-scan:ignore (fixture addresses)
  });

  it('reads host:port and [v6]:port, and nothing else', () => {
    expect(parseAuthority('Pypi.org:443')).toEqual({ host: 'pypi.org', port: 443 });
    expect(parseAuthority('[2001:db8::1]:443')).toEqual({ host: '2001:db8::1', port: 443 });
    for (const bad of ['pypi.org', 'pypi.org:0', 'pypi.org:70000', 'a b:443', 'http://pypi.org:443', '', ':443']) expect(parseAuthority(bad), bad).toBeNull();
  });
});

// ---- a running proxy -------------------------------------------------------------------------------------------------------------------------------------------------------------

let dir: string;
let file: string;
let upstream: Server; // the "internet" a tunnel reaches: it echoes
let web: HttpServer; // the "internet" a plain request reaches
let upstreamPort = 0;
let webPort = 0;
let seenByWeb: { url: string | undefined; headers: Record<string, unknown> }[];
let logs: string[];
let started: ReturnType<typeof createProxy>[] = [];
const sockets = new Set<Socket>();

const HOSTS: Record<string, string> = { 'pypi.org': '93.184.216.34', 'a.b.example.com': '93.184.216.35', 'internal.example.com': '10.43.0.7', 'meta.example.com': '169.254.169.254', 'local.example.com': '127.0.0.1', 'mapped.example.com': '::ffff:10.0.0.1' }; // secret-scan:ignore (fixture addresses)
const lookup = (host: string, _opts: unknown, cb: (err: Error | null, a?: { address: string; family: number }[]) => void): void => {
  const address = HOSTS[host];
  if (address === undefined) return cb(new Error('ENOTFOUND'));
  cb(null, [{ address, family: address.includes(':') ? 6 : 4 }]);
};

function proxy(list: string, over: Record<string, unknown> = {}, publicAll = true) {
  writeFileSync(file, list);
  const p = createProxy({
    allowFile: file,
    lookup,
    // the tunnel and the plain request go to the local "internet", whatever the resolved address and port were
    connectTo: () => connect({ host: '127.0.0.1', port: upstreamPort }),
    forwardTo: (o: any, cb: any) => httpRequest({ ...o, host: '127.0.0.1', port: webPort }, cb),
    ...(publicAll ? { isPublic: () => true } : {}),
    log: (line: string) => logs.push(line),
    reloadMs: 0,
    ...over,
  });
  started.push(p);
  return p;
}

const listen = (p: { server: Server }): Promise<number> => new Promise((done) => p.server.listen(0, '127.0.0.1', () => done((p.server.address() as AddressInfo).port)));

/** Send raw bytes to the proxy, collect everything it sends back until it closes (or `until` is seen). */
function talk(port: number, payload: string, opts: { until?: string; then?: string } = {}): Promise<string> {
  return new Promise((done) => {
    const s = connect({ host: '127.0.0.1', port }, () => s.write(payload));
    let got = '';
    let sent = false;
    s.on('data', (d) => {
      got += d.toString('latin1');
      if (opts.then !== undefined && !sent && got.includes('\r\n\r\n')) {
        sent = true;
        s.write(opts.then);
      }
      if (opts.until !== undefined && got.includes(opts.until)) s.destroy();
    });
    s.on('close', () => done(got));
    s.on('error', () => done(got));
    setTimeout(() => s.destroy(), 3000).unref();
  });
}
const connectLine = (hostport: string, extra = ''): string => `CONNECT ${hostport} HTTP/1.1\r\nHost: ${hostport}\r\n${extra}\r\n`;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'egress-'));
  file = join(dir, 'allow.txt');
  logs = [];
  seenByWeb = [];
  started = [];
  upstream = createServer((s) => {
    sockets.add(s);
    s.on('close', () => sockets.delete(s));
    s.on('error', () => undefined);
    s.on('data', (d) => s.write(`echo:${d.toString()}`));
  });
  await new Promise<void>((done) => upstream.listen(0, '127.0.0.1', () => done()));
  upstreamPort = (upstream.address() as AddressInfo).port;
  web = createHttpServer((req, res) => {
    seenByWeb.push({ url: req.url, headers: req.headers });
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end('hello from the internet');
  });
  await new Promise<void>((done) => web.listen(0, '127.0.0.1', () => done()));
  webPort = (web.address() as AddressInfo).port;
});
afterEach(async () => {
  for (const p of started) await Promise.race([p.close(), new Promise((r) => setTimeout(r, 200))]);
  for (const s of sockets) s.destroy();
  upstream.close();
  web.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('a tunnel (CONNECT)', () => {
  it('lets a listed host through, and what the client sends reaches the other side and comes back', async () => {
    const p = proxy('pypi.org\n');
    const port = await listen(p);
    const out = await talk(port, connectLine('pypi.org:443'), { then: 'GET / HTTP/1.1\r\n', until: 'echo:GET' });
    expect(out.startsWith('HTTP/1.1 200 Connection Established\r\n\r\n')).toBe(true);
    expect(out).toContain('echo:GET / HTTP/1.1');
    expect(logs.some((l) => /allow host=pypi\.org port=443$/.test(l))).toBe(true);
  });

  it('lets a name under a wildcard through, and refuses the bare name the wildcard does not cover', async () => {
    const p = proxy('*.example.com\n');
    const port = await listen(p);
    expect((await talk(port, connectLine('a.b.example.com:443'), { until: '\r\n\r\n' })).startsWith('HTTP/1.1 200 ')).toBe(true);
    const bare = await talk(port, connectLine('example.com:443'));
    expect(bare.startsWith(`HTTP/1.1 403 ${DENY_STATUS}\r\n`)).toBe(true);
  });

  it('refuses a host that is not listed with a clear 403 line that names the host and where an admin changes the list', async () => {
    const p = proxy('pypi.org\n');
    const port = await listen(p);
    const out = await talk(port, connectLine('evil.example.net:443'));
    expect(out.split('\r\n')[0]).toBe(`HTTP/1.1 403 ${DENY_STATUS}`);
    expect(out).toMatch(/x-egress-denied: evil\.example\.net/);
    expect(out).toContain('evil.example.net is not on the list of allowed sites.');
    expect(out).toContain('Settings > Workspace > Runners > Pod network');
    expect(logs.some((l) => /deny host=evil\.example\.net port=443 not-listed$/.test(l))).toBe(true);
    // nothing reached the other side
    expect(seenByWeb).toEqual([]);
  });

  it('refuses every port but 443, and an address written as a host, even when the list holds the name', async () => {
    const p = proxy('pypi.org\n*.example.com\n');
    const port = await listen(p);
    for (const target of ['pypi.org:22', 'pypi.org:8443', 'pypi.org:80', '93.184.216.34:443', '[2001:db8::1]:443']) { // secret-scan:ignore (fixture addresses)
      expect((await talk(port, connectLine(target))).split('\r\n')[0], target).toBe(`HTTP/1.1 403 ${DENY_STATUS}`);
    }
    expect((await talk(port, connectLine('nonsense'))).startsWith('HTTP/1.1 400 ')).toBe(true);
  });

  it('refuses a listed name that resolves to a private, link-local, loopback or mapped address, so the list cannot reach into the cluster', async () => {
    const p = proxy('*.example.com\n', {}, false);
    const port = await listen(p);
    for (const host of ['internal.example.com', 'meta.example.com', 'local.example.com', 'mapped.example.com']) {
      const out = await talk(port, connectLine(`${host}:443`));
      expect(out.split('\r\n')[0], host).toBe(`HTTP/1.1 403 ${DENY_STATUS}`);
      expect(out, host).toContain('is not a public address');
    }
    // a public one is still let through under the same rules
    expect((await talk(port, connectLine('a.b.example.com:443'), { until: '\r\n\r\n' })).startsWith('HTTP/1.1 200 ')).toBe(true);
  });

  it('answers a name that cannot be found with 502 and the same plain sentence', async () => {
    const p = proxy('*.example.com\n');
    const port = await listen(p);
    const out = await talk(port, connectLine('nowhere.example.com:443'));
    expect(out.startsWith(`HTTP/1.1 502 ${DENY_STATUS}`)).toBe(true);
    expect(out).toContain('nowhere.example.com could not be found');
  });

  it('writes no header, credential, path or payload to the log, only the time, the verdict, the host and the port', async () => {
    const p = proxy('pypi.org\n');
    const port = await listen(p);
    await talk(port, connectLine('pypi.org:443', 'Proxy-Authorization: Basic c2VjcmV0cGFzcw==\r\nUser-Agent: super-secret-agent\r\n'), { then: 'Authorization: Bearer tok-9f3a\r\n', until: 'echo:' });
    await talk(port, connectLine('evil.example.net:443', 'Proxy-Authorization: Basic c2VjcmV0cGFzcw==\r\n'));
    const all = logs.join('\n');
    for (const secret of ['c2VjcmV0', 'secret', 'tok-9f3a', 'Bearer', 'User-Agent', 'Authorization']) expect(all, secret).not.toContain(secret);
    for (const line of logs.filter((l) => / (allow|deny) /.test(l))) expect(line).toMatch(/^\d{4}-\d\d-\d\dT[\d:.]+Z (allow|deny) host=[a-z0-9.*-]+ port=\d+( [a-z-]+)?$/);
  });
});

describe('a plain web request (HTTP)', () => {
  it('forwards a request to a listed host on port 80 without the proxy headers, and logs only the host', async () => {
    const p = proxy('pypi.org\n');
    const port = await listen(p);
    const out = await talk(port, 'GET http://pypi.org/simple/requests?token=abc123 HTTP/1.1\r\nHost: pypi.org\r\nProxy-Authorization: Basic c2VjcmV0\r\nProxy-Connection: keep-alive\r\nConnection: close\r\n\r\n', { until: 'hello from the internet' });
    expect(out.startsWith('HTTP/1.1 200 ')).toBe(true);
    expect(out).toContain('hello from the internet');
    expect(seenByWeb).toHaveLength(1);
    expect(seenByWeb[0]!.url).toBe('/simple/requests?token=abc123');
    expect(seenByWeb[0]!.headers['proxy-authorization']).toBeUndefined();
    expect(seenByWeb[0]!.headers['proxy-connection']).toBeUndefined();
    expect(seenByWeb[0]!.headers['host']).toBe('pypi.org');
    const all = logs.join('\n');
    for (const leak of ['token=abc123', '/simple', 'c2VjcmV0']) expect(all).not.toContain(leak);
    expect(logs.some((l) => /allow host=pypi\.org port=80$/.test(l))).toBe(true);
  });

  it('refuses a host that is not listed, a port other than 80 and a secure address sent in the clear, with a 403 line', async () => {
    const p = proxy('pypi.org\n');
    const port = await listen(p);
    for (const url of ['http://evil.example.net/', 'http://pypi.org:8080/', 'https://pypi.org/']) {
      const out = await talk(port, `GET ${url} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`);
      expect(out.split('\r\n')[0], url).toBe(`HTTP/1.1 403 ${DENY_STATUS}`);
    }
    expect(seenByWeb).toEqual([]);
  });

  it('answers /healthz for the readiness probe and refuses to act as a web server for anything else', async () => {
    const p = proxy('');
    const port = await listen(p);
    expect((await talk(port, 'GET /healthz HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n')).startsWith('HTTP/1.1 200 ')).toBe(true);
    expect((await talk(port, 'GET /anything HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n')).startsWith('HTTP/1.1 400 ')).toBe(true);
  });
});

describe('the list', () => {
  it('is read again by itself, without a restart: a host added is allowed and a host removed is refused', async () => {
    const p = proxy('pypi.org\n', { reloadMs: 25 });
    const port = await listen(p);
    expect((await talk(port, connectLine('registry.npmjs.org:443'))).startsWith('HTTP/1.1 403 ')).toBe(true);
    writeFileSync(file, 'pypi.org\nregistry.npmjs.org\n');
    await new Promise((r) => setTimeout(r, 150));
    expect((await talk(port, connectLine('registry.npmjs.org:443'), { until: '\r\n\r\n' })).startsWith('HTTP/1.1 200 ')).toBe(false);
    // (the double resolves only the names in HOSTS: the point is that the host passed the list and reached the lookup)
    expect(logs.some((l) => /deny host=registry\.npmjs\.org port=443 resolve$/.test(l))).toBe(true);
    writeFileSync(file, 'registry.npmjs.org\n');
    await new Promise((r) => setTimeout(r, 150));
    const gone = await talk(port, connectLine('pypi.org:443'));
    expect(gone.startsWith(`HTTP/1.1 403 ${DENY_STATUS}`)).toBe(true);
    expect(p.list()).toEqual(['registry.npmjs.org']);
  });

  it('keeps the last good list when the file becomes unreadable, and refuses everything when there was never a file', async () => {
    const p = proxy('pypi.org\n');
    const port = await listen(p);
    unlinkSync(file);
    p.reload();
    expect(p.list()).toEqual(['pypi.org']);
    expect(logs.some((l) => l.includes('list unreadable: keeping the last list (1 hosts)'))).toBe(true);
    expect((await talk(port, connectLine('pypi.org:443'), { until: '\r\n\r\n' })).startsWith('HTTP/1.1 200 ')).toBe(true);

    const none = createProxy({ allowFile: join(dir, 'missing.txt'), lookup, isPublic: () => true, log: (l: string) => logs.push(l), reloadMs: 0 });
    started.push(none);
    const nonePort = await listen(none);
    expect(none.list()).toEqual([]);
    expect((await talk(nonePort, connectLine('pypi.org:443'))).startsWith(`HTTP/1.1 403 ${DENY_STATUS}`)).toBe(true);
  });

  it('an empty list refuses every host', async () => {
    const p = proxy('# nothing allowed yet\n');
    const port = await listen(p);
    for (const host of ['pypi.org', 'github.com', 'a.b.example.com']) expect((await talk(port, connectLine(`${host}:443`))).startsWith('HTTP/1.1 403 '), host).toBe(true);
  });
});
