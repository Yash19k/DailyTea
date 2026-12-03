'use client';

import { createContext, useContext } from 'react';

export type ShareLinkTarget = 'original' | 'story';

export interface SiteConfig {
  /** Which link "Copy link" and the share message use: SHARE_LINK_TARGET. */
  shareLinkTarget: ShareLinkTarget;
  /** SITE_URL without a trailing slash (links to our story pages). */
  siteUrl: string;
}

export const SiteConfigContext = createContext<SiteConfig>({
  shareLinkTarget: 'original',
  siteUrl: '',
});

export const useSiteConfig = (): SiteConfig => useContext(SiteConfigContext);
