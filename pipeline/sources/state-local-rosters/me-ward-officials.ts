// Maine municipal ward officials (Wardens & Ward Clerks) and temporary (`pro tempore`) service
// separation (`me-ward-officials`), plus Maine §501 city-vs-town charter guard and Alabama
// municipal roll-call vs unopposed-notice service separation.
//
// Correctness guards:
// - South Portland Charter §§1001-1004 establishes 1 Warden + 1 Ward Clerk elected in each of
//   5 voting districts (10 offices under census:166161, 3-year terms starting the first Monday
//   following the election).
// - Preserves `pro tempore` / acting / interim listings as SEPARATE temporary service records
//   with `permanentHolderResolved: false` (never promotes a temporary official into the permanent
//   seat or extends a temporary assignment through the printed November 2028 term month).
// - Handles the South Portland District 3 regression case: the 2025 elected ward-clerk winner
//   serving as `pro tempore` warden while a different person serves as `pro tempore` clerk
//   without conflating roles or inferring succession dates.
// - Never seeds elected ward offices from generic election workers or extrapolates city-charter
//   elected wardens to Maine towns (which appoint wardens under 21-A M.R.S. § 501).
// - Keeps Alabama municipal unopposed election notices (e.g. Berlin) separate from dated
//   roll-call service confirmations, preserves name spelling variants for review, and never
//   treats a missing results table (e.g. Leeds District 2) as a vacancy.
import { load } from 'cheerio';
import { looksPersonal } from '@citizenrun/shared';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['me-south-portland-wards'] as const;

export const ME_SOUTH_PORTLAND_WARDS_URL =
  'https://southportland.gov/594/Serve-as-an-Election-Worker';

export const ME_SOUTH_PORTLAND_WARDS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'ME',
  name: 'South Portland Elected Wardens and Ward Clerks',
  publisher: 'City of South Portland',
  url: ME_SOUTH_PORTLAND_WARDS_URL,
  hosts: ['southportland.gov', 'www.southportland.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-30',
  },
  fields: ['officeTitle', 'seat', 'holder', 'role', 'termEnd', 'selection'],
  notes:
    'South Portland elected Wardens and Ward Clerks across Voting Districts 1-5 (Charter §§1001-1004). Keeps pro tempore service records strictly separate from permanent officeholders and never extends temporary terms to the printed term end.',
};

const MAX_BYTES = 1_500_000;
const IsoDateSchema = z.iso.date();

const PRO_TEMPORE_RE = /\b(?:pro\s+tem(?:pore)?|acting|interim|temporary|substitute)\b/iu;
const DISTRICT_RE = /\b(?:voting\s+)?(?:district|ward)\s*0*([1-9]\d?)\b/iu;
const GENERIC_POLL_WORKER_RE =
  /\b(?:election\s+clerk|poll\s+worker|ballot\s+clerk|moderator\s+assistant|greeter|check-?in)\b/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export type TemporaryWardServiceRecord = {
  readonly municipality: string;
  readonly state: string;
  readonly officeTitle: 'Warden' | 'Ward Clerk';
  readonly district: string;
  readonly temporaryHolderName: string;
  readonly serviceQualifier: 'pro_tempore' | 'acting' | 'interim';
  /** Permanent elected holder remains unresolved; NEVER promoted from a temporary record. */
  readonly permanentHolderResolved: false;
  /** Temporary service NEVER inherits the printed regular term end (e.g. November 2028). */
  readonly inheritsRegularTermEnd: false;
  readonly printedRegularTermEnd: string | null;
  readonly sourceUrl: string;
  readonly readOn: string;
};

export type ParsedMeWardOfficialsResult = {
  /** Regular (non-temporary) elected wardens and ward clerks only. */
  readonly regularRows: readonly DirectoryRow[];
  /** Temporary (`pro tempore` / acting / interim) service facts kept strictly separate. */
  readonly temporaryService: readonly TemporaryWardServiceRecord[];
  readonly unread: readonly string[];
};

/**
 * Maine 21-A M.R.S. § 501 guard: only Maine cities whose municipal charter explicitly provides
 * for elected wardens and ward clerks (such as South Portland Charter §§1001-1004 and Biddeford)
 * may carry elected ward offices. Towns appoint wardens and generic election workers never seed
 * ward offices.
 */
export function isMaineElectedWardCharterMunicipality(input: {
  readonly municipalityKind: 'city' | 'town' | 'plantation';
  readonly charterProvidesElectedWardOfficials: boolean;
}): boolean {
  return input.municipalityKind === 'city' && input.charterProvidesElectedWardOfficials;
}

