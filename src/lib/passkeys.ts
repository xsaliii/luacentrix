export function toBytes(value: string) {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/')
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4)
  const binary = atob(padded)
  const bytes = new Uint8Array(new ArrayBuffer(binary.length))
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index)
  return bytes
}

export function fromBytes(value: ArrayBuffer | Uint8Array): string {
  const bytes = value instanceof Uint8Array ? value : new Uint8Array(value)
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function passkeysSupported(): boolean {
  return typeof window !== 'undefined' && typeof window.PublicKeyCredential !== 'undefined' && !!navigator.credentials
}

export type RegisterOptions = {
  challenge: string
  rp: { id: string; name: string }
  user: { id: string; name: string; displayName: string }
  pubKeyCredParams: Array<{ type: string; alg: number }>
  timeout?: number
  attestation?: string
  authenticatorSelection?: Record<string, unknown>
  excludeCredentials?: Array<{ type: string; id: string; transports?: string[] }>
}

export type PasskeyRegistration = { id: string; rawId: string; clientDataJSON: string; attestationObject: string; transports: string[] }

export async function createPasskey(options: RegisterOptions): Promise<PasskeyRegistration> {
  const credential = await navigator.credentials.create({
    publicKey: {
      challenge: toBytes(options.challenge),
      rp: options.rp,
      user: { id: toBytes(options.user.id), name: options.user.name, displayName: options.user.displayName },
      pubKeyCredParams: options.pubKeyCredParams.map(item => ({ type: 'public-key' as const, alg: item.alg })),
      timeout: options.timeout,
      attestation: (options.attestation ?? 'none') as AttestationConveyancePreference,
      authenticatorSelection: options.authenticatorSelection as AuthenticatorSelectionCriteria | undefined,
      excludeCredentials: (options.excludeCredentials ?? []).map(item => ({ type: 'public-key' as const, id: toBytes(item.id), transports: item.transports as AuthenticatorTransport[] | undefined })),
    },
  }) as PublicKeyCredential | null
  if (!credential) throw new Error('Passkey creation was cancelled.')
  const response = credential.response as AuthenticatorAttestationResponse
  const transports = typeof response.getTransports === 'function' ? response.getTransports() : []
  return { id: credential.id, rawId: fromBytes(credential.rawId), clientDataJSON: fromBytes(response.clientDataJSON), attestationObject: fromBytes(response.attestationObject), transports }
}

export type PasskeyAssertion = { id: string; rawId: string; clientDataJSON: string; authenticatorData: string; signature: string; userHandle: string | null }

export async function getPasskey(options: { challenge: string; rpId: string; timeout?: number; userVerification?: string }): Promise<PasskeyAssertion> {
  const credential = await navigator.credentials.get({
    publicKey: {
      challenge: toBytes(options.challenge),
      rpId: options.rpId,
      timeout: options.timeout,
      userVerification: (options.userVerification ?? 'preferred') as UserVerificationRequirement,
    },
  }) as PublicKeyCredential | null
  if (!credential) throw new Error('Passkey sign-in was cancelled.')
  const response = credential.response as AuthenticatorAssertionResponse
  return {
    id: credential.id,
    rawId: fromBytes(credential.rawId),
    clientDataJSON: fromBytes(response.clientDataJSON),
    authenticatorData: fromBytes(response.authenticatorData),
    signature: fromBytes(response.signature),
    userHandle: response.userHandle ? fromBytes(response.userHandle) : null,
  }
}
