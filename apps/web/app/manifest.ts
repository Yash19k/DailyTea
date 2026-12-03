import type { MetadataRoute } from 'next';

/** Web app manifest (SPEC §11.6): installable, standalone, dark like the site. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'TechPulse · AI & tech news radar',
    short_name: 'TechPulse',
    description:
      'The AI and tech stories worth sharing today: duplicates merged, ranked by how hot they are.',
    start_url: '/?source=pwa',
    scope: '/',
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#0a0a0b',
    theme_color: '#0a0a0b',
    categories: ['news', 'technology'],
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    shortcuts: [
      { name: "Today's digest", url: '/digest/today' },
      { name: 'Trend radar', url: '/trends' },
      { name: 'Weekly quiz', url: '/quiz' },
    ],
  };
}
