// Screen failures (retest of 6 Dec 2026, step 3): a screen file that could not be fetched is a signal problem; any other
// failure is a fault in Prima, reported to IT support with the error's first line only.
export function screenFailureKind(error: unknown): 'network' | 'fault' {
  const m = error instanceof Error ? `${error.name} ${error.message}` : String(error);
  return /dynamically imported module|Importing a module script failed|Loading (CSS )?chunk|ChunkLoadError|Failed to fetch/i.test(m)
    ? 'network'
    : 'fault';
}
/** The error's first line, with long numbers taken out (never a person's IC or account number in a report). */
export function screenFailureLine(error: unknown): string {
  const raw = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  return raw
    .split('\n')[0]
    .replace(/\d{6,}/g, '#')
    .slice(0, 300);
}
