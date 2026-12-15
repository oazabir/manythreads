import type { OidcProvider, OidcProviderKind } from '@manythreads/shared';

export const KIND_TITLES: Record<OidcProviderKind, string> = { google: 'Google Workspace', microsoft: 'Microsoft 365 / Teams', oidc: 'Any other OIDC provider' };
export const KIND_BLURBS: Record<OidcProviderKind, string> = {
  google: 'People sign in with their Google Workspace account.',
  microsoft: 'People sign in with their Microsoft 365 account (Entra ID).',
  oidc: 'Any provider that speaks OpenID Connect, such as Okta, Auth0, Keycloak or Authentik.',
};

/** Where to get each value, in the order a person does it. Plain steps, no links that can go stale. */
export const SETUP_STEPS: Record<OidcProviderKind, readonly string[]> = {
  google: [
    'In the Google Cloud console, open APIs & Services, then Credentials.',
    'Create an OAuth client ID of the type "Web application".',
    'Under authorised redirect URIs, add the redirect URL shown above.',
    'Copy the client ID and the client secret here.',
  ],
  microsoft: [
    'In the Microsoft Entra admin center, open App registrations and add a new registration.',
    'Under Authentication, add a "Web" platform with the redirect URL shown above.',
    'Copy the Application (client) ID and the Directory (tenant) ID from the Overview page.',
    'Under Certificates & secrets, create a client secret and copy its value here.',
  ],
  oidc: [
    'In your provider, create a new "web" or "confidential" application.',
    'Add the redirect URL shown above as an allowed redirect (callback) URL.',
    "Copy the issuer URL (your provider's address, which serves /.well-known/openid-configuration), the client ID and the client secret here.",
  ],
};

export const DOMAIN_HINTS: Record<OidcProviderKind, string> = {
  google: 'Required. Only people with an address at one of these domains can sign in. Without it, any Google account could try.',
  microsoft: 'Optional. The tenant already limits sign-in to your organisation. Add domains to narrow it further.',
  oidc: 'Optional. Leave empty to accept any address your provider vouches for.',
};

export type ProviderState = { tone: 'ok' | 'bad' | 'off'; word: string; reason: string | null };

/** On, Off, or Discovery failed with the reason the server kept. A provider that is off and has no reason was switched off by hand. */
export function providerState(p: Pick<OidcProvider, 'enabled' | 'disabledReason'>): ProviderState {
  if (p.enabled) return { tone: 'ok', word: 'On', reason: null };
  if (p.disabledReason) return { tone: 'bad', word: 'Discovery failed', reason: p.disabledReason };
  return { tone: 'off', word: 'Off', reason: null };
}

/** The domains of the providers that are on, once each, in the order first met. */
export function activeDomains(providers: ReadonlyArray<Pick<OidcProvider, 'enabled' | 'allowedDomains'>>): string[] {
  const out: string[] = [];
  for (const p of providers) if (p.enabled) for (const d of p.allowedDomains) if (!out.includes(d)) out.push(d);
  return out;
}

/** The providers that are on and accept any address (no domain list): with self sign-up on, anyone who can sign in there gets an account. */
export function openProviders(providers: ReadonlyArray<Pick<OidcProvider, 'enabled' | 'allowedDomains' | 'label'>>): string[] {
  return providers.filter((p) => p.enabled && p.allowedDomains.length === 0).map((p) => p.label);
}

export const splitDomains = (raw: string): string[] => raw.split(/[\s,;]+/).filter(Boolean);
