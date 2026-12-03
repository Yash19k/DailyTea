'use client';

/**
 * Shown only when the root layout itself fails (error.tsx covers every page below it). It
 * replaces the layout, so it brings its own <html> and inline styles (dark theme colours).
 */
export default function GlobalError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          minHeight: '100vh',
          display: 'grid',
          placeItems: 'center',
          background: '#0a0a0b',
          color: '#ededef',
          fontFamily: 'system-ui, -apple-system, "Segoe UI", sans-serif',
        }}
      >
        <div role="alert" style={{ maxWidth: 420, padding: 24, textAlign: 'center' }}>
          <h1 style={{ margin: 0, fontSize: 20 }}>TechPulse couldn’t load</h1>
          <p style={{ margin: '8px 0 20px', color: '#a0a0ab', fontSize: 14, lineHeight: 1.5 }}>
            Something went wrong on our side. Try again in a few seconds.
          </p>
          <button
            type="button"
            onClick={reset}
            style={{
              minHeight: 36,
              padding: '0 16px',
              border: 0,
              borderRadius: 6,
              background: '#ff7a1a',
              color: '#0a0a0b',
              fontSize: 14,
              fontWeight: 500,
              cursor: 'pointer',
            }}
          >
            Try again
          </button>
        </div>
      </body>
    </html>
  );
}
