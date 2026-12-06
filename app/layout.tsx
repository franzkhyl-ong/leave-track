import { GeistSans } from 'geist/font/sans';
import { type Metadata, type Viewport } from 'next';
import { connection } from 'next/server';
import { type ReactNode } from 'react';
import { BrowserErrorReporting } from '@/components/monitoring/browser-error-reporting';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'LeaveTrack', template: '%s · LeaveTrack' },
  description: 'Request leave, check your balance, and approve your team’s requests.',
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: 'hsl(210 33% 98%)' },
    { media: '(prefers-color-scheme: dark)', color: 'hsl(216 28% 8%)' },
  ],
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Render every page per request: a page built ahead of time can't carry the request's CSP
  // nonce, so the browser would block its scripts (TASK-029).
  await connection();
  return (
    <html lang="en" className={GeistSans.variable}>
      <body className="min-h-dvh">
        <BrowserErrorReporting />
        {children}
      </body>
    </html>
  );
}
