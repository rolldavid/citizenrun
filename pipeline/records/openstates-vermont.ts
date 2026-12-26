import { SafeUrlSchema } from '@citizenrun/shared';

const LEGISLATURE = 'legislature.vermont.gov';
const STATUS = /^https?:\/\/legislature\.vermont\.gov\/bill\/status(?:[/?#]|$)/i;
const TYPES = new Map([
  ['H', 'H'],
  ['S', 'S'],
  ['HR', 'H.R'],
  ['SR', 'S.R'],
  ['JRS', 'J.R.S'],
  ['PR', 'PR'],
]);

/** Computes the ending year of a Vermont regular biennium (`2025-2026` -> `2026`, `2027-2028` -> `2028`). */
function vermontEndYear(session: string | undefined): string | null {
  const match = /^(20\d[13579])-(20\d{2})$/.exec(session ?? '');
  if (!match?.[1] || !match[2]) return null;
  const first = Number(match[1]);
  const second = Number(match[2]);
  if (first < 2025 || second !== first + 1) return null;
  return match[2];
}

/**
 * Vermont's regular-biennium status pages use the ending year and a punctuated
 * identifier. Upgrade only the supplied status URL for this measure. The
 * listing, vote and detailed history endpoints cannot establish its identity.
 */
export function vermontBillSourceUrl(
  urls: readonly string[],
  officialHosts: readonly string[],
  bill: { state: string; session: string | undefined; identifier: string },
): string | null {
  const endYear = vermontEndYear(bill.session);
  if (bill.state !== 'VT' || !endYear || !officialHosts.includes(LEGISLATURE)) return null;
  const [, code, number] = /^([A-Z]+) ([1-9][0-9]{0,3})$/.exec(bill.identifier) ?? [];
  const prefix = TYPES.get(code ?? '');
  if (!prefix || !number) return null;
  const target = 'http://' + LEGISLATURE + '/bill/status/' + endYear + '/' + prefix + '.' + number;
  const raw = urls.find((url) => url === target);
  if (!raw || urls.some((url) => STATUS.test(url) && url !== raw)) return null;
  const secure = 'https:' + raw.slice('http:'.length);
  return SafeUrlSchema.safeParse(secure).success ? secure : null;
}
