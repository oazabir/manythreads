import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// P19-05: the Claude pod switches in the chart. `helm template` (skipped where helm is absent): off means no trace, on adds one network policy and the server's settings, and
// no new permission of any kind.

const chart = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../deploy/helm/manythreads');
const haveHelm = spawnSync('helm', ['version', '--short'], { encoding: 'utf8' }).status === 0;
const render = (extra: string[]): { code: number; out: string } => {
  const r = spawnSync('helm', ['template', 't', chart, '-n', 'manythreads', '-f', resolve(chart, 'values-live.yaml'), ...extra], { encoding: 'utf8' });
  return { code: r.status ?? -1, out: `${r.stdout}${r.stderr}` };
};
const docsOf = (out: string, kind: string): string[] => out.split(/^---$/m).filter((d) => new RegExp(`^kind: ${kind}$`, 'm').test(d));

describe.skipIf(!haveHelm)('the chart (P19-05)', () => {
  it('is on in the live values (the owner accepted the permission list, 2026-11-15); off renders nothing about Claude pods', () => {
    expect(render([]).out).toContain('name: MANYTHREADS_CLAUDE_PODS, value: "1"');
    const off = render(['--set', 'claudePod.enabled=false']);
    expect(off.code, off.out).toBe(0);
    expect(off.out).not.toMatch(/CLAUDE_PODS|claude-pod/);
  });

  it('on: one network policy for claude-pod only, ingress from the server on 8650, and 443 out only in public443 mode', () => {
    const r = render(['--set', 'claudePod.enabled=true']);
    expect(r.code, r.out).toBe(0);
    const policy = docsOf(r.out, 'NetworkPolicy').find((d) => d.includes('name: manythreads-claude-pods'))!;
    expect(policy).toContain('app.kubernetes.io/component: claude-pod');
    expect(policy).toContain('port: 8650');
    expect(policy).toContain('port: 443');
    expect(policy).toContain('10.0.0.0/8');
    const closed = render(['--set', 'claudePod.enabled=true', '--set', 'claudePod.egress.mode=serverOnly']);
    expect(docsOf(closed.out, 'NetworkPolicy').find((d) => d.includes('name: manythreads-claude-pods'))).not.toContain('port: 443');
    // the Hermes pods' own policy still selects only its own pods
    expect(docsOf(r.out, 'NetworkPolicy').find((d) => d.includes('name: manythreads-hermes-pods'))).toContain('app.kubernetes.io/component: hermes-pod');
  });

  it('opens the cluster API only for a pod that carries the kube-api label: a second policy, and not in the main one', () => {
    const r = render(['--set', 'claudePod.enabled=true']);
    expect(r.code, r.out).toBe(0);
    const policies = docsOf(r.out, 'NetworkPolicy');
    const main = policies.find((d) => /name: manythreads-claude-pods$/m.test(d))!;
    const api = policies.find((d) => d.includes('name: manythreads-claude-pods-api'))!;
    expect(api).toBeDefined();
    // the label is what selects the pod: a pod without it is in the main policy only
    expect(api).toContain('app.kubernetes.io/component: claude-pod');
    expect(api).toContain('manythreads.io/kube-api: "true"');
    expect(api).toMatch(/Egress/);
    const port = /port: (\d+), protocol: TCP/.exec(api)?.[1];
    expect(port).toBeDefined();
    expect(api).not.toContain('port: 443');
    // the main policy no longer lets every pod reach the API address and port
    expect(main).not.toContain(`port: ${port},`);
    expect(main).not.toContain('kube-api');
    // the main policy, the cluster API policy and the closed-internet policy (P47-10)
    expect(docsOf(r.out, 'NetworkPolicy').filter((d) => d.includes('manythreads-claude-pods')).length).toBe(3);
  });

  it('closed internet (P47-10): a pod labelled closed is out of the public-443 policy and may reach only DNS, the server and the allow-list proxy; the proxy takes only closed pods', () => {
    const r = render(['--set', 'claudePod.enabled=true']);
    expect(r.code, r.out).toBe(0);
    const policies = docsOf(r.out, 'NetworkPolicy');
    const main = policies.find((d) => /name: manythreads-claude-pods$/m.test(d))!;
    // the main policy leaves a closed pod out (and keeps every pod with no label, so an open runner is exactly as before)
    expect(main).toMatch(/key: manythreads\.io\/egress, operator: NotIn, values: \[closed\]/);
    expect(main).toContain('port: 443');
    const closed = policies.find((d) => /name: manythreads-claude-pods-closed$/m.test(d))!;
    expect(closed).toContain('app.kubernetes.io/component: claude-pod, manythreads.io/egress: closed');
    expect(closed).toContain('port: 8650');
    expect(closed).toContain('k8s-app: kube-dns');
    expect(closed).toContain('app.kubernetes.io/component: claude-egress-proxy');
    expect(closed).toContain('port: 3128');
    // a closed pod has no way to a public address of its own
    expect(closed).not.toContain('ipBlock');
    expect(closed).not.toContain('port: 443');
    const proxy = policies.find((d) => /name: manythreads-claude-egress-proxy$/m.test(d))!;
    expect(proxy).toContain('app.kubernetes.io/component: claude-egress-proxy');
    expect(proxy).toContain('manythreads.io/egress: closed');
    expect(proxy).toContain('port: 3128');
    expect(proxy).toContain('port: 443');
    expect(proxy).toContain('port: 80');
    expect(proxy).toContain('10.0.0.0/8');
    // the operator's ceiling: with serverOnly the proxy has no public way out either
    const serverOnly = docsOf(render(['--set', 'claudePod.enabled=true', '--set', 'claudePod.egress.mode=serverOnly']).out, 'NetworkPolicy').find((d) => /name: manythreads-claude-egress-proxy$/m.test(d))!;
    expect(serverOnly).not.toContain('ipBlock');
    expect(serverOnly).not.toContain('port: 443');
  });

  it('adds one namespaced Role for the keeper identity, and nothing cluster-wide', () => {
    const base = render(['--set', 'claudePod.enabled=false']);
    const on = render(['--set', 'claudePod.enabled=true']);
    for (const kind of ['ClusterRole', 'ClusterRoleBinding', 'ServiceAccount']) expect(docsOf(on.out, kind).length, kind).toBe(docsOf(base.out, kind).length);
    expect(docsOf(on.out, 'Role').length).toBe(docsOf(base.out, 'Role').length + 1);
    expect(docsOf(on.out, 'RoleBinding').length).toBe(docsOf(base.out, 'RoleBinding').length + 1);
    const role = docsOf(on.out, 'Role').find((d) => d.includes('name: manythreads-claude-pods-controller'))!;
    expect(role).toContain('serviceaccounts');
    expect(role).toContain('rolebindings');
    expect(role).not.toMatch(/resources: \[[^\]]*(secrets|pods)|verbs: \[[^\]]*delete/);
  });

  it('gives the server the settings, and the stand-in image only when useFake is on', () => {
    const real = render(['--set', 'claudePod.enabled=true']).out;
    expect(real).toContain('name: MANYTHREADS_CLAUDE_PODS, value: "1"');
    expect(real).toContain('name: MANYTHREADS_CLAUDE_PODS_IMAGE, value: "manythreads/claude-pod:1"');
    // the pod drives its agents over ACP, memory for the browser, and the team's deployer bot is the one named in the Hermes pods' values
    expect(real).toContain('name: MANYTHREADS_CLAUDE_PODS_DRIVER, value: "acp"');
    expect(real).toContain('name: MANYTHREADS_CLAUDE_PODS_DEPLOYER_BOT, value: "deployer"');
    expect(real).toContain('name: MANYTHREADS_CLAUDE_PODS_SHM_SIZE, value: "1Gi"');
    const fake = render(['--set', 'claudePod.enabled=true', '--set', 'claudePod.useFake=true']).out;
    expect(fake).toContain('name: MANYTHREADS_CLAUDE_PODS_IMAGE, value: "manythreads/claude-pod-fake:1"');
    expect(fake).toContain('name: MANYTHREADS_CLAUDE_PODS_DRIVER, value: "cli"');
  });

  it('refuses to render without the Hermes pods and with an unknown egress mode', () => {
    const noHermes = render(['--set', 'claudePod.enabled=true', '--set', 'hermesPods.enabled=false']);
    expect(noHermes.code).not.toBe(0);
    expect(noHermes.out).toContain('claudePod.enabled needs hermesPods.enabled');
    expect(render(['--set', 'claudePod.enabled=true', '--set', 'claudePod.egress.mode=anything']).code).not.toBe(0);
  });
});
