// L-money-links: the agency a state scope's summary and links name, read from the source credits
// whose dataset URL is on the scope's official hosts. No table stores an agency's name.
import { hostMatches } from '../record/source-hosts.ts';

export type SourceCredit = { name: string; url: string | null };

function hostOf(url: string): string | null {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === '' ? null : host;
  } catch {
    return null;
  }
}

/** The publisher whose dataset URL is on the scope's official hosts, or null when none or two different publishers match. */
export function stateAgencyName(
  officialHosts: readonly string[],
  credits: readonly SourceCredit[],
): string | null {
  const names = new Set<string>();
  for (const credit of credits) {
    const host = credit.url === null ? null : hostOf(credit.url);
    if (host !== null && hostMatches(host, officialHosts)) {
      names.add(credit.name);
    }
  }
  if (names.size !== 1) {
    return null;
  }
  const [only] = names;
  return only ?? null;
}
