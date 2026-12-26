import { SafeUrlSchema } from '@citizenrun/shared';

type Measure = { state: string; session: string | undefined; identifier: string };

const MISSISSIPPI = 'billstatus.ls.state.ms.us';
const MS_HISTORY = /^https?:\/\/billstatus\.ls\.state\.ms\.us\/[^/]+\/pdf\/history\//i;
const NEW_MEXICO = 'www.nmlegis.gov';
const NM_HISTORY = /^https?:\/\/www\.nmlegis\.gov\/Legislation\/Legislation(?:[/?#]|$)/i;

/** Only change the scheme. Never synthesize a missing link or choose between conflicting histories. */
function historyUrl(urls: readonly string[], page: RegExp, target: string): string | null {
  const raw = urls.find((url) => url === target);
  if (!raw || urls.some((url) => page.test(url) && url !== raw)) return null;
  const secure = 'https:' + raw.slice('http:'.length);
  return SafeUrlSchema.safeParse(secure).success ? secure : null;
}

/**
 * Mississippi publishes styled XML histories by session and zero-padded
 * measure number. An author index or a particular print is not a history.
 */
export function mississippiBillSourceUrl(
  urls: readonly string[],
  officialHosts: readonly string[],
  bill: Measure,
): string | null {
  if (bill.state !== 'MS' || !officialHosts.includes(MISSISSIPPI)) return null;
  const { session, identifier } = bill;
  if (!session) return null;
  const sessionMatch = /^(20\d{2})(1E)?$/.exec(session);
  if (!sessionMatch?.[1] || Number(sessionMatch[1]) < 2025) return null;
  const isSpecial = sessionMatch[2] === '1E';
  const [, code, number] = /^(HB|SB|HC|SC|JR|SN|SR) ([1-9][0-9]{0,3})$/.exec(identifier) ?? [];
  if (!code || !number) return null;
  if (isSpecial && !['HB', 'SB', 'SR'].includes(code)) return null;
  const id = code + number.padStart(4, '0');
  return historyUrl(
    urls,
    MS_HISTORY,
    `http://${MISSISSIPPI}/${session}/pdf/history/${code}/${id}.xml`,
  );
}

/** New Mexico splits the chamber from the bill, memorial or joint measure code. */
export function newMexicoBillSourceUrl(
  urls: readonly string[],
  officialHosts: readonly string[],
  bill: Measure,
): string | null {
  const { session } = bill;
  if (
    bill.state !== 'NM' ||
    !session ||
    !/^20\d{2}$/.test(session) ||
    Number(session) < 2025 ||
    !officialHosts.includes(NEW_MEXICO)
  )
    return null;
  const [, chamber, type, number] =
    /^([HS])(B|M|JM|JR) ([1-9][0-9]{0,3})$/.exec(bill.identifier) ?? [];
  if (!chamber || !type || !number) return null;
  const shortYear = session.slice(2);
  return historyUrl(
    urls,
    NM_HISTORY,
    `http://${NEW_MEXICO}/Legislation/Legislation?chamber=${chamber}&legType=${type}&legNo=${number}&year=${shortYear}`,
  );
}
