// Where the newest releases are. Each function takes `getJson(url)` so the tests never touch the network. A result is the pins that would change and the version a person reads.
//   claude: the Claude Code build the newest Claude adapter ships (its SDK says which: `claudeCodeVersion`), so the adapter and the program are one tested pair.
//   codex:  the newest Codex adapter, and the newest Codex that adapter's own dependency range allows.
//   hermes: the newest plain version tag of the official image on Docker Hub (never a canary or desktop build), pinned by digest.

const NPM = 'https://registry.npmjs.org';
const pkgUrl = (name, tag) => `${NPM}/${name.replace('/', '%2F')}/${tag}`;
const EXACT = /^\d+\.\d+\.\d+$/;

export const compareVersions = (a, b) => {
  const x = a.replace(/^v/, '').split('.').map(Number);
  const y = b.replace(/^v/, '').split('.').map(Number);
  for (let i = 0; i < 3; i += 1) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
};

/** Whether `version` fits a caret, tilde or exact range of the plain `1.2.3` kind (what an adapter writes); anything else is "unknown", not a guess. */
export function satisfies(version, range) {
  if (!EXACT.test(version)) return false;
  const m = /^([\^~]?)(\d+)\.(\d+)\.(\d+)$/.exec(range.trim());
  if (!m) return null;
  const [, op, major, minor, patch] = m;
  const [vM, vm, vp] = version.split('.').map(Number);
  const lo = [Number(major), Number(minor), Number(patch)];
  if (compareVersions(version, `${lo[0]}.${lo[1]}.${lo[2]}`) < 0) return false;
  if (op === '') return vM === lo[0] && vm === lo[1] && vp === lo[2];
  if (op === '~') return vM === lo[0] && vm === lo[1];
  if (lo[0] > 0) return vM === lo[0];
  if (lo[1] > 0) return vM === 0 && vm === lo[1];
  return vM === 0 && vm === 0 && vp === lo[2];
}

export async function newestClaude(getJson) {
  const acp = await getJson(pkgUrl('@agentclientprotocol/claude-agent-acp', 'latest'));
  const sdkVersion = acp.dependencies?.['@anthropic-ai/claude-agent-sdk'];
  if (!EXACT.test(sdkVersion ?? '')) throw new Error(`The Claude adapter ${acp.version} needs an SDK version this updater cannot read (${sdkVersion ?? 'none'}).`);
  const sdk = await getJson(pkgUrl('@anthropic-ai/claude-agent-sdk', sdkVersion));
  if (!EXACT.test(sdk.claudeCodeVersion ?? '')) throw new Error(`The Claude SDK ${sdkVersion} does not say which Claude Code it carries.`);
  return { label: sdk.claudeCodeVersion, pins: { CLAUDE_VERSION: sdk.claudeCodeVersion, CLAUDE_ACP_VERSION: acp.version } };
}

export async function newestCodex(getJson) {
  const acp = await getJson(pkgUrl('@agentclientprotocol/codex-acp', 'latest'));
  const range = acp.dependencies?.['@openai/codex'] ?? '';
  const all = await getJson(`${NPM}/@openai%2Fcodex`, { abbreviated: true });
  const versions = Object.keys(all.versions ?? {}).filter((v) => EXACT.test(v)).sort(compareVersions);
  const fits = versions.filter((v) => satisfies(v, range) === true);
  const codex = fits[fits.length - 1];
  if (!codex) throw new Error(`No Codex release fits the adapter ${acp.version}'s range (${range || 'none'}).`);
  return { label: codex, pins: { CODEX_VERSION: codex, CODEX_ACP_VERSION: acp.version } };
}

export async function newestHermes(getJson) {
  const page = await getJson('https://hub.docker.com/v2/repositories/nousresearch/hermes-agent/tags?page_size=100&name=v');
  const tags = (page.results ?? []).filter((t) => /^v\d+\.\d+\.\d+$/.test(t.name) && /^sha256:[0-9a-f]{64}$/.test(t.digest ?? ''));
  tags.sort((a, b) => compareVersions(b.name, a.name));
  const best = tags[0];
  if (!best) throw new Error('No plain version tag of the Hermes image was found on Docker Hub.');
  return { label: best.name, pins: { HERMES_IMAGE: `nousresearch/hermes-agent:${best.name}@${best.digest}` } };
}

export const NEWEST = { claude: newestClaude, codex: newestCodex, hermes: newestHermes };

/** `fetch` as `getJson`: one retry, a timeout, and a message that never carries a response body. */
export function fetchJson(fetchImpl = fetch) {
  return async (url, { abbreviated = false } = {}) => {
    let last;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const res = await fetchImpl(url, { headers: abbreviated ? { accept: 'application/vnd.npm.install-v1+json' } : { accept: 'application/json' }, signal: AbortSignal.timeout(30_000) });
        if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}`);
        return await res.json();
      } catch (err) {
        last = err;
      }
    }
    throw new Error(`Could not read ${new URL(url).host}: ${last instanceof Error ? last.message : 'failed'}`);
  };
}
