import { timingSafeEqual } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';

/**
 * In production the site sits behind CloudFront, which adds a secret `x-origin-verify`
 * header to every request it forwards (services/web/template.yaml). Requests that reach
 * the Lambda function URL directly don't have it and get a 403, so the `x-viewer-ip`
 * header that rate limits rely on can only come from CloudFront. Without
 * ORIGIN_VERIFY_SECRET (local dev, tests) every request passes.
 */
export const config = {
  runtime: 'nodejs',
  matcher: ['/((?!_next/static/).*)'],
};

function sameSecret(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function middleware(req: NextRequest) {
  // `||`: an empty value means unset.
  const secret = process.env.ORIGIN_VERIFY_SECRET || '';
  if (!secret || sameSecret(req.headers.get('x-origin-verify') ?? '', secret)) {
    return NextResponse.next();
  }
  return NextResponse.json(
    { error: { code: 'forbidden', message: 'Open TechPulse through its public address.' } },
    { status: 403 },
  );
}