/**
 * Parses a Maine charter-city wardens & ward clerks HTML listing (e.g. South Portland Districts 1-5):
 * - emits ONLY regular elected wardens/ward clerks into `regularRows`;
 * - places every `pro tempore` / acting / interim listing into `temporaryService` with
 *   `permanentHolderResolved: false` and `inheritsRegularTermEnd: false` (never promoting to
 *   permanent holder or extending through 2028);
 * - excludes generic election/poll workers and strips all contact info.
 */
export function parseMeWardOfficialsHtml(
  html: string,
  opts: {
    readonly municipality: string;
    readonly county: string | null;
    readonly districtCount: number;
    readonly charterProvidesElectedWardOfficials: boolean;
    readonly sourceUrl: string;
    readonly readOn: string;
    readonly printedRegularTermEnd?: string | null;
  },
): ParsedMeWardOfficialsResult {
  if (!IsoDateSchema.safeParse(opts.readOn).success || !opts.charterProvidesElectedWardOfficials) {
    return { regularRows: [], temporaryService: [], unread: [] };
  }

  const $ = load(html);
  $('script, style, noscript, nav, footer, a[href^="mailto:"], a[href^="tel:"]').remove();

  const regularRows: DirectoryRow[] = [];
  const temporaryService: TemporaryWardServiceRecord[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  const rows = $('table tbody tr, table tr, .ward-row, .district-official').toArray();
  for (const el of rows) {
    const node = $(el);
    let rawDist = '';
    let rawOffice = '';
    let rawName = '';

    if (el.tagName.toLowerCase() === 'tr') {
      const tds = node.find('td').toArray();
      if (tds.length < 3) continue;
      rawDist = words($(tds[0]).text());
      rawOffice = words($(tds[1]).text());
      rawName = words($(tds[2]).text());
    } else {
      rawDist = words(node.find('.district, .ward').first().text());
      rawOffice = words(node.find('.office, .role, .title').first().text());
      rawName = words(node.find('.name, .official').first().text());
    }

    if (rawOffice === '' || rawName === '') continue;
    if (GENERIC_POLL_WORKER_RE.test(rawOffice)) continue;

    const distMatch = DISTRICT_RE.exec(`${rawDist} ${rawOffice}`);
    if (distMatch?.[1] === undefined) continue;
    const distNum = Number(distMatch[1]);
    if (!Number.isInteger(distNum) || distNum < 1 || distNum > opts.districtCount) continue;
    const seat = `District ${String(distNum)}`;

    const isWardClerk = /\bward\s+clerk\b/iu.test(rawOffice);
    const isWarden = !isWardClerk && /\bwarden\b/iu.test(rawOffice);
    if (!isWardClerk && !isWarden) continue;
    const officeTitle: 'Warden' | 'Ward Clerk' = isWardClerk ? 'Ward Clerk' : 'Warden';

    const combinedQualifierText = `${rawOffice} ${rawName}`;
    const isTemporary = PRO_TEMPORE_RE.test(combinedQualifierText);
    const cleanedName = words(
      rawName
        .replace(/\(\s*(?:pro\s+tem(?:pore)?|acting|interim|temporary)\s*\)/giu, '')
        .replace(/,?\s*\b(?:pro\s+tem(?:pore)?|acting|interim|temporary)\b/giu, ''),
    );

    if (cleanedName === '' || /\b(?:vacant|vacancy|tbd|open)\b/iu.test(cleanedName)) {
      continue;
    }
    if (looksPersonal(cleanedName)) {
      unread.push(`${seat} ${officeTitle}: dropped contact-like text`);
      continue;
    }

    const holder = holderName(cleanedName);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(cleanedName, holder)
    ) {
      unread.push(`${seat} ${officeTitle}: unparsed name`);
      continue;
    }

    const dedupKey = `${seat}|${officeTitle}|${holder.full.toLowerCase()}|${isTemporary ? 'tmp' : 'reg'}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    if (isTemporary) {
      const qualifier: 'pro_tempore' | 'acting' | 'interim' = /\bpro\s+tem/iu.test(
        combinedQualifierText,
      )
        ? 'pro_tempore'
        : /\bacting\b/iu.test(combinedQualifierText)
          ? 'acting'
          : 'interim';
      temporaryService.push({
        municipality: opts.municipality,
        state: 'ME',
        officeTitle,
        district: seat,
        temporaryHolderName: holder.full,
        serviceQualifier: qualifier,
        permanentHolderResolved: false,
        inheritsRegularTermEnd: false,
        printedRegularTermEnd: opts.printedRegularTermEnd ?? null,
        sourceUrl: opts.sourceUrl,
        readOn: opts.readOn,
      });
      continue;
    }

    regularRows.push(
      directoryRow({
        directory: ME_SOUTH_PORTLAND_WARDS.key,
        unit: { state: 'ME', name: opts.municipality, kind: 'city', county: opts.county },
        officeTitle,
        bodyName: null,
        seat,
        holder,
        termEnd: opts.printedRegularTermEnd ?? null,
        termYears: 3,
        selection: 'elected',
        sourceUrl: opts.sourceUrl,
        quote: words(`${opts.municipality} | ${seat} | ${officeTitle} | ${holder.full}`),
        readOn: opts.readOn,
      }),
    );
  }

  regularRows.sort(
    (a, b) =>
      byteOrder(a.seat ?? '', b.seat ?? '') || byteOrder(a.officeTitle ?? '', b.officeTitle ?? ''),
  );
  temporaryService.sort(
    (a, b) => byteOrder(a.district, b.district) || byteOrder(a.officeTitle, b.officeTitle),
  );

  const cleaned = cleanRows(regularRows);
  return {
    regularRows: cleaned.rows,
    temporaryService,
    unread,
  };
}

// ---------------------------------------------------------------------------
// Alabama municipal service binding: unopposed notice vs dated roll call
// ---------------------------------------------------------------------------

export type AlMunicipalServiceEvidence = {
  readonly place: string;
  readonly seat: string;
  readonly unopposedNoticeName: string | null;
  readonly rollCallName: string | null;
  readonly rollCallDate: string | null;
  /** True when results page omits a table for this district (e.g. Leeds District 2: NOT a vacancy). */
  readonly resultsTableOmitted?: boolean;
};

export type AlMunicipalServiceDecision = {
  readonly place: string;
  readonly seat: string;
  readonly status:
    | 'service_confirmed_by_roll_call'
    | 'spelling_variant_review'
    | 'notice_only_awaiting_service_proof'
    | 'missing_results_not_vacancy';
  readonly confirmedServiceDate: string | null;
  readonly infersVacancyFromMissingResults: false;
};

/**
 * Separates Alabama municipal unopposed election notices (e.g. Berlin) from dated council
 * roll-call service confirmations, preserves name-form variants (Berlin Place 2) for review
 * without silent identity auto-merge, and guarantees an omitted results table (Leeds District 2)
 * never implies a vacancy.
 */
export function evaluateAlMunicipalServiceEvidence(
  items: readonly AlMunicipalServiceEvidence[],
): readonly AlMunicipalServiceDecision[] {
  return items.map((item): AlMunicipalServiceDecision => {
    const noticeName = item.unopposedNoticeName?.trim() || null;
    const rollName = item.rollCallName?.trim() || null;

    if (rollName !== null && item.rollCallDate !== null) {
      if (noticeName !== null && noticeName.toLowerCase() !== rollName.toLowerCase()) {
        return {
          place: item.place,
          seat: item.seat,
          status: 'spelling_variant_review',
          confirmedServiceDate: item.rollCallDate,
          infersVacancyFromMissingResults: false,
        };
      }
      return {
        place: item.place,
        seat: item.seat,
        status: 'service_confirmed_by_roll_call',
        confirmedServiceDate: item.rollCallDate,
        infersVacancyFromMissingResults: false,
      };
    }

    if (item.resultsTableOmitted === true) {
      return {
        place: item.place,
        seat: item.seat,
        status: 'missing_results_not_vacancy',
        confirmedServiceDate: null,
        infersVacancyFromMissingResults: false,
      };
    }

    return {
      place: item.place,
      seat: item.seat,
      status: 'notice_only_awaiting_service_proof',
      confirmedServiceDate: null,
      infersVacancyFromMissingResults: false,
    };
  });
}

/** Fetches and parses South Portland's elected Wardens & Ward Clerks listing. */
export async function readMeSouthPortlandWards(ctx: RunContext): Promise<DirectoryRead> {
  const directory = ME_SOUTH_PORTLAND_WARDS.key;
  const page = await fetchBody(ctx, ME_SOUTH_PORTLAND_WARDS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'ME',
  });
  if (page.kind !== 'ok') return readFailure(directory, page);

  const html = new TextDecoder('utf-8').decode(page.bytes);
  const parsed = parseMeWardOfficialsHtml(html, {
    municipality: 'South Portland',
    county: 'Cumberland',
    districtCount: 5,
    charterProvidesElectedWardOfficials: true,
    sourceUrl: page.finalUrl,
    readOn: ctx.today,
    printedRegularTermEnd: '2028-11',
  });
  if (parsed.regularRows.length === 0 && parsed.temporaryService.length === 0) {
    return { kind: 'format', directory, url: page.finalUrl };
  }
  const clean = cleanRows(parsed.regularRows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: [...parsed.unread],
  };
}
