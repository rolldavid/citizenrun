import type { ShareSource } from '@citizenrun/shared';
import { httpsOrNull } from '../funding/figures.ts';

/** What a card says of where its fact was read; null where the page and the day are both not known. */
export function shareSourceOf(
  proof: {
    sourceUrl: string | null;
    checkedAt: string | null;
    confidence?: ShareSource['confidence'];
  } | null,
): ShareSource | null {
  const url = httpsOrNull(proof?.sourceUrl);
  const checkedAt = proof?.checkedAt ?? null;
  return url === null && checkedAt === null
    ? null
    : {
        url,
        domain: url === null ? null : new URL(url).hostname.replace(/^www\./, ''),
        checkedAt,
        confidence: proof?.confidence ?? null,
      };
}
