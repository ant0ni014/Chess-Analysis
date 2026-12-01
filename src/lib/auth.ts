export const PIN_COOKIE_NAME = 'chess_review_session';

/**
 * PIN protection is active ONLY when APP_PIN is configured (non-empty)
 * AND not explicitly bypassed in local development.
 *
 * - Empty APP_PIN -> zero-friction direct entry into the app.
 * - Non-empty APP_PIN on Vercel -> protects UI + all /api/* routes with an HttpOnly cookie.
 */
export function isPinProtectionEnabled(): boolean {
  const pin = (process.env.APP_PIN ?? '').trim();
  if (!pin) return false;

  const isDev = process.env.NODE_ENV === 'development';
  const disableInDev = (process.env.DISABLE_PIN_IN_DEV ?? 'true').toLowerCase() !== 'false';
  if (isDev && disableInDev) {
    return false;
  }
  return true;
}

function getSigningSecret(): string {
  const secret = (process.env.AUTH_COOKIE_SECRET ?? '').trim();
  if (secret) return secret;
  const pin = (process.env.APP_PIN ?? '').trim();
  return `chess-review-v1:${pin}:hmac-key`;
}

async function hmacHex(message: string, secret: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function timingSafeEqualString(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function createSessionToken(): Promise<string> {
  const issuedAt = Date.now().toString(36);
  const payload = `ok.${issuedAt}`;
  const signature = await hmacHex(payload, getSigningSecret());
  return `${payload}.${signature}`;
}

export async function verifySessionToken(token: string | undefined | null): Promise<boolean> {
  if (!isPinProtectionEnabled()) return true;
  if (!token) return false;

  const parts = token.split('.');
  if (parts.length !== 3) return false;
  const [prefix, issuedAt, signature] = parts;
  if (prefix !== 'ok' || !issuedAt || !signature) return false;

  const expected = await hmacHex(`${prefix}.${issuedAt}`, getSigningSecret());
  return timingSafeEqualString(signature, expected);
}

export function verifyPinInput(pinInput: string): boolean {
  const configuredPin = (process.env.APP_PIN ?? '').trim();
  if (!configuredPin) return true;
  return timingSafeEqualString(pinInput.trim(), configuredPin);
}
