/** Tiny fixed-width table printer for script reports. */
export function printTable(
  headers: string[],
  rows: Array<Array<string | number>>,
  maxWidth = 60,
): void {
  const cells = rows.map((r) => r.map((c) => String(c)));
  const widths = headers.map((h, i) =>
    Math.min(maxWidth, Math.max(h.length, ...cells.map((r) => (r[i] ?? '').length))),
  );
  const fit = (s: string, w: number) => (s.length > w ? `${s.slice(0, w - 1)}…` : s.padEnd(w));
  console.log(headers.map((h, i) => fit(h, widths[i]!)).join('  '));
  console.log(widths.map((w) => '─'.repeat(w)).join('  '));
  for (const r of cells) console.log(r.map((c, i) => fit(c, widths[i]!)).join('  '));
}

export function argValue(name: string): string | undefined {
  const idx = process.argv.indexOf(`--${name}`);
  if (idx >= 0) return process.argv[idx + 1];
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq?.split('=').slice(1).join('=');
}

export const hasFlag = (name: string) => process.argv.includes(`--${name}`);
