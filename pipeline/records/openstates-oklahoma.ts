import { SafeUrlSchema } from '@citizenrun/shared';

const LEGISLATURE = 'www.oklegislature.gov';
const BILL_PAGE = /^https?:\/\/www\.oklegislature\.gov\/BillInfo\.aspx(?:[?#]|$)/i;

/** Computes Oklahoma's annual regular session code from the four-digit session year (`2024` -> `2400`, `2027` -> `2700`). */
function oklahomaSessionCode(session: string | undefined): string | null {
  if (session === undefined || !/^20\d{2}$/.test(session) || Number(session) < 2024) return null;
  return session.slice(2) + '00';
}

/**
 * Oklahoma's BillInfo pages distinguish annual sessions even when a bill
 * carries over. Require the exact supplied link for the recorded year.
 * Never substitute the other year of the biennium or infer a missing link.
 */
export function oklahomaBillSourceUrl(
  urls: readonly string[],
  officialHosts: readonly string[],
  bill: { state: string; session: string | undefined; identifier: string },
): string | null {
  if (bill.state !== 'OK' || !officialHosts.includes(LEGISLATURE)) return null;
  const session = oklahomaSessionCode(bill.session);
  if (!session || !/^(?:HB [1-9][0-9]{3}|SB [1-9][0-9]{0,3})$/.test(bill.identifier)) return null;
  const id = bill.identifier.replace(' ', '');
  const target = 'http://' + LEGISLATURE + '/BillInfo.aspx?Bill=' + id + '&session=' + session;
  const raw = urls.find((url) => url === target);
  if (raw === undefined || urls.some((url) => BILL_PAGE.test(url) && url !== raw)) return null;
  const secure = 'https:' + raw.slice('http:'.length);
  return SafeUrlSchema.safeParse(secure).success ? secure : null;
}
