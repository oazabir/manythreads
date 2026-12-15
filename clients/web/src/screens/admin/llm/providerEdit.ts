import type { LlmAlias, LlmProvider, UpdateLlmProviderRequest } from '@manythreads/shared';

/*
 * What the Edit dialog of a model provider sends and says (P56-01). Kept apart from the dialog so a test can read it without a browser.
 * The key is write-only: the dialog never holds the stored key, only a new one the admin typed, or the wish to remove it.
 */

export interface ProviderForm {
  name: string;
  apiBase: string;
  apiVersion: string;
  local: boolean;
  /** A new key typed by the admin. Empty keeps the stored one. */
  newKey: string;
  /** Remove the stored key without giving a new one. Ignored when `newKey` has text. */
  removeKey: boolean;
}

export const formOf = (p: LlmProvider): ProviderForm => ({
  name: p.name,
  apiBase: p.apiBase ?? '',
  apiVersion: p.apiVersion ?? '',
  local: p.local,
  newKey: '',
  removeKey: false,
});

/**
 * Only the fields that changed, or null when nothing did. A changed base URL always sends the "local" answer with it, because the server clears
 * "local" on a new address unless it is given again in the same change.
 */
export function providerPatch(p: LlmProvider, f: ProviderForm): UpdateLlmProviderRequest | null {
  const out: UpdateLlmProviderRequest = {};
  const name = f.name.trim();
  if (name !== '' && name !== p.name) out.name = name;
  const base = f.apiBase.trim();
  const baseChanged = base !== (p.apiBase ?? '');
  if (baseChanged) out.apiBase = base === '' ? null : base;
  const version = f.apiVersion.trim();
  if (version !== (p.apiVersion ?? '')) out.apiVersion = version === '' ? null : version;
  if (f.local !== p.local || baseChanged) out.local = f.local;
  if (f.newKey.trim() !== '') out.apiKey = f.newKey.trim();
  else if (f.removeKey && p.hasSecret) out.apiKey = '';
  return Object.keys(out).length === 0 ? null : out;
}

/** The aliases that are bound to this provider by name. Removing the provider removes them too, and turning it off stops them answering. */
export const aliasesOnProvider = (p: Pick<LlmProvider, 'id'>, aliases: ReadonlyArray<Pick<LlmAlias, 'alias' | 'providerId'>>): string[] =>
  aliases.filter((a) => a.providerId === p.id).map((a) => a.alias);

/** "smart", "smart and fast", "smart, fast and cheap". */
export function nameList(names: readonly string[]): string {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** The sentence of the confirmation before a provider is switched off. */
export function turnOffWords(p: Pick<LlmProvider, 'name'>, bound: readonly string[]): string {
  return bound.length === 0
    ? `${p.name} will stop answering. No alias is bound to it by name, so nothing named here stops working. You can switch it on again at any time.`
    : `${p.name} will stop answering. The ${bound.length === 1 ? 'alias' : 'aliases'} ${nameList(bound)} ${bound.length === 1 ? 'is' : 'are'} bound to it, so bots that ask for ${bound.length === 1 ? 'it' : 'them'} will fail until ${bound.length === 1 ? 'it is' : 'they are'} bound to another provider or this one is switched on again.`;
}

/** The sentence of the confirmation before a provider is removed. */
export function removeWords(p: Pick<LlmProvider, 'name'>, bound: readonly string[]): string {
  return bound.length === 0
    ? `${p.name} and its stored key will be deleted. This cannot be undone.`
    : `${p.name} and its stored key will be deleted, and so will the ${bound.length === 1 ? 'alias' : 'aliases'} bound to it: ${nameList(bound)}. Bots that ask for ${bound.length === 1 ? 'it' : 'them'} will fail until you bind ${bound.length === 1 ? 'it' : 'them'} again. This cannot be undone.`;
}
