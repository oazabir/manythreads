import { DLP_DETECTORS, LLM_GUARD_PRESETS, type DlpDetectorGroup, type DlpDetectorSetting, type DlpRuleSetting, type LlmGuardPreset, type TestDlpResponse } from '@manythreads/shared';

// Words and small conversions for Settings > Workspace > Data protection. Plain functions, so a test can read them without a browser.

/** What each setting is called on the screen. `preset` follows the workspace default, which is set under the model settings. */
export const DETECTOR_ACTION_LABELS: Record<DlpDetectorSetting, string> = {
  preset: 'Workspace default',
  allow: 'Do nothing',
  redact: 'Hide the match',
  require_approval: 'Ask a person first',
  block: 'Stop it',
};

export const RULE_ACTION_LABELS: Record<DlpRuleSetting, string> = {
  preset: 'Workspace default',
  redact: 'Hide the match',
  require_approval: 'Ask a person first',
  block: 'Stop it',
};

/** What each explicit action does, said once above the detector table instead of under every row. `preset` is explained by `defaultExplainer`. */
export const ACTION_LEGEND: { action: Exclude<DlpDetectorSetting, 'preset'>; text: string }[] = [
  { action: 'allow', text: 'This kind is not checked for.' },
  { action: 'redact', text: 'The text goes on with the match replaced by a marker.' },
  { action: 'require_approval', text: 'Nothing is sent until a person approves the version with the match hidden.' },
  { action: 'block', text: 'Nothing is sent, and the bot is told what kind of thing it carried.' },
];

/** The Guard setting's name when it is one we know ("Standard"), else null. */
export const presetLabel = (preset: string | null | undefined): string | null =>
  preset && Object.prototype.hasOwnProperty.call(LLM_GUARD_PRESETS, preset) ? LLM_GUARD_PRESETS[preset as LlmGuardPreset].label : null;

/**
 * What "Workspace default" comes to today, in words. A model call follows the Guard setting (hidden, or stopped under Customer-facing); a bot's tool call
 * always counts as Standard, so it is hidden. `source` names where the answer comes from; null while the Guard setting is not known.
 */
export function effectiveDefault(preset: string | null | undefined): { words: string; source: string | null } {
  const label = presetLabel(preset);
  if (label === null) return { words: 'Follows LLM > Guard', source: null };
  const stops = LLM_GUARD_PRESETS[preset as LlmGuardPreset].onDetection === 'block';
  return { words: stops ? 'Stopped in model calls, hidden in tool calls' : 'Hidden', source: `LLM > Guard: ${label}` };
}

/** The one paragraph above the detector table that says what "Workspace default" is, so no row has to. */
export function defaultExplainer(preset: string | null | undefined): string {
  const label = presetLabel(preset);
  const now = label === null ? '' : ` (now ${label})`;
  const stops = label !== null && LLM_GUARD_PRESETS[preset as LlmGuardPreset].onDetection === 'block';
  const result = label === null ? '' : stops ? ' Today a model call that carries a match is stopped, and a match in a bot\u2019s tool call is hidden.' : ' Today a match is hidden: replaced by a marker.';
  return `\u201cWorkspace default\u201d follows the Guard setting on the LLM page${now}. Bot tool calls always count as Standard.${result}`;
}

/**
 * What a group's kinds do until an admin chooses, from the shared detector list (each detector's own default), so the line cannot drift from the
 * server: "Off until switched on: Email addresses, Phone numbers. Payment card numbers follow the workspace default."
 */
export function groupDefaultsNote(group: DlpDetectorGroup): string {
  const of = (setting: DlpDetectorSetting): string[] => DLP_DETECTORS.filter((d) => d.group === group && d.defaultSetting === setting).map((d) => d.label);
  const off = of('allow');
  const follow = of('preset');
  const parts: string[] = [];
  if (off.length > 0) parts.push(`Off until switched on: ${off.join(', ')}.`);
  if (follow.length > 0) parts.push(`${follow.join(', ')} follow the workspace default.`);
  return parts.join(' ');
}

/** The result of trying one new pattern on a sample: only a count, never the matched text. */
export function patternTestWords(result: TestDlpResponse): string {
  const hit = result.findings.find((f) => f.rule === 'test');
  if (!hit) return 'No match in this sample.';
  return `Matches ${hit.count} ${hit.count === 1 ? 'time' : 'times'} in this sample.`;
}

/** One sentence for the result of the test box. Never repeats the text that was tried. */
export function testOutcomeWords(result: TestDlpResponse): string {
  const found = result.findings.map((f) => `${f.rule}${f.count > 1 ? ` (${f.count})` : ''}`).join(', ');
  switch (result.outcome) {
    case 'allow':
      return result.findings.length === 0 ? 'Nothing was found. This text would go through as it is.' : `Found ${found}, and the policy lets it through.`;
    case 'redact':
      return `Found ${found}. The text would go on with each match replaced by a marker.`;
    case 'require_approval':
      return `Found ${found}. A person would have to approve the version with the matches hidden before anything is sent.`;
    case 'block':
      return `Found ${found}. This would be stopped and nothing would be sent.`;
  }
}

/** The hosts typed into the box: one per line or separated by commas or spaces, blanks dropped, repeats dropped. */
export function hostsFromText(text: string): string[] {
  const seen = new Set<string>();
  for (const part of text.split(/[\s,]+/)) {
    const host = part.trim();
    if (host !== '') seen.add(host);
  }
  return [...seen];
}

export const hostsToText = (hosts: readonly string[]): string => hosts.join('\n');

/** The proxy field: blank means no proxy. */
export const proxyFromText = (text: string): string | null => (text.trim() === '' ? null : text.trim());

/** A short line saying how many hosts a team may reach, for the team's heading. */
export function teamEgressSummary(enforce: boolean, hostCount: number): string {
  if (!enforce) return hostCount === 0 ? 'No limit set' : `Not limiting (${hostCount} saved)`;
  return hostCount === 0 ? 'Limited to the workspace list' : `Limited to ${hostCount} ${hostCount === 1 ? 'host' : 'hosts'} and the workspace list`;
}

/** True when what is typed for a team differs from what is saved (the Save button stays off until it does). */
export function egressChanged(saved: { enforce: boolean; hosts: readonly string[]; proxyUrl: string | null }, draft: { enforce: boolean; hosts: readonly string[]; proxyUrl: string | null }): boolean {
  const norm = (hosts: readonly string[]): string => [...hosts].map((h) => h.toLowerCase()).sort().join('\n');
  return saved.enforce !== draft.enforce || saved.proxyUrl !== draft.proxyUrl || norm(saved.hosts) !== norm(draft.hosts);
}

/** Where a team's limit is held today, and where it is not. One source for the card's explanation. */
export const EGRESS_SCOPE = {
  held: ['web pages the team’s Knowledge reads', 'link previews in the team’s channels', 'messages the team’s channels send to chat apps (the chat app’s own host, such as slack.com, has to be on the list too)'],
  notHeld: 'what a bot’s own tools or its agent pod reach. Close an agent pod’s network under Pod network on the Runners page.',
} as const;
