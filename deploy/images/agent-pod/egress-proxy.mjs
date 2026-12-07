// The allow-list proxy of the closed pods (PLAN P47-10, docs/plugins/claude-pods.md "Pod network"). A pod an admin closed sends its web traffic here (HTTPS_PROXY / HTTP_PROXY) and its
// network policy lets it reach nothing else outside the cluster. The proxy lets a connection through only to a host name on its list, and answers every other request with
// "403 Blocked by the pod network allow list" and one plain sentence that names the host and where an admin changes the list.
//
//   list      a file of host names, one per line (`#` starts a comment): the controller writes it as a ConfigMap, the kubelet puts it here. A name is exact (`pypi.org`) or `*.example.com`
//             (every name under it at any depth, not `example.com` itself). The file is read again every few seconds, so a change needs no restart; a file that cannot be read keeps the last
//             good list, and no file at the start means an empty list: everything is refused (fail closed).
//   CONNECT   `host:443` only. The proxy resolves the name itself and connects to a PUBLIC address (never a loopback, private, link-local, CGNAT or multicast one: a name on the list that
//             points inside the cluster is refused), so the list cannot be turned into a way to reach the cluster's own services. The traffic inside the tunnel is never read.
//   HTTP      an absolute-form request (`GET http://host/path`) to port 80, with the same checks; `Proxy-*` headers are dropped. A request for `/healthz` answers 200 (the readiness probe).
//   logs      one line per connection: time, allow or deny, host, port and the reason. Never a header, a path, a query, a body or a credential, never the contents of a tunnel.
//
// No dependency beyond Node. Started as `node /opt/claude-pod/egress-proxy.mjs`; EGRESS_ALLOW_FILE (default /etc/egress/allow.txt), EGRESS_PORT (default 3128).
import { BlockList, connect, isIP } from 'node:net';
import { createServer, request as httpRequest } from 'node:http';
import { lookup as dnsLookup } from 'node:dns';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const DENY_STATUS = 'Blocked by the pod network allow list';
export const LIST_HINT = 'An admin can allow it in Settings > Workspace > Runners > Pod network.';
const CONNECT_PORTS = new Set([443]);
const HTTP_PORTS = new Set([80]);
const LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

/** The one rule of a host name on the list (the site's own check, `podNetworkHostProblem`, written again because this file ships alone in the image): a DNS name, optional leading `*.`. */
export function validEntry(entry) {
  if (typeof entry !== 'string' || entry.length > 260) return false;
  const name = entry.startsWith('*.') ? entry.slice(2) : entry;
  const labels = name.split('.');
  return labels.length >= 2 && labels.every((l) => LABEL.test(l)) && /[a-z]/.test(labels[labels.length - 1]);
}

/** The names a list file holds: one per line, `#` comments, lower-cased, anything that is not a valid name dropped, repeats dropped. */
export function parseList(text) {
  const out = new Set();
  for (const raw of String(text).split(/\r?\n/)) {
    const entry = raw.replace(/#.*$/, '').trim().toLowerCase();
    if (entry !== '' && validEntry(entry)) out.add(entry);
  }
  return [...out];
}

/** Does `list` allow `host`? Exact entry, or a `*.x.y` entry for any name under `x.y` (not `x.y` itself). A name written as an address is never allowed. */
export function hostAllowed(list, host) {
  const h = String(host).toLowerCase().replace(/\.$/, '');
  if (isIP(h) !== 0 || !validEntry(h)) return false;
  for (const entry of list) {
    if (entry.startsWith('*.')) {
      if (h.length > entry.length - 1 && h.endsWith(entry.slice(1))) return true;
    } else if (entry === h) return true;
  }
  return false;
}

const NOT_PUBLIC = new BlockList();
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]]) NOT_PUBLIC.addSubnet(net, bits, 'ipv4'); // secret-scan:ignore (address ranges, not a secret)
for (const [net, bits] of [['::', 128], ['::1', 128], ['64:ff9b::', 96], ['100::', 64], ['2001:db8::', 32], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]]) NOT_PUBLIC.addSubnet(net, bits, 'ipv6');

