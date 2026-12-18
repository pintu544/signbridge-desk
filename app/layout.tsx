import type { Metadata } from 'next';
import './globals.css';
export const metadata: Metadata = { title: 'SignBridge Desk', description: 'A two-way conversation space for service counters.' };
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) { return <html lang="en"><body>{children}</body></html>; }
