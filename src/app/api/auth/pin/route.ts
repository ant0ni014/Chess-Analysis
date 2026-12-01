import { NextResponse, type NextRequest } from 'next/server';
import {
  PIN_COOKIE_NAME,
  createSessionToken,
  isPinProtectionEnabled,
  verifyPinInput,
  verifySessionToken,
} from '@/lib/auth';

export async function GET(request: NextRequest) {
  const enabled = isPinProtectionEnabled();
  const token = request.cookies.get(PIN_COOKIE_NAME)?.value;
  const authenticated = enabled ? await verifySessionToken(token) : true;
  return NextResponse.json({ enabled, authenticated });
}

export async function POST(request: NextRequest) {
  if (!isPinProtectionEnabled()) {
    return NextResponse.json({ ok: true, enabled: false });
  }

  let body: { pin?: string };
  try {
    body = (await request.json()) as { pin?: string };
  } catch {
    return NextResponse.json({ error: 'Ungültige Anfrage.' }, { status: 400 });
  }

  const pin = typeof body.pin === 'string' ? body.pin.trim() : '';
  if (!pin || !verifyPinInput(pin)) {
    return NextResponse.json({ error: 'Falsche PIN.' }, { status: 401 });
  }

  const token = await createSessionToken();
  const response = NextResponse.json({ ok: true });
  response.cookies.set(PIN_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 60 * 60 * 24 * 30, // 30 days
  });
  return response;
}

export async function DELETE() {
  const response = NextResponse.json({ ok: true });
  response.cookies.set(PIN_COOKIE_NAME, '', {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 0,
  });
  return response;
}
