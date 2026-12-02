/** Guards for scripts that destroy data: they only ever run against a local database. */
export function databaseHost(url: string | undefined): string {
  try {
    return new URL(url ?? '').hostname;
  } catch {
    return '';
  }
}

export function assertLocalDatabase(url: string | undefined, action: string): void {
  const host = databaseHost(url);
  if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(host)) {
    console.error(`Refusing to ${action} on non-local database host "${host || '(unset)'}".`);
    process.exit(1);
  }
}