/** True for an address the proxy never connects to: loopback, private, link-local, CGNAT, documentation, multicast, reserved, or NAT64 address. (Node treats an IPv4-mapped IPv6 address as the IPv4 address it holds, so `::ffff:10.0.0.1` is refused as 10.0.0.1 is.) */
export function isNotPublic(address) {
  const family = isIP(address);
  if (family === 0) return true;
  return NOT_PUBLIC.check(address, family === 4 ? 'ipv4' : 'ipv6');
}

/** `host:port` or `[v6]:port` as a CONNECT line carries it; null when it is not that. */
export function parseAuthority(text) {
  const m = /^(?:\[([0-9a-fA-F:.]+)\]|([A-Za-z0-9.*-]{1,255})):(\d{1,5})$/.exec(String(text));
  if (!m) return null;
  const port = Number(m[3]);
  return port >= 1 && port <= 65535 ? { host: (m[1] ?? m[2]).toLowerCase(), port } : null;
}

const denyText = (host, why) => `${host} ${why}. ${LIST_HINT}\n`;

/**
 * The proxy. `allowFile`: the list's path. `lookup`, `connectTo` (tunnels), `forwardTo` (plain HTTP), `isPublic`, `log` and `now` are seams for a test (a test must be able to "resolve" to a local server). Returns `{ server, reload, list, close }`.
 * `reloadMs` 0 turns the timer off (a test calls `reload()` itself).
 */
