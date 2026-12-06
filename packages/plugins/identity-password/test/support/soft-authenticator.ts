import { createHash, createSign, generateKeyPairSync, randomBytes, type KeyObject } from 'node:crypto';

/**
 * A software passkey: what a phone or a security key does for WebAuthn, enough for the server to verify. It makes an ES256 key pair, answers a registration with a
 * "none" attestation and a sign-in with a signed assertion, and keeps the signature counter. Used only by tests.
 */
const b64 = (b: Uint8Array): string => Buffer.from(b).toString('base64url');

// ---- a CBOR writer for the few shapes WebAuthn needs: unsigned and negative integers, byte strings, text strings, maps ----
function head(major: number, n: number): Buffer {
  if (n < 24) return Buffer.from([(major << 5) | n]);
  if (n < 256) return Buffer.from([(major << 5) | 24, n]);
  return Buffer.from([(major << 5) | 25, n >> 8, n & 255]);
}
type Cbor = number | string | Buffer | Map<Cbor, Cbor>;
function cbor(v: Cbor): Buffer {
  if (typeof v === 'number') return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (typeof v === 'string') return Buffer.concat([head(3, Buffer.byteLength(v)), Buffer.from(v)]);
  if (Buffer.isBuffer(v)) return Buffer.concat([head(2, v.length), v]);
  return Buffer.concat([head(5, v.size), ...[...v].flatMap(([k, x]) => [cbor(k), cbor(x)])]);
}

export interface SoftAuthenticatorOptions {
  /** The relying party id the passkey is made for (a host name). */
  rpId: string;
  /** The origin the browser reports in the client data. */
  origin: string;
}

export class SoftAuthenticator {
  readonly credentialId: Buffer = randomBytes(32);
  counter = 0;
  private readonly privateKey: KeyObject;
  private readonly x: Buffer;
  private readonly y: Buffer;

  constructor(private readonly opts: SoftAuthenticatorOptions) {
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    this.privateKey = privateKey;
    const jwk = publicKey.export({ format: 'jwk' });
    this.x = Buffer.from(jwk.x!, 'base64url');
    this.y = Buffer.from(jwk.y!, 'base64url');
  }

  get id(): string {
    return b64(this.credentialId);
  }

  private rpHash(): Buffer {
    return createHash('sha256').update(this.opts.rpId).digest();
  }

  private clientData(type: 'webauthn.create' | 'webauthn.get', challenge: string, origin = this.opts.origin): Buffer {
    return Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
  }

  /** The browser's answer to `navigator.credentials.create` for the server's registration options. */
  register(options: { challenge: string }, overrides: { origin?: string } = {}): Record<string, unknown> {
    const cose = new Map<Cbor, Cbor>([
      [1, 2],
      [3, -7],
      [-1, 1],
      [-2, this.x],
      [-3, this.y],
    ]);
    const credLen = Buffer.alloc(2);
    credLen.writeUInt16BE(this.credentialId.length);
    const counter = Buffer.alloc(4);
    // user present (1) + user verified (4) + attested credential data (64)
    const authData = Buffer.concat([this.rpHash(), Buffer.from([0x45]), counter, Buffer.alloc(16), credLen, this.credentialId, cbor(cose)]);
    const attestation = cbor(new Map<Cbor, Cbor>([['fmt', 'none'], ['attStmt', new Map()], ['authData', authData]]));
    return {
      id: this.id,
      rawId: this.id,
      type: 'public-key',
      clientExtensionResults: {},
      response: {
        clientDataJSON: b64(this.clientData('webauthn.create', options.challenge, overrides.origin)),
        attestationObject: b64(attestation),
        transports: ['internal'],
      },
    };
  }

  /** The browser's answer to `navigator.credentials.get` for the server's authentication options. */
  assert(options: { challenge: string }, overrides: { origin?: string; counter?: number; userVerified?: boolean } = {}): Record<string, unknown> {
    this.counter = overrides.counter ?? this.counter + 1;
    const counter = Buffer.alloc(4);
    counter.writeUInt32BE(this.counter);
    const authData = Buffer.concat([this.rpHash(), Buffer.from([overrides.userVerified === false ? 0x01 : 0x05]), counter]);
    const clientData = this.clientData('webauthn.get', options.challenge, overrides.origin);
    const signature = createSign('sha256').update(Buffer.concat([authData, createHash('sha256').update(clientData).digest()])).sign(this.privateKey);
    return {
      id: this.id,
      rawId: this.id,
      type: 'public-key',
      clientExtensionResults: {},
      response: { clientDataJSON: b64(clientData), authenticatorData: b64(authData), signature: b64(signature) },
    };
  }
}
