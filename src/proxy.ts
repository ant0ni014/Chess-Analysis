import { NextResponse, type NextRequest } from 'next/server';
import {
  PIN_COOKIE_NAME,
  isPinProtectionEnabled,
  verifySessionToken,
} from '@/lib/auth';

const PUBLIC_FILE_PREFIXES = [
  '/_next',
  '/stockfish',
  '/pieces',
  '/sounds',
  '/icons',
  '/manifest.json',
  '/coach.svg',
  '/logo.png',
  '/favicon.ico',
];

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  if (PUBLIC_FILE_PREFIXES.some((prefix) => pathname.startsWith(prefix))) {
    return NextResponse.next();
  }

  // Always allow the PIN auth API itself
  if (pathname === '/api/auth/pin') {
    return NextResponse.next();
  }

  // If PIN protection is disabled (no APP_PIN set or bypassed in dev),
  // redirect /pin straight back to home and allow all routes.
  if (!isPinProtectionEnabled()) {
    if (pathname === '/pin') {
      return NextResponse.redirect(new URL('/', request.url));
    }
    return NextResponse.next();
  }

  const token = request.cookies.get(PIN_COOKIE_NAME)?.value;
  const isAuthed = await verifySessionToken(token);

  if (pathname === '/pin') {
    if (isAuthed) {
      return NextResponse.redirect(new URL('/', request.url));
    }
    return NextResponse.next();
  }

  if (isAuthed) {
    return NextResponse.next();
  }

  // Protect all API routes with strict 401
  if (pathname.startsWith('/api/')) {
    return NextResponse.json(
      { error: 'PIN-Authentifizierung erforderlich.' },
      { status: 401 }
    );
  }

  const pinUrl = new URL('/pin', request.url);
  if (pathname !== '/') {
    pinUrl.searchParams.set('next', `${pathname}${search}`);
  }
  return NextResponse.redirect(pinUrl);
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
