import { getStoredAuthToken } from './authStorage';

export interface BiometricCredentialItem {
  credentialID: number;
  userID: number;
  deviceName: string;
  rpId: string;
  createdOn: string;
  lastUsedOn?: string | null;
}

function bufferToBase64Url(buffer: ArrayBuffer | Uint8Array): string {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToUint8Array(base64Url: string): Uint8Array {
  const padded = base64Url.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  const base64 = padded + '='.repeat(padLen);
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function isBiometricSupported(): Promise<boolean> {
  if (typeof window === 'undefined' || !window.PublicKeyCredential || !navigator.credentials) {
    return false;
  }
  try {
    if (typeof PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable === 'function') {
      const available = await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
      return available;
    }
    return true;
  } catch {
    return false;
  }
}

export function getDefaultDeviceName(): string {
  if (typeof navigator === 'undefined') return 'My Device';
  const ua = navigator.userAgent || '';
  if (/Android/i.test(ua)) return 'Android मोबाईल';
  if (/iPhone|iPad/i.test(ua)) return 'iPhone / iPad';
  if (/Edg/i.test(ua)) return 'Windows PC (Edge)';
  if (/Chrome/i.test(ua)) return 'Windows PC (Chrome)';
  return 'ऑफिस संगणक';
}

function buildAuthHeaders(): HeadersInit {
  const token = getStoredAuthToken();
  return {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {})
  };
}

async function parseErrorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const text = await res.text();
    if (!text) return fallback;
    try {
      const json = JSON.parse(text);
      return json?.message || json?.Message || json?.title || fallback;
    } catch {
      return text;
    }
  } catch {
    return fallback;
  }
}

export async function listBiometricCredentials(): Promise<BiometricCredentialItem[]> {
  const res = await fetch('/api/Auth/biometric/credentials', {
    headers: buildAuthHeaders()
  });
  if (!res.ok) return [];
  const data = await res.json();
  return Array.isArray(data) ? data : [];
}

export async function revokeBiometricCredential(credentialId: number): Promise<string> {
  const res = await fetch(`/api/Auth/biometric/credentials/${credentialId}`, {
    method: 'DELETE',
    headers: buildAuthHeaders()
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'फिंगरप्रिंट डिव्हाइस काढताना त्रुटी आली.'));
  }
  const data = await res.json();
  return data?.message || 'फिंगरप्रिंट डिव्हाइस काढून टाकले गेले.';
}

export async function registerFingerprint(deviceName?: string): Promise<string> {
  if (!window.PublicKeyCredential || !navigator.credentials) {
    throw new Error('या ब्राउझरमध्ये फिंगरप्रिंट (WebAuthn) सपोर्ट उपलब्ध नाही.');
  }

  const optRes = await fetch('/api/Auth/biometric/register-options', {
    method: 'POST',
    headers: buildAuthHeaders(),
    body: JSON.stringify({ deviceName: deviceName || getDefaultDeviceName() })
  });
  if (!optRes.ok) {
    throw new Error(await parseErrorMessage(optRes, 'फिंगरप्रिंट नोंदणी सुरू करताना त्रुटी आली.'));
  }
  const opts = await optRes.json();

  let credential: PublicKeyCredential | null = null;
  try {
    credential = (await navigator.credentials.create({
      publicKey: {
        challenge: base64UrlToUint8Array(opts.challenge) as unknown as BufferSource,
        rp: {
          id: opts.rpId,
          name: opts.rpName || 'SmartBanking CBS'
        },
        user: {
          id: base64UrlToUint8Array(opts.userId) as unknown as BufferSource,
          name: opts.username,
          displayName: opts.displayName || opts.username
        },
        pubKeyCredParams: [
          { type: 'public-key', alg: -7 },   // ES256 (ECDSA P-256)
          { type: 'public-key', alg: -257 }  // RS256 (RSA)
        ],
        authenticatorSelection: {
          authenticatorAttachment: 'platform',
          userVerification: 'required',
          residentKey: 'preferred'
        },
        excludeCredentials: Array.isArray(opts.excludeCredentialIds)
          ? opts.excludeCredentialIds.map((id: string) => ({
              type: 'public-key' as const,
              id: base64UrlToUint8Array(id) as unknown as BufferSource
            }))
          : [],
        timeout: 60000,
        attestation: 'none'
      }
    })) as PublicKeyCredential | null;
  } catch (err: any) {
    if (err?.name === 'NotAllowedError') {
      throw new Error('फिंगरप्रिंट पडताळणी रद्द केली किंवा वेळ संपली.');
    }
    if (err?.name === 'InvalidStateError') {
      throw new Error('या डिव्हाइसचा फिंगरप्रिंट आधीच या खात्यासाठी नोंदवलेला आहे.');
    }
    throw new Error(err?.message || 'फिंगरप्रिंट सेन्सर उघडताना त्रुटी आली.');
  }

  if (!credential) {
    throw new Error('फिंगरप्रिंट क्रेडेन्शियल तयार झाले नाही.');
  }

  const response = credential.response as AuthenticatorAttestationResponse;
  const spkiBuffer = typeof response.getPublicKey === 'function' ? response.getPublicKey() : null;
  const authDataBuffer = typeof response.getAuthenticatorData === 'function' ? response.getAuthenticatorData() : null;
  const alg = typeof response.getPublicKeyAlgorithm === 'function' ? response.getPublicKeyAlgorithm() : -7;

  if (!spkiBuffer || !authDataBuffer) {
    throw new Error('कृपया अद्ययावत Chrome किंवा Edge ब्राउझर वापरा (WebAuthn SPKI सपोर्ट आवश्यक आहे).');
  }

  const verifyRes = await fetch('/api/Auth/biometric/register-verify', {
    method: 'POST',
    headers: buildAuthHeaders(),
    body: JSON.stringify({
      challenge: opts.challenge,
      credentialId: bufferToBase64Url(credential.rawId),
      clientDataJSON: bufferToBase64Url(response.clientDataJSON),
      authenticatorData: bufferToBase64Url(authDataBuffer),
      publicKeySpki: bufferToBase64Url(spkiBuffer),
      publicKeyAlgorithm: alg,
      deviceName: (deviceName || getDefaultDeviceName()).trim()
    })
  });

  if (!verifyRes.ok) {
    throw new Error(await parseErrorMessage(verifyRes, 'फिंगरप्रिंट नोंदणी सेव्ह करताना त्रुटी आली.'));
  }

  const verified = await verifyRes.json();
  return verified?.message || 'फिंगरप्रिंट यशस्वीरीत्या जोडले गेले!';
}