export function createProxy({ allowFile, lookup = dnsLookup, connectTo = connect, forwardTo = httpRequest, isPublic = (address) => !isNotPublic(address), log = (line) => process.stdout.write(`${line}\n`), reloadMs = 5000, idleMs = 300_000, connectMs = 15_000, maxConnections = 2000, now = () => new Date() } = {}) {
  let list = [];
  let readable = null;
  const say = (verdict, host, port, why) => log(`${now().toISOString()} ${verdict} host=${host} port=${port}${why ? ` ${why}` : ''}`);

  const reload = () => {
    let text;
    try {
      text = readFileSync(allowFile, 'utf8');
    } catch {
      if (readable !== false) log(`${now().toISOString()} list unreadable: keeping the last list (${list.length} hosts)`);
      readable = false;
      return list;
    }
    const next = parseList(text);
    if (readable !== true || next.length !== list.length || next.some((h, i) => h !== list[i])) log(`${now().toISOString()} list loaded: ${next.length} hosts`);
    readable = true;
    list = next;
    return list;
  };
  reload();
  const timer = reloadMs > 0 ? setInterval(reload, reloadMs) : null;
  timer?.unref();

  /** The first public address of `host`, or a reason it has none. */
  const resolve = (host) =>
    new Promise((done) => {
      lookup(host, { all: true }, (err, addresses) => {
        if (err || !Array.isArray(addresses) || addresses.length === 0) return done({ error: 'could not be found', status: 502 });
        const open = addresses.map((a) => a.address).filter((a) => isPublic(a));
        done(open.length > 0 ? { address: open[0] } : { error: 'is not a public address, so it is not reachable from here', status: 403 });
      });
    });

  const server = createServer((req, res) => {
    // origin-form: the readiness probe, and a plain answer to anything else that is not a proxy request
    if (req.url?.startsWith('/')) {
      res.writeHead(req.url === '/healthz' ? 200 : 400, { 'content-type': 'text/plain' });
      res.end(req.url === '/healthz' ? 'ok\n' : 'This is the pod network allow-list proxy. Send requests through it as a proxy.\n');
      return;
    }
    void forwardHttp(req, res);
  });
  server.maxConnections = maxConnections;
  server.on('clientError', (_err, socket) => socket.destroy());

  async function forwardHttp(req, res) {
    let url;
    try {
      url = new URL(req.url);
    } catch {
      res.writeHead(400, { 'content-type': 'text/plain' }).end('Not a proxy request.\n');
      return;
    }
    const host = url.hostname.toLowerCase();
    const port = url.port === '' ? 80 : Number(url.port);
    const refuse = (status, why, reason) => {
      say('deny', host, port, reason);
      res.writeHead(status, DENY_STATUS, { 'content-type': 'text/plain', 'x-egress-denied': host });
      res.end(denyText(host, why));
    };
    if (url.protocol !== 'http:' || !HTTP_PORTS.has(port)) return refuse(403, 'cannot be reached this way: only plain web addresses on port 80 are sent here, and secure ones on 443', 'port');
    if (!hostAllowed(list, host)) return refuse(403, 'is not on the list of allowed sites', 'not-listed');
    const target = await resolve(host);
    if (target.error) return refuse(target.status, target.error, 'resolve');
    say('allow', host, port);
    const headers = {};
    for (const [name, value] of Object.entries(req.headers)) if (!/^(proxy-|connection$|keep-alive$|te$|trailer$|upgrade$)/i.test(name)) headers[name] = value;
    headers['host'] = url.host;
    const upstream = forwardTo({ host: target.address, port, method: req.method, path: `${url.pathname}${url.search}`, headers, timeout: connectMs }, (back) => {
      res.writeHead(back.statusCode ?? 502, back.headers);
      back.pipe(res);
    });
    upstream.on('timeout', () => upstream.destroy());
    upstream.on('error', () => {
      if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain' });
      res.end();
    });
    req.pipe(upstream);
  }

  server.on('connect', async (req, client, head) => {
    client.on('error', () => client.destroy());
    const target = parseAuthority(req.url);
    const refuse = (status, why, reason, host = target?.host ?? '-', port = target?.port ?? 0) => {
      say('deny', host, port, reason);
      client.end(`HTTP/1.1 ${status} ${DENY_STATUS}\r\ncontent-type: text/plain\r\nx-egress-denied: ${/^[a-z0-9.*-]+$/.test(host) ? host : '-'}\r\nconnection: close\r\n\r\n${denyText(host, why)}`);
    };
    if (target === null) return refuse(400, 'is not a host and port', 'bad-target', '-', 0);
    if (!CONNECT_PORTS.has(target.port)) return refuse(403, 'cannot be reached on that port: only secure web addresses on 443 are allowed', 'port');
    if (!hostAllowed(list, target.host)) return refuse(403, 'is not on the list of allowed sites', 'not-listed');
    const where = await resolve(target.host);
    if (where.error) return refuse(where.status, where.error, 'resolve');
    const upstream = connectTo({ host: where.address, port: target.port, timeout: connectMs });
    upstream.once('connect', () => {
      say('allow', target.host, target.port);
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head && head.length > 0) upstream.write(head);
      upstream.setTimeout(idleMs, () => upstream.destroy());
      client.setTimeout(idleMs, () => client.destroy());
      upstream.pipe(client);
      client.pipe(upstream);
    });
    upstream.once('timeout', () => {
      if (!upstream.connecting) return;
      upstream.destroy();
      refuse(504, 'did not answer', 'timeout');
    });
    upstream.once('error', () => {
      if (upstream.connecting) refuse(502, 'could not be reached', 'connect');
      else client.destroy();
    });
    upstream.once('close', () => client.destroy());
    client.once('close', () => upstream.destroy());
  });

  return {
    server,
    reload,
    list: () => [...list],
    close: () => {
      if (timer) clearInterval(timer);
      return new Promise((done) => server.close(() => done()));
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env['EGRESS_PORT'] ?? '3128');
  const proxy = createProxy({ allowFile: process.env['EGRESS_ALLOW_FILE'] ?? '/etc/egress/allow.txt' });
  proxy.server.listen(port, '0.0.0.0', () => process.stdout.write(`${new Date().toISOString()} listening on ${port}\n`));
  for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => void proxy.close().then(() => process.exit(0)));
}
