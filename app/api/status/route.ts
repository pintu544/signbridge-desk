import { NextResponse } from 'next/server';

// Lets the UI show demo mode up front instead of only after the visitor has
// granted camera access. Reveals only whether a key is configured.
export function GET() {
  return NextResponse.json({ configured: Boolean(process.env.SIGN_SPEAK_API_KEY) });
}