export async function loginWithFingerprint(params: {
  username: string;
  branchID: number;
  financialYearID: number;
  businessDate: string;
}): Promise<any> {
  if (!window.PublicKeyCredential || !navigator.credentials) {
    throw new Error('या ब्राउझरमध्ये फिंगरप्रिंट लॉगिन सपोर्ट उपलब्ध नाही.');
  }

  const optRes = await fetch('/api/Auth/biometric/login-options', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: params.username.trim() })
  });

  if (!optRes.ok) {
    throw new Error(await parseErrorMessage(optRes, 'या युजरसाठी फिंगरप्रिंट नोंदवलेले नाही.'));
  }
  const opts = await optRes.json();

  let assertion: PublicKeyCredential | null = null;
  try {
    assertion = (await navigator.credentials.get({
      publicKey: {
        challenge: base64UrlToUint8Array(opts.challenge) as unknown as BufferSource,
        rpId: opts.rpId,
        allowCredentials: Array.isArray(opts.allowCredentialIds)
          ? opts.allowCredentialIds.map((id: string) => ({
              type: 'public-key' as const,
              id: base64UrlToUint8Array(id) as unknown as BufferSource
            }))
          : [],
        userVerification: 'required',
        timeout: 60000
      }
    })) as PublicKeyCredential | null;
  } catch (err: any) {
    if (err?.name === 'NotAllowedError') {
      throw new Error('फिंगरप्रिंट पडताळणी रद्द केली किंवा वेळ संपली.');
    }
    throw new Error(err?.message || 'फिंगरप्रिंट पडताळणी अयशस्वी झाली.');
  }

  if (!assertion) {
    throw new Error('फिंगरप्रिंट पडताळणी पूर्ण झाली नाही.');
  }

  const response = assertion.response as AuthenticatorAssertionResponse;

  const verifyRes = await fetch('/api/Auth/biometric/login-verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      challenge: opts.challenge,
      credentialId: bufferToBase64Url(assertion.rawId),
      clientDataJSON: bufferToBase64Url(response.clientDataJSON),
      authenticatorData: bufferToBase64Url(response.authenticatorData),
      signature: bufferToBase64Url(response.signature),
      branchID: params.branchID,
      financialYearID: params.financialYearID,
      businessDate: params.businessDate
    })
  });

  if (!verifyRes.ok) {
    throw new Error(await parseErrorMessage(verifyRes, 'फिंगरप्रिंट लॉगिन अयशस्वी झाले.'));
  }

  return await verifyRes.json();
}
