import { getDigest } from '@techpulse/core/digest';
import { formatDigestDate, type DigestView } from '@techpulse/core/shared';
import { getLogger } from '@techpulse/core/util';
import { ImageResponse } from 'next/og';

/**
 * The digest's link preview (SPEC §8.2): WhatsApp previews the first URL of the digest
 * message, which is this page, so the image lists the five headlines.
 */

export const alt = 'TechPulse daily digest: the Top 5 AI and tech stories';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

const clip = (text: string, max: number) =>
  text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;

export default async function Image({ params }: { params: Promise<{ date: string }> }) {
  const { date } = await params;
  let digest: DigestView | null = null;
  try {
    digest = await getDigest(date);
  } catch (err) {
    getLogger('web.og').warn({ err, date }, 'digest image without a digest');
  }
  const heading = digest ? `Top 5 for ${formatDigestDate(digest.date)}` : 'Daily digest';
  const items = digest?.items.slice(0, 5) ?? [];

  return new ImageResponse(
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        width: '100%',
        height: '100%',
        padding: '52px 64px',
        background: '#0a0a0b',
        color: '#ededef',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'baseline', fontSize: 30 }}>
        <span style={{ color: '#ff8a33', fontWeight: 700 }}>TechPulse</span>
        <span style={{ color: '#a0a0ab', marginLeft: 14 }}>· {heading}</span>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', marginTop: 30 }}>
        {items.length === 0 ? (
          <div style={{ display: 'flex', fontSize: 40, color: '#a0a0ab' }}>
            The AI & tech stories worth sharing today
          </div>
        ) : (
          items.map((item, i) => (
            <div key={item.clusterId} style={{ display: 'flex', marginBottom: 20 }}>
              <div
                style={{
                  display: 'flex',
                  width: 48,
                  fontSize: 34,
                  fontWeight: 700,
                  color: '#ff7a1a',
                }}
              >
                {i + 1}
              </div>
              <div style={{ display: 'flex', flex: 1, fontSize: 32, lineHeight: 1.25 }}>
                {clip(item.title, 66)}
              </div>
            </div>
          ))
        )}
      </div>
      <div style={{ display: 'flex', marginTop: 'auto', fontSize: 22, color: '#a0a0ab' }}>
        Tap to read the summaries · duplicates merged · ranked by how hot they are
      </div>
    </div>,
    size,
  );
}
