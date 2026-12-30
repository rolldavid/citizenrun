// Missouri County University Extension Council January election notice reader (RSMo 262.550-262.620).
//
// Each Missouri county establishes an extension council whose elected members serve staggered
// two-year terms voted in January (typically between 4 and 29 January). Only elected district
// members count — appointed representatives from farm groups, municipalities, and the county
// commission are excluded. District and seat counts are taken strictly from each county's notice
// and left null whenever the notice omits them.
import { load } from 'cheerio';
import { z } from 'zod';
import { looksPersonal, nameKey } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  fetchBody,
  hasUnsafeComma,
  holderName,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['mo-extension-councils'] as const;

export const MO_EXTENSION_BASE_URL = 'https://extension.missouri.edu/counties/';

export type MoExtensionCountySpec = {
  readonly county: string;
  readonly slug: string;
  readonly noticeUrl: string;
};

/** Eleven Missouri counties publishing January 2027 university extension council election notices. */
export const MO_JANUARY_EXTENSION_COUNTIES: readonly MoExtensionCountySpec[] = Object.freeze([
  {
    county: 'Randolph County',
    slug: 'randolph',
    noticeUrl: 'https://extension.missouri.edu/counties/randolph/council',
  },
  {
    county: 'Lincoln County',
    slug: 'lincoln',
    noticeUrl: 'https://extension.missouri.edu/counties/lincoln/council',
  },
  {
    county: 'Oregon County',
    slug: 'oregon',
    noticeUrl: 'https://extension.missouri.edu/counties/oregon/council',
  },
  {
    county: 'Saline County',
    slug: 'saline',
    noticeUrl: 'https://extension.missouri.edu/counties/saline/council',
  },
  {
    county: 'Grundy County',
    slug: 'grundy',
    noticeUrl: 'https://extension.missouri.edu/counties/grundy/council',
  },
  {
    county: 'Livingston County',
    slug: 'livingston',
    noticeUrl: 'https://extension.missouri.edu/counties/livingston/council',
  },
  {
    county: 'Madison County',
    slug: 'madison',
    noticeUrl: 'https://extension.missouri.edu/counties/madison/council',
  },
  {
    county: 'Franklin County',
    slug: 'franklin',
    noticeUrl: 'https://extension.missouri.edu/counties/franklin/council',
  },
  {
    county: 'Cooper County',
    slug: 'cooper',
    noticeUrl: 'https://extension.missouri.edu/counties/cooper/council',
  },
  {
    county: 'Ste. Genevieve County',
    slug: 'ste-genevieve',
    noticeUrl: 'https://extension.missouri.edu/counties/ste-genevieve/council',
  },
  {
    county: 'Andrew County',
    slug: 'andrew',
    noticeUrl: 'https://extension.missouri.edu/counties/andrew/council',
  },
]);

export const MO_EXTENSION_COUNCILS: DirectorySource = {
  key: 'mo-extension-councils',
  state: 'MO',
  name: 'Missouri County University Extension Council Election Notices',
  publisher: 'University of Missouri Extension',
  url: MO_EXTENSION_BASE_URL,
  hosts: ['extension.missouri.edu'],
  form: 'html',
  cadence: 'monthly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-30',
  },
  fields: ['officeTitle', 'selection'],
  notes:
    'Public county university extension council January election notices (RSMo 262.550-262.620). Extracts January voting dates, elected district/seat counts where printed, and elected-seat nominees only (excluding appointed farm-group, municipal, and county-commission members).',
};

const MAX_BYTES = 1_500_000;
const IsoDateSchema = z.iso.date();

const APPOINTED_SECTION_RE =
  /\b(?:appointed|county\s+commission\s+representative|farm\s+bureau|city\s+representative|municipal\s+representative|ex[- ]?officio|mfa\b|nf\s*o\b|staff|specialist)\b/iu;

const JAN_RANGE_RE =
  /\bJan(?:uary)?\.?\s+(\d{1,2})(?:st|nd|rd|th)?\s*(?:-|–|—|\bto\b|\bthrough\b|\bthru\b)\s*(?:Jan(?:uary)?\.?\s+)?(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d{2})\b/iu;

