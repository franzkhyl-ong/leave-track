import { GeistSans } from 'geist/font/sans';
import { type Metadata, type Viewport } from 'next';
import { connection } from 'next/server';
import { type ReactNode } from 'react';
import { BrowserErrorReporting } from '@/components/monitoring/browser-error-reporting';
import { getTheme, type Theme } from '@/lib/theme';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'LeaveTrack', template: '%s · LeaveTrack' },
  description: 'Request leave, check your balance, and approve your team’s requests.',
  robots: { index: false, follow: false },
};

/** The browser's address-bar colour: the canvas of the chosen theme (TASK-034). */
const THEME_COLOR = { light: '#fafafa', dark: '#000f1e' } as const;

function themeColor(theme: Theme): Viewport['themeColor'] {
  if (theme !== 'system') return THEME_COLOR[theme];
  return [
    { media: '(prefers-color-scheme: light)', color: THEME_COLOR.light },
    { media: '(prefers-color-scheme: dark)', color: THEME_COLOR.dark },
  ];
}

export async function generateViewport(): Promise<Viewport> {
  return {
    width: 'device-width',
    initialScale: 1,
    viewportFit: 'cover',
    themeColor: themeColor(await getTheme()),
  };
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Render every page per request: a page built ahead of time can't carry the request's CSP
  // nonce, so the browser would block its scripts (TASK-029).
  await connection();
  // Rendered from the lt_theme cookie, so the first paint is already in the chosen theme with no
  // script (TASK-034). A Server Action that changes the cookie re-renders this layout.
  const theme = await getTheme();
  return (
    <html lang="en" className={GeistSans.variable} data-theme={theme}>
      <body className="min-h-dvh">
        <BrowserErrorReporting />
        {children}
      </body>
    </html>
  );
}
