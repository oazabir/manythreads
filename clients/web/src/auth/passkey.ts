/**
 * The browser side of passkeys (WebAuthn). The server speaks JSON with base64url strings; `navigator.credentials` wants byte buffers and gives them back, so this
 * file converts both ways. It holds no state and never sees a private key: the device keeps that.
 */

export const passkeysSupported = (): boolean => typeof window !== 'undefined' && typeof window.PublicKeyCredential === 'function' && !!navigator.credentials;

const toBuffer = (b64url: string): ArrayBuffer => {
  const pad = '='.repeat((4 - (b64url.length % 4)) % 4);
  const bin = atob(b64url.replace(/-/g, '+').replace(/_/g, '/') + pad);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
};

const toBase64Url = (buf: ArrayBuffer | null): string => {
  if (!buf) return '';
  let s = '';
  for (const b of new Uint8Array(buf)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

type Json = Record<string, unknown>;
type Descriptor = { id: string; type: string; transports?: string[] };

const descriptors = (list: unknown): PublicKeyCredentialDescriptor[] | undefined =>
  Array.isArray(list) ? (list as Descriptor[]).map((d) => ({ type: 'public-key' as const, id: toBuffer(d.id), ...(d.transports ? { transports: d.transports as AuthenticatorTransport[] } : {}) })) : undefined;

/** Makes a new passkey from the server's options; returns the JSON answer the server checks. Null when the person cancelled. */
export async function createPasskey(options: Json): Promise<Json | null> {
  const user = options['user'] as { id: string; name: string; displayName: string };
  const exclude = descriptors(options['excludeCredentials']);
  const publicKey: PublicKeyCredentialCreationOptions = {
    ...(options as unknown as PublicKeyCredentialCreationOptions),
    challenge: toBuffer(options['challenge'] as string),
    user: { ...user, id: toBuffer(user.id) },
    ...(exclude ? { excludeCredentials: exclude } : {}),
  };
  let cred: Credential | null;
  try {
    cred = await navigator.credentials.create({ publicKey });
  } catch (e) {
    if (isCancel(e)) return null;
    throw e;
  }
  if (!cred) return null;
  const c = cred as PublicKeyCredential;
  const r = c.response as AuthenticatorAttestationResponse;
  return {
    id: c.id,
    rawId: toBase64Url(c.rawId),
    type: c.type,
    clientExtensionResults: c.getClientExtensionResults(),
    authenticatorAttachment: c.authenticatorAttachment ?? undefined,
    response: {
      clientDataJSON: toBase64Url(r.clientDataJSON),
      attestationObject: toBase64Url(r.attestationObject),
      transports: typeof r.getTransports === 'function' ? r.getTransports() : [],
    },
  };
}

/** Asks the device for a passkey to answer the server's options; returns the JSON answer. Null when the person cancelled. */
export async function getPasskey(options: Json, mediation?: CredentialMediationRequirement): Promise<Json | null> {
  const allow = descriptors(options['allowCredentials']);
  const publicKey: PublicKeyCredentialRequestOptions = {
    ...(options as unknown as PublicKeyCredentialRequestOptions),
    challenge: toBuffer(options['challenge'] as string),
    ...(allow ? { allowCredentials: allow } : {}),
  };
  let cred: Credential | null;
  try {
    cred = await navigator.credentials.get({ publicKey, ...(mediation ? { mediation } : {}) });
  } catch (e) {
    if (isCancel(e)) return null;
    throw e;
  }
  if (!cred) return null;
  const c = cred as PublicKeyCredential;
  const r = c.response as AuthenticatorAssertionResponse;
  return {
    id: c.id,
    rawId: toBase64Url(c.rawId),
    type: c.type,
    clientExtensionResults: c.getClientExtensionResults(),
    authenticatorAttachment: c.authenticatorAttachment ?? undefined,
    response: {
      clientDataJSON: toBase64Url(r.clientDataJSON),
      authenticatorData: toBase64Url(r.authenticatorData),
      signature: toBase64Url(r.signature),
      userHandle: r.userHandle ? toBase64Url(r.userHandle) : undefined,
    },
  };
}

/** The person closed the browser's own prompt (or it timed out): not an error to show. */
function isCancel(e: unknown): boolean {
  return e instanceof DOMException && (e.name === 'NotAllowedError' || e.name === 'AbortError');
}

/** A short name for the new passkey, from the device the browser says it is on. */
export function passkeyLabel(): string {
  const ua = navigator.userAgent;
  const os = /Windows/.test(ua) ? 'Windows' : /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'this device';
  const browser = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'browser';
  return `${browser} on ${os}`;
}
