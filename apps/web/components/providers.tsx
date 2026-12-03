'use client';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from 'next-themes';
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { ShareFlowProvider } from './share-flow';
import { SiteConfigContext, type ShareLinkTarget } from './site-config';

/**
 * "Now" for relative times. It starts at the server's render time, so the server HTML and
 * the first client render agree, then follows the clock once a minute.
 */
const NowContext = createContext<number>(0);
export const useNow = (): number => useContext(NowContext);

function NowProvider({ renderedAt, children }: { renderedAt: number; children: ReactNode }) {
  const [now, setNow] = useState(renderedAt);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const timer = setInterval(tick, 60_000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, []);
  return <NowContext.Provider value={now}>{children}</NowContext.Provider>;
}

export function Providers({
  renderedAt,
  shareLinkTarget,
  siteUrl,
  vapidPublicKey,
  children,
}: {
  renderedAt: number;
  shareLinkTarget: ShareLinkTarget;
  siteUrl: string;
  vapidPublicKey: string | null;
  children: ReactNode;
}) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { staleTime: 60_000, refetchOnWindowFocus: false, retry: 1 },
        },
      }),
  );
  const config = useMemo(
    () => ({ shareLinkTarget, siteUrl, vapidPublicKey }),
    [shareLinkTarget, siteUrl, vapidPublicKey],
  );
  // Parent effects run after their children's: once this is set, every handler (and the
  // keyboard shortcuts) is attached. End-to-end tests wait for it.
  useEffect(() => {
    document.documentElement.dataset.hydrated = 'true';
  }, []);
  return (
    <ThemeProvider
      attribute="class"
      defaultTheme="dark"
      enableSystem={false}
      disableTransitionOnChange
    >
      <QueryClientProvider client={queryClient}>
        <SiteConfigContext.Provider value={config}>
          <NowProvider renderedAt={renderedAt}>
            <ShareFlowProvider>{children}</ShareFlowProvider>
          </NowProvider>
        </SiteConfigContext.Provider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}
