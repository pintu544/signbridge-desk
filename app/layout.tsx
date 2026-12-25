import type { Metadata } from 'next';
import './globals.css';
export const metadata: Metadata = { title: 'SignBridge Desk', description: 'Two-way service-counter communication for Deaf visitors and staff: consent-gated live sign captions, signing-avatar replies, and a browser-only transcript with SRT/VTT/TXT export.', openGraph: { title: 'SignBridge Desk', description: 'Every side of the conversation — signing, speech, and clear replies at the counter.', type: 'website' } };
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) { return <html lang="en"><body>{children}</body></html>; }
