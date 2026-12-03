import { getEnv } from '@techpulse/core/env';
import { getFeedMeta } from '@techpulse/core/feed';
import { getLogger } from '@techpulse/core/util';
import type { Metadata, Viewport } from 'next';
import { Geist, Geist_Mono } from 'next/font/google';
import type { ReactNode } from 'react';
import { KeyboardShortcuts } from '@/components/keyboard-shortcuts';
import { Providers } from '@/components/providers';
import { SiteFooter, SiteHeader } from '@/components/site-header';
import { requestTime, siteUrl } from '@/lib/server';
import './globals.css';

const sans = Geist({ subsets: ['latin'], variable: '--font-geist-sans', display: 'swap' });
// Only numbers and timestamps use the mono face: don't make it compete with the body font.
const mono = Geist_Mono({
  subsets: ['latin'],
  variable: '--font-geist-mono',
  display: 'swap',
  preload: false,
});

// Every page reads the database at request time.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  metadataBase: new URL(process.env.SITE_URL || 'http://localhost:3000'),
  title: { default: 'TechPulse · AI & tech news radar', template: '%s · TechPulse' },
  description:
    'The AI and tech stories worth sharing today: duplicates merged, ranked by how hot they are, with the reasons shown.',
  applicationName: 'TechPulse',
  openGraph: { siteName: 'TechPulse', type: 'website' },
};

export const viewport: Viewport = {
  themeColor: '#0a0a0b',
  colorScheme: 'dark light',
};

async function lastUpdate(): Promise<string | null> {
  try {
    return (await getFeedMeta()).updatedAt;
  } catch (err) {
    // The page itself reports database trouble; the header just leaves the time out.
    getLogger('web.layout').warn({ err }, 'feed meta unavailable');
    return null;
  }
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  const updatedAt = await lastUpdate();
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`} suppressHydrationWarning>
      <body className="flex min-h-dvh flex-col bg-bg font-sans text-fg antialiased">
        <Providers
          renderedAt={requestTime()}
          shareLinkTarget={getEnv().SHARE_LINK_TARGET}
          siteUrl={siteUrl()}
          vapidPublicKey={getEnv().VAPID_PUBLIC_KEY ?? null}
        >
          <a
            href="#main"
            className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-md focus:bg-accent focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-accent-fg"
          >
            Skip to content
          </a>
          <SiteHeader updatedAt={updatedAt} />
          <main id="main" className="mx-auto w-full max-w-4xl flex-1 px-4 pb-16">
            {children}
          </main>
          <SiteFooter />
          <KeyboardShortcuts />
        </Providers>
      </body>
    </html>
  );
}
