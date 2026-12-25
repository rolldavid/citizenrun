// CivicPlus RSS Calendar meetings reader (`RSSFeed.aspx?ModID=58&CID=All-calendar.xml`).
// Parses `calendarEvent:EventDates`, `calendarEvent:EventTimes`, and `calendarEvent:Location`,
// filtering strictly for governing-body meetings while excluding advisory, planning, zoning,
// parks, and historic boards.
import { load } from 'cheerio';
import { looksPersonal } from '@citizenrun/shared';
import { words } from './state-local-rosters/types.ts';

export const SOURCE_IDS = ['civicplus-meetings'] as const;

export type CivicPlusMeetingEvent = {
  readonly title: string;
  readonly eventDates: string;
  readonly isoDate: string | null;
  readonly eventTimes: string | null;
  readonly location: string | null;
  readonly link: string | null;
  readonly cancelled: boolean;
};

const ADVISORY_BOARD_RE =
  /\b(?:planning|zoning|appeals?|adjustment|historic(?:al)?|preservation|parks?|recreation|library|housing|advisory|arts?|beautification|tree|sustainability|ethics|human\s+relations|youth|senior|aging|tourism|economic\s+development|redevelopment|airport|cemetery|architectural|design\s+review|charter\s+review|civil\s+service|traffic|parking|pension|retirement|code\s+enforcement)\b/iu;

const GOVERNING_BODY_MEETING_RE =
  /\b(?:(?:city|town|village|borough|township|county|common|municipal|metro(?:politan)?|parish)\s+(?:council|commission|board|legislature)|board\s+of\s+(?:supervisors|commissioners|trustees|alder(?:m[ae]n|persons?)|select(?:m[ae]n|persons?)|education|directors)|select\s?board|fiscal\s+court|commissioners'?\s+court|police\s+jury|quorum\s+court|township\s+committee|council\s+(?:meeting|work\s*session|workshop|regular|special)|board\s+(?:meeting|work\s*session|workshop))\b/iu;

const CANCELLED_RE = /\bcancell?ed\b/iu;

const MONTHS: Readonly<Record<string, string>> = Object.freeze({
  jan: '01',
  feb: '02',
  mar: '03',
  apr: '04',
  may: '05',
  jun: '06',
  jul: '07',
  aug: '08',
  sep: '09',
  oct: '10',
  nov: '11',
  dec: '12',
});

/** Builds the canonical CivicPlus all-calendar RSS feed URL for a host. */
export function civicplusCalendarFeedUrl(hostOrUrl: string): string {
  const trimmed = hostOrUrl.trim();
  const parsed = /^https?:\/\//i.test(trimmed) ? new URL(trimmed) : new URL(`https://${trimmed}`);
  const host = parsed.hostname.toLowerCase().replace(/\.+$/u, '');
  if (host === '' || !host.includes('.')) {
    throw new Error(`Invalid CivicPlus host: ${hostOrUrl}`);
  }
  return `https://${host}/RSSFeed.aspx?ModID=58&CID=All-calendar.xml`;
}

function parseFirstIsoDate(raw: string): string | null {
  const clean = words(raw);
  const iso = /\b(20\d{2})-(\d{2})-(\d{2})\b/.exec(clean);
  if (iso?.[1] !== undefined && iso[2] !== undefined && iso[3] !== undefined) {
    return `${iso[1]}-${iso[2]}-${iso[3]}`;
  }

  const named =
    /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+(\d{1,2}),?\s+(20\d{2})\b/i.exec(
      clean,
    );
  if (named?.[1] !== undefined && named[2] !== undefined && named[3] !== undefined) {
    const month = MONTHS[named[1].slice(0, 3).toLowerCase()];
    if (month !== undefined) {
      return `${named[3]}-${month}-${String(Number(named[2])).padStart(2, '0')}`;
    }
  }

  const slash = /\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/.exec(clean);
  if (slash?.[1] !== undefined && slash[2] !== undefined && slash[3] !== undefined) {
    return `${slash[3]}-${String(Number(slash[1])).padStart(2, '0')}-${String(Number(slash[2])).padStart(2, '0')}`;
  }

  return null;
}

function matchesBodyFilter(title: string, expectedBodyName?: string | null): boolean {
  if (ADVISORY_BOARD_RE.test(title)) return false;
  if (expectedBodyName && expectedBodyName.trim() !== '') {
    const cleanBody = expectedBodyName.trim().toLowerCase();
    if (title.toLowerCase().includes(cleanBody)) return true;
  }
  return GOVERNING_BODY_MEETING_RE.test(title);
}

/**
 * Parses a CivicPlus Calendar RSS XML document and returns upcoming governing-body meetings.
 * Drops advisory boards, cancelled meetings (when `dropCancelled` is true, the default), and
 * contact-like strings from location fields.
 */
export function parseCivicPlusCalendarRss(
  xml: string,
  opts: {
    readonly bodyName?: string | null;
    readonly dropCancelled?: boolean;
  } = {},
): readonly CivicPlusMeetingEvent[] {
  if (xml.trim() === '') return [];
  const $ = load(xml, { xmlMode: true });
  const dropCancelled = opts.dropCancelled ?? true;
  const out: CivicPlusMeetingEvent[] = [];
  const seen = new Set<string>();

  $('item').each((_, el) => {
    const $item = $(el);
    const title = words($item.find('title').first().text());
    if (title === '' || !matchesBodyFilter(title, opts.bodyName)) return;

    const cancelled = CANCELLED_RE.test(title);
    if (dropCancelled && cancelled) return;

    const eventDates = words($item.find('calendarEvent\\:EventDates, EventDates').first().text());
    if (eventDates === '') return;

    const eventTimes =
      words($item.find('calendarEvent\\:EventTimes, EventTimes').first().text()) || null;
    const rawLocation = words($item.find('calendarEvent\\:Location, Location').first().text());
    const location = rawLocation !== '' && !looksPersonal(rawLocation) ? rawLocation : null;
    const rawLink = $item.find('link').first().text().trim();
    const link = /^https?:\/\//i.test(rawLink) ? rawLink.replace(/^http:\/\//i, 'https://') : null;

    const isoDate = parseFirstIsoDate(eventDates);
    const key = `${isoDate ?? eventDates}|${title.toLowerCase()}|${(eventTimes ?? '').toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);

    out.push({
      title,
      eventDates,
      isoDate,
      eventTimes,
      location,
      link,
      cancelled,
    });
  });

  return out;
}