const JAN_SINGLE_RE = /\bJan(?:uary)?\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d{2})\b/iu;

const DISTRICT_COUNT_RE =
  /\b(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:election\s+|council\s+|extension\s+)?districts?\b/iu;

const SEAT_COUNT_RE =
  /\b(?:elect(?:ing)?\s+|fill(?:ing)?\s+)?(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fourteen|fifteen|sixteen|eighteen|twenty)\s+(?:elected\s+)?(?:council\s+)?(?:members?|seats?|positions?)\b/iu;

const DISTRICT_HEADING_RE = /\bDistrict\s*(?:#|No\.?\s*)?(\d{1,2})\b/iu;

const WORD_NUMBERS: Readonly<Record<string, number>> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  eighteen: 18,
  twenty: 20,
};

function parseSmallCount(raw: string | undefined): number | null {
  if (raw === undefined) return null;
  const lower = raw.trim().toLowerCase();
  const mapped = WORD_NUMBERS[lower];
  if (mapped !== undefined) return mapped;
  if (!/^\d{1,2}$/u.test(lower)) return null;
  const num = Number(lower);
  return num >= 1 && num <= 20 ? num : null;
}

export type MoExtensionNominee = {
  readonly name: string;
  readonly district: string | null;
};

export type MoExtensionNoticeParsed = {
  readonly county: string;
  readonly votingOpensOn: string | null;
  readonly votingClosesOn: string | null;
  readonly districtCount: number | null;
  readonly electedSeatsPrinted: number | null;
  readonly nominees: readonly MoExtensionNominee[];
  readonly skippedAppointed: number;
};

function scrubContacts(raw: string): string {
  return words(
    raw
      .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/giu, ' ')
      .replace(/(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}\b/giu, ' '),
  );
}

/**
 * Parses one Missouri county university extension council January election notice.
 * Leaves `districtCount` and `electedSeatsPrinted` null whenever not explicitly printed.
 * Excludes appointed farm-group, city, and county-commission representatives.
 */
