'use client';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from 'next-themes';
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

export type ShareLinkTarget = 'original' | 'story';

interface SiteConfig {
  /** Which link "Copy link" (and later the share button) uses: SHARE_LINK_TARGET. */
  shareLinkTarget: ShareLinkTarget;
}

const SiteConfigContext = createContext<SiteConfig>({ shareLinkTarget: 'original' });
export const useSiteConfig = (): SiteConfig => useContext(SiteConfigContext);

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
  children,
}: {
  renderedAt: number;
  shareLinkTarget: ShareLinkTarget;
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
  const config = useMemo(() => ({ shareLinkTarget }), [shareLinkTarget]);
  return (
    <ThemeProvider
      attribute="class"
      defaultTheme="dark"
      enableSystem={false}
      disableTransitionOnChange
    >
      <QueryClientProvider client={queryClient}>
        <SiteConfigContext.Provider value={config}>
          <NowProvider renderedAt={renderedAt}>{children}</NowProvider>
        </SiteConfigContext.Provider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}
