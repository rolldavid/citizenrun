import { parseSafeUrl, SOURCE_URL_MAX } from '@citizenrun/shared';

/** The top-level names only a public body in the United States can hold, or its own state uses. */
const OFFICIAL_ENDINGS = ['.gov', '.mil', '.us'] as const;

/**
 * The address of the official rule or instructions of a fact, where the page it was read on is a
 * public body's own. Null for any other page, so that the information link beside a fact always
 * opens an official text (D-1175).
 */
export function officialRuleUrl(url: string | null | undefined): string | null {
  const safe = url === null || url === undefined ? null : parseSafeUrl(url, SOURCE_URL_MAX);
  if (safe === null) {
    return null;
  }
  const { hostname, protocol } = new URL(safe.url);
  return protocol === 'https:' && OFFICIAL_ENDINGS.some((ending) => hostname.endsWith(ending))
    ? safe.url
    : null;
}
