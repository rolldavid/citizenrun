import { SafeUrlSchema } from '@citizenrun/shared';

const LEGISLATURE = 'mgaleg.maryland.gov';

/**
 * Maryland publishes the same bill detail path over HTTPS. Only upgrade a
 * supplied HTTP link for the exact chamber, bill number and regular session.
 * The August 2026 special session's HB 2100 and HB 2101 were also filed under
 * the regular session, where neither bill has a detail page.
 */
export function marylandBillSourceUrl(
  urls: readonly string[],
  officialHosts: readonly string[],
  bill: { state: string; session: string | undefined; identifier: string },
): string | null {
  if (bill.state !== 'MD' || !officialHosts.includes(LEGISLATURE)) return null;
  if (bill.session !== '2024' && bill.session !== '2025' && bill.session !== '2026') return null;
  const match = /^(HB|SB) ([1-9][0-9]{0,3})$/.exec(bill.identifier);
  if (!match?.[1] || !match[2]) return null;
  if (bill.session === '2026' && (bill.identifier === 'HB 2100' || bill.identifier === 'HB 2101'))
    return null;
  const id = match[1].toLowerCase() + match[2].padStart(4, '0');
  const target =
    'http://' +
    LEGISLATURE +
    '/mgawebsite/Legislation/Details/' +
    id +
    '?ys=' +
    bill.session +
    'RS';
  const raw = urls.find((url) => url === target);
  if (raw === undefined) return null;
  const secure = 'https:' + raw.slice('http:'.length);
  return SafeUrlSchema.safeParse(secure).success ? secure : null;
}