export function parseMoExtensionNoticeHtml(
  html: string,
  county: string,
  readOn: string,
): MoExtensionNoticeParsed | null {
  if (!IsoDateSchema.safeParse(readOn).success) return null;
  const $ = load(html);
  $('nav, header, footer, aside, script, style, noscript, template').remove();
  const bodyText = scrubContacts($('body').text());
  if (!/\bextension\s+council\b/iu.test(bodyText)) return null;

  let votingOpensOn: string | null = null;
  let votingClosesOn: string | null = null;
  const range = JAN_RANGE_RE.exec(bodyText);
  if (range?.[1] && range[2] && range[3]) {
    const startDay = Number(range[1]);
    const endDay = Number(range[2]);
    if (startDay >= 1 && startDay <= 31 && endDay >= startDay && endDay <= 31) {
      votingOpensOn = `${range[3]}-01-${String(startDay).padStart(2, '0')}`;
      votingClosesOn = `${range[3]}-01-${String(endDay).padStart(2, '0')}`;
    }
  } else {
    const single = JAN_SINGLE_RE.exec(bodyText);
    if (single?.[1] && single[2]) {
      const day = Number(single[1]);
      if (day >= 1 && day <= 31) {
        votingOpensOn = `${single[2]}-01-${String(day).padStart(2, '0')}`;
        votingClosesOn = votingOpensOn;
      }
    }
  }

  const districtMatch = DISTRICT_COUNT_RE.exec(bodyText);
  const districtCount = parseSmallCount(districtMatch?.[1]);

  const seatMatch = SEAT_COUNT_RE.exec(bodyText);
  const parsedSeats = parseSmallCount(seatMatch?.[1]);
  const electedSeatsPrinted =
    parsedSeats !== null && parsedSeats >= 1 && parsedSeats <= 20 ? parsedSeats : null;

  const nominees: MoExtensionNominee[] = [];
  const seen = new Set<string>();
  let skippedAppointed = 0;
  let currentDistrict: string | null = null;
  let inAppointedSection = false;

  for (const el of $('h1, h2, h3, h4, p, li, tr').toArray()) {
    const node = $(el);
    if (node.is('p, li') && node.find('li, p, tr').length > 0) continue;
    const line = scrubContacts(node.text());
    if (line.length < 3 || line.length > 220) continue;

    if (node.is('h1, h2, h3, h4')) {
      if (APPOINTED_SECTION_RE.test(line)) {
        inAppointedSection = true;
        continue;
      }
      const distHeading = DISTRICT_HEADING_RE.exec(line);
      if (distHeading?.[1]) {
        currentDistrict = `District ${distHeading[1]}`;
        inAppointedSection = false;
        continue;
      }
      if (/\b(?:nominees?|candidates?|ballot|elected)\b/iu.test(line)) {
        inAppointedSection = false;
      }
      continue;
    }

    if (inAppointedSection || APPOINTED_SECTION_RE.test(line)) {
      if (APPOINTED_SECTION_RE.test(line)) skippedAppointed += 1;
      continue;
    }

    let candidateDistrict = currentDistrict;
    let candidateText = line;
    const inlineDist = /^(?:District\s*(?:#|No\.?\s*)?(\d{1,2})\s*[-–—:]\s*)(.+)$/iu.exec(
      candidateText,
    );
    if (inlineDist?.[1] && inlineDist[2]) {
      candidateDistrict = `District ${inlineDist[1]}`;
      candidateText = words(inlineDist[2]);
    }
    const trailingDist =
      /^(.+?)\s*(?:[-–—,|]\s*|\(\s*)District\s*(?:#|No\.?\s*)?(\d{1,2})\)?$/iu.exec(candidateText);
    if (trailingDist?.[1] && trailingDist[2]) {
      candidateText = words(trailingDist[1]);
      candidateDistrict = `District ${trailingDist[2]}`;
    }

    candidateText = candidateText.replace(/^(?:nominee|candidate)\s*:\s*/iu, '').trim();
    if (looksPersonal(candidateText)) continue;
    if (
      /\b(?:council|extension|election|vote|voting|ballot|january|district|county|notice|petition|nominees?|candidates?)\b/iu.test(
        candidateText,
      )
    ) {
      continue;
    }

    const parsed = holderName(candidateText);
    if (parsed === null || !parsed.first || !parsed.last || hasUnsafeComma(candidateText, parsed)) {
      continue;
    }
    const key = nameKey(parsed.first, parsed.last);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    nominees.push({ name: parsed.full, district: candidateDistrict });
  }

  return {
    county,
    votingOpensOn,
    votingClosesOn,
    districtCount,
    electedSeatsPrinted,
    nominees,
    skippedAppointed,
  };
}

/**
 * Reads Missouri county extension council notice pages through the fetcher.
 * Emits zero officeholder rows (nominees are candidates, not sitting holders) while recording
 * verified notice reads and counts cleanly.
 */
export async function readMoExtensionCouncils(
  ctx: RunContext,
  counties: readonly MoExtensionCountySpec[] = MO_JANUARY_EXTENSION_COUNTIES,
): Promise<DirectoryRead> {
  const directory = MO_EXTENSION_COUNCILS.key;
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let docs = 0;

  for (const spec of counties) {
    const page = await fetchBody(ctx, spec.noticeUrl, {
      class: 'crawl',
      maxBytes: MAX_BYTES,
      state: 'MO',
    });
    if (page.kind !== 'ok') {
      if (page.kind === 'deferred') return readFailure(directory, page);
      if (page.kind === 'refused') refused.push(spec.noticeUrl);
      else failed.push(spec.noticeUrl);
      continue;
    }
    docs += 1;
    const html = new TextDecoder('utf-8').decode(page.bytes);
    const parsed = parseMoExtensionNoticeHtml(html, spec.county, ctx.today);
    if (parsed === null || (parsed.votingOpensOn === null && parsed.nominees.length === 0)) {
      unread.push(`${spec.county} | no_january_extension_notice`);
    }
  }

  const cleaned = cleanRows(rows);
  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, docs, cleaned.droppedContact, unread.length),
    refused,
    failed,
    unreadLines: withoutContact(unread),
  };
}
