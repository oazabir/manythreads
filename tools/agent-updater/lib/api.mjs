// The updater's two calls to the site. The key is the credential; it is never logged and never put in a message.

export function apiClient({ site, key, fetchImpl = fetch }) {
  const base = site.replace(/\/+$/, '');
  async function post(path, body) {
    const res = await fetchImpl(`${base}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) throw new Error(`${path} answered ${res.status}`);
    return res.json();
  }
  return {
    claim: (versions) => post('/api/agent-updater/claim', { versions }),
    report: (body) => post('/api/agent-updater/report', body),
  };
}
