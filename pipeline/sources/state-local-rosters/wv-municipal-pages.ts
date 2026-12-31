// West Virginia municipal pages service roster, January vacancy watch, repeated-footer
// deduplication, and municipal audit-paper entity/alias reconciliation (CR-81).
//
// Key invariants:
//   - Ranson (`census:225857`): 6 elected council members (Wards 1-3 + 3 At-Large) plus
//     separately elected Mayor; appointed City Manager excluded.
//   - Ranson Ward 1 vacancy: application deadline 2027-01-08 (exact hour unresolved -> null),
//     remaining term through 2029-06-30, Ward 1 residency required; applicants are NEVER treated
//     as ballot candidates; a printed start on a vacant slot does NOT date the departure.
//   - Weirton (`census:209756`): sitewide office table (Mayor + Wards 1-7, skipping City Manager)
//     repeated across multiple pages collapses to ONE evidence family, requiring independent
//     service dates / election documentation.
//   - WV municipal audit joins: preserve three alias reviews (`Berkeley Springs` vs `Bath`,
//     `Coalton` vs `Womelsdorf`, `Ranson` vs `Ranson corporation`), collapse cross-county
//     municipalities (`Weirton`, `Paden City`) to one city key, strictly REJECT special-district
//     traps (`Mannington Public Service District` -> `Mannington city` = zero transfer), and
//     never let a newer audit release date renew old fiscal-period service.
import { createHash } from 'node:crypto';
import { load } from 'cheerio';
import { holderName, words } from './types.ts';

export const WV_MUNICIPAL_PAGE_URLS = Object.freeze({
  ransonMembers: 'https://ransonwv.gov/your-government/city-council/members/',
  ransonCharter: 'https://ransonwv.gov/your-government/city-charter/',
  ransonMayor: 'https://ransonwv.gov/your-government/mayors-office/',
  ransonVacancyWard1: 'https://ransonwv.gov/vacancy-announcement-ranson-city-council-ward-1/',
  ransonAgendas: 'https://ransonwv.gov/your-government/agendas-and-minutes/',
  ransonGranicus: 'https://ransonwv.granicus.com/ViewPublisher.php?view_id=1',
  weirtonHistory: 'https://cityofweirton.com/263/History-of-Weirton',
  weirtonMayor: 'https://cityofweirton.com/181/Mayors-Office',
});

export type WvRansonSeatObservation = {
  readonly unitKey: 'census:225857';
  readonly role: 'Mayor' | 'City Council';
  readonly subdivision: 'city' | 'Ward 1' | 'Ward 2' | 'Ward 3' | 'At Large';
  readonly holderName: string | null;
  readonly isVacant: boolean;
  readonly printedStart: string | null;
  readonly printedEnd: string | null;
  readonly printedStartDatesDeparture: false;
  readonly cohortEndNeedsVerification: boolean;
};

export type WvVacancyAnnouncement = {
  readonly unitKey: string;
  readonly municipality: string;
  readonly office: string;
  readonly subdivision: string;
  readonly applicationDeadlineDate: string | null;
  readonly applicationDeadlineTime24: string | null;
  readonly remainingTermEnd: string | null;
  readonly residencyRequirement: string | null;
  readonly isBallotCandidacy: false;
  readonly applicantsAreCandidates: false;
  readonly wardMapUsableAsGisGeometry: boolean;
};

const WV_MONTHS: Readonly<Record<string, string>> = {
  january: '01',
  jan: '01',
  february: '02',
  feb: '02',
  march: '03',
  mar: '03',
  april: '04',
  apr: '04',
  may: '05',
  june: '06',
  jun: '06',
  july: '07',
  jul: '07',
  august: '08',
  aug: '08',
  september: '09',
  sep: '09',
  sept: '09',
  october: '10',
  oct: '10',
  november: '11',
  nov: '11',
  december: '12',
  dec: '12',
};

function parseWvDateToken(raw: string | undefined): string | null {
  if (!raw) return null;
  const s = words(raw);
  const iso = /\b(20\d{2})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/u.exec(s);
  if (iso?.[0]) return iso[0];
  const mdy = /\b(0?[1-9]|1[0-2])\/(0?[1-9]|[12]\d|3[01])\/(20\d{2})\b/u.exec(s);
  if (mdy?.[1] && mdy[2] && mdy[3]) {
    return `${mdy[3]}-${mdy[1].padStart(2, '0')}-${mdy[2].padStart(2, '0')}`;
  }
  const named =
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d{2})\b/iu.exec(
      s,
    );
  if (named?.[1] && named[2] && named[3]) {
    const mm = WV_MONTHS[named[1].toLowerCase()];
    if (mm) return `${named[3]}-${mm}-${named[2].padStart(2, '0')}`;
  }
  return null;
}

function parseWvTime24(raw: string | undefined): string | null {
  if (!raw) return null;
  const m = /\b(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)\b/iu.exec(raw);
  if (!m?.[1] || !m[3]) return null;
  let hr = Number(m[1]);
  const min = m[2] ? Number(m[2]) : 0;
  if (!Number.isInteger(hr) || hr < 1 || hr > 12 || min < 0 || min > 59) return null;
  const pm = m[3].toLowerCase().startsWith('p');
  if (pm && hr < 12) hr += 12;
  if (!pm && hr === 12) hr = 0;
  return `${String(hr).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

/**
 * Parses the City of Ranson elected council & mayor roster HTML.
 * Preserves separately elected Mayor + 6 council seats (Wards 1-3 + 3 At-Large), excludes
 * appointed City Manager / staff, preserves explicit Ward 1 vacancy without fabricating a
 * departure date from a printed term start, and flags June 29 vs June 30, 2029 cohort differences.
 */
export function parseWvRansonCouncilHtml(html: string): {
  readonly seats: readonly WvRansonSeatObservation[];
  readonly excludedStaffCount: number;
  readonly activeListedCount: number;
  readonly vacantCount: number;
} {
  const $ = load(html);
  const seats: WvRansonSeatObservation[] = [];
  let excludedStaffCount = 0;

  const cards = $('.council-member, .member-card, article, tr, li').toArray();
  const seenKey = new Set<string>();

  for (const el of cards) {
    // Skip container elements that wrap multiple cards
    if ($(el).find('.council-member, .member-card, tr').length > 0) continue;
    const childTexts = $(el)
      .children()
      .toArray()
      .map((c) => words($(c).text()))
      .filter(Boolean);
    const text = childTexts.length > 0 ? words(childTexts.join(' ')) : words($(el).text());
    if (text === '') continue;

    if (
      /\b(?:city\s+manager|manager|administrator|attorney|police\s+chief|clerk)\b/iu.test(text) &&
      !/\b(?:mayor|ward\s+[1-3]|at[\s-]*large)\b/iu.test(text)
    ) {
      excludedStaffCount += 1;
      continue;
    }

    let role: 'Mayor' | 'City Council' | null = null;
    let subdivision: WvRansonSeatObservation['subdivision'] | null = null;
    if (/\bmayor\b/iu.test(text)) {
      role = 'Mayor';
      subdivision = 'city';
    } else if (/\b(?:first|1st|ward\s*1)\s*(?:ward)?\b/iu.test(text) && /\bward\b/iu.test(text)) {
      role = 'City Council';
      subdivision = 'Ward 1';
    } else if (/\b(?:second|2nd|ward\s*2)\s*(?:ward)?\b/iu.test(text) && /\bward\b/iu.test(text)) {
      role = 'City Council';
      subdivision = 'Ward 2';
    } else if (/\b(?:third|3rd|ward\s*3)\s*(?:ward)?\b/iu.test(text) && /\bward\b/iu.test(text)) {
      role = 'City Council';
      subdivision = 'Ward 3';
    } else if (/\bat[\s-]*large\b/iu.test(text)) {
      role = 'City Council';
      subdivision = 'At Large';
    }
    if (role === null || subdivision === null) continue;

    const isVacant = /\b(?:vacant|vacancy|unfilled|open\s+seat)\b/iu.test(text);
    const nameElText = words($(el).find('.member-name, h2, h3, h4, strong, td').first().text());
    let parsedHolder: string | null = null;
    if (!isVacant) {
      const candidateText =
        nameElText !== '' && !/^(?:mayor|ward\s+\d|at[\s-]*large|city\s+council)/iu.test(nameElText)
          ? nameElText
          : words(
              text
                .replace(
                  /\b(?:mayor|city\s+council|council\s+member|ward\s*[1-3]|(?:first|second|third|1st|2nd|3rd)\s+ward|at[\s-]*large|term:?|expires:?)\b/giu,
                  ' ',
                )
                .replace(
                  /\b(?:20\d{2}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/20\d{2}|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z.]*\s+\d{1,2},?\s+20\d{2})\b/giu,
                  ' ',
                )
                .replace(/[-–—:|,]+/gu, ' '),
            );
      const parsed = holderName(candidateText);
      parsedHolder = parsed ? parsed.full : null;
    }

    const termDates = [
      ...text.matchAll(
        /\b(20\d{2}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/20\d{2}|(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+\d{1,2},?\s+20\d{2})\b/giu,
      ),
    ]
      .map((m) => parseWvDateToken(m[1]))
      .filter((d): d is string => d !== null);

    const printedStart = termDates[0] ?? null;
    const printedEnd: string | null =
      termDates[1] ??
      (termDates.length === 1 && /expir|end|through/iu.test(text) ? (termDates[0] ?? null) : null);

    const dedupeKey = `${role}|${subdivision}|${parsedHolder ?? 'VACANT'}|${printedEnd ?? ''}`;
    if (seenKey.has(dedupeKey)) continue;
    seenKey.add(dedupeKey);

    seats.push({
      unitKey: 'census:225857',
      role,
      subdivision,
      holderName: isVacant ? null : parsedHolder,
      isVacant,
      printedStart,
      printedEnd,
      printedStartDatesDeparture: false,
      cohortEndNeedsVerification: printedEnd === '2029-06-29',
    });
  }

  return {
    seats,
    excludedStaffCount,
    activeListedCount: seats.filter((s) => !s.isVacant && s.holderName !== null).length,
    vacantCount: seats.filter((s) => s.isVacant).length,
  };
}

/**
 * Parses a Ranson City Council vacancy announcement (e.g., Ward 1 vacancy with January 8, 2027
 * application deadline and remaining service through June 30, 2029).
 * - Never fabricates a closing hour when omitted (`applicationDeadlineTime24: null`).
 * - Never treats vacancy applicants as ballot candidates (`isBallotCandidacy: false`).
 * - Marks image-only Ward Map PDFs (no extractable text / no GIS dictionary) as unusable for GIS.
 */
export function parseWvRansonVacancyHtml(
  html: string,
  opts: { readonly wardMapHasExtractableGis?: boolean } = {},
): WvVacancyAnnouncement | null {
  const $ = load(html);
  const text = words($('body').text() || html);
  if (!/\bvacanc(?:y|ies)\b/iu.test(text) || !/\branson\b/iu.test(text)) {
    return null;
  }

  const wardMatch = /\b(Ward\s+\d+|First\s+Ward|Second\s+Ward|Third\s+Ward)\b/iu.exec(text);
  const subdivision = wardMatch?.[1]
    ? /first/iu.test(wardMatch[1])
      ? 'Ward 1'
      : /second/iu.test(wardMatch[1])
        ? 'Ward 2'
        : /third/iu.test(wardMatch[1])
          ? 'Ward 3'
          : words(wardMatch[1])
    : 'City Council';

  const deadlineMatch =
    /\b(?:deadline|due|submitted\s+by|applications?\s+(?:must\s+be\s+)?(?:received|submitted|due)\s+(?:no\s+later\s+than|by|on\s+or\s+before))[^.;\n]{0,80}?((?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s+20\d{2}|20\d{2}-\d{2}-\d{2})(?:[^.;\n]{0,30}?(\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)))?/iu.exec(
      text,
    );
  const remMatch =
    /\b(?:remaining\s+term|unexpired\s+term|through|ending|expires?)[^.;\n]{0,50}?((?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s+20\d{2}|20\d{2}-\d{2}-\d{2})/iu.exec(
      text,
    );
  const resMatch =
    /\bresid(?:e|ent|ency)\s+(?:in|of)\s+(Ward\s+\d+|First\s+Ward|Second\s+Ward|Third\s+Ward|the\s+City\s+of\s+Ranson)\b/iu.exec(
      text,
    );

  return {
    unitKey: 'census:225857',
    municipality: 'Ranson',
    office: 'City Council',
    subdivision,
    applicationDeadlineDate: parseWvDateToken(deadlineMatch?.[1]),
    applicationDeadlineTime24: parseWvTime24(deadlineMatch?.[2]),
    remainingTermEnd: parseWvDateToken(remMatch?.[1]),
    residencyRequirement: resMatch?.[1] ? words(resMatch[1]) : null,
    isBallotCandidacy: false,
    applicantsAreCandidates: false,
    wardMapUsableAsGisGeometry: opts.wardMapHasExtractableGis === true,
  };
}

export type WvWeirtonFooterRow = {
  readonly unitKey: 'census:209756';
  readonly role: 'Mayor' | 'City Council';
  readonly subdivision: 'city' | `Ward ${1 | 2 | 3 | 4 | 5 | 6 | 7}`;
  readonly holderName: string;
  readonly requiresIndependentTermProof: true;
};

export type WvWeirtonFooterExtraction = {
  readonly sourceUrl: string;
  readonly blockFingerprint: string;
  readonly rows: readonly WvWeirtonFooterRow[];
  readonly skippedManagerCount: number;
};

/**
 * Parses Weirton's sitewide office footer/sidebar table (`Mayor` + `Ward 1`..`Ward 7`, skipping
 * the appointed `City Manager`). Computes a deterministic `blockFingerprint` so repeated copies
 * across multiple pages (e.g., `/263/History-of-Weirton` and `/181/Mayors-Office`) collapse to a
 * single evidence family.
 */
export function parseWvWeirtonFooterRosterHtml(
  html: string,
  sourceUrl: string,
): WvWeirtonFooterExtraction | null {
  const $ = load(html);
  const fullText = words($('body').text() || html);
  if (!/\bweirton\b/iu.test(fullText)) return null;

  const rows: WvWeirtonFooterRow[] = [];
  let skippedManagerCount = 0;

  $('tr, li, .official-row').each((_idx, el) => {
    if ($(el).find('tr').length > 0) return;
    const cells = $(el)
      .find('td, th, .role, .name, span')
      .toArray()
      .map((c) => words($(c).text()))
      .filter(Boolean);
    const lineText = words($(el).text());
    const roleLabel = cells.length >= 2 ? (cells[0] ?? '') : lineText;
    const rawName =
      cells.length >= 2
        ? (cells[1] ?? '')
        : words(lineText.replace(/^.*?(?:mayor|ward\s+[1-7]|city\s+manager)\s*[:-]?\s*/iu, ''));

    if (/\b(?:city\s+manager|manager)\b/iu.test(roleLabel)) {
      skippedManagerCount += 1;
      return;
    }

    let role: 'Mayor' | 'City Council' | null = null;
    let subdivision: WvWeirtonFooterRow['subdivision'] | null = null;
    if (/^mayor$/iu.test(roleLabel) || /\bmayor\b/iu.test(roleLabel)) {
      role = 'Mayor';
      subdivision = 'city';
    } else {
      const wm = /\bward\s*([1-7])\b/iu.exec(roleLabel);
      if (wm?.[1]) {
        role = 'City Council';
        subdivision = `Ward ${wm[1]}` as WvWeirtonFooterRow['subdivision'];
      }
    }
    if (role === null || subdivision === null) return;

    const parsed = holderName(rawName);
    if (!parsed) return;
    rows.push({
      unitKey: 'census:209756',
      role,
      subdivision,
      holderName: parsed.full,
      requiresIndependentTermProof: true,
    });
  });

  if (rows.length === 0) return null;
  const canonical = rows
    .map((r) => `${r.role}|${r.subdivision}|${r.holderName.toLowerCase()}`)
    .join('\n');
  const blockFingerprint = createHash('sha256').update(canonical).digest('hex').slice(0, 16);
  return { sourceUrl, blockFingerprint, rows, skippedManagerCount };
}

/**
 * Collapses repeated sitewide footer/sidebar extractions (e.g., Weirton History page + Mayor page)
 * into a single evidence family per identical `blockFingerprint`, preserving all observed URLs
 * without counting repeated footers as independent corroboration.
 */
export function deduplicateSitewideFooterEvidence(
  extractions: readonly WvWeirtonFooterExtraction[],
): readonly {
  readonly blockFingerprint: string;
  readonly observedUrls: readonly string[];
  readonly evidenceFamilyCount: 1;
  readonly rows: readonly WvWeirtonFooterRow[];
}[] {
  const byHash = new Map<string, { urls: Set<string>; rows: readonly WvWeirtonFooterRow[] }>();
  for (const ex of extractions) {
    const existing = byHash.get(ex.blockFingerprint);
    if (existing) {
      existing.urls.add(ex.sourceUrl);
    } else {
      byHash.set(ex.blockFingerprint, { urls: new Set([ex.sourceUrl]), rows: ex.rows });
    }
  }
  return [...byHash.entries()].map(([blockFingerprint, entry]) => ({
    blockFingerprint,
    observedUrls: [...entry.urls].sort(),
    evidenceFamilyCount: 1 as const,
    rows: entry.rows,
  }));
}

export type WvAuditJoinDisposition =
  | 'normalized_county_and_unit'
  | 'printed_alias_review'
  | 'cross_county_control'
  | 'rejected_entity_trap';

export type WvAuditEntityReconciliation = {
  readonly auditBody: string;
  readonly auditCounty: string;
  readonly periodEnd: string;
  readonly releaseDate: string;
  readonly disposition: WvAuditJoinDisposition;
  readonly canonicalUnitKey: string | null;
  readonly canAutoJoin: boolean;
  readonly releaseDateRenewsService: false;
  readonly reason: string;
};

const WV_AUDIT_ALIAS_REVIEWS: Readonly<
  Record<string, { readonly targetUnitKey: string; readonly inventoryName: string }>
> = {
  'berkeley springs|morgan': {
    targetUnitKey: 'census:114925',
    inventoryName: 'Bath (Berkeley Springs) town',
  },
  'coalton|randolph': {
    targetUnitKey: 'census:136414',
    inventoryName: 'Womelsdorf (Coalton) town',
  },
  'ranson|jefferson': {
    targetUnitKey: 'census:225857',
    inventoryName: 'Ranson corporation',
  },
};

const WV_CROSS_COUNTY_CONTROLS: Readonly<
  Record<string, { readonly unitKey: string; readonly counties: readonly string[] }>
> = {
  weirton: { unitKey: 'census:209756', counties: ['hancock', 'brooke'] },
  paden: { unitKey: 'census:136420', counties: ['tyler', 'wetzel'] },
  'paden city': { unitKey: 'census:136420', counties: ['tyler', 'wetzel'] },
};

function normWvPlace(raw: string): string {
  return words(raw)
    .toLowerCase()
    .replace(/^(?:city|town|village|corporation)\s+of\s+/u, '')
    .replace(/\s+(?:city|town|village|corporation)$/u, '')
    .trim();
}

function normWvCounty(raw: string): string {
  return words(raw)
    .toLowerCase()
    .replace(/\s+county$/u, '')
    .trim();
}

/**
 * Reconciles a West Virginia State Auditor municipal audit-paper entry against the municipal
 * inventory.
 * - Rejects special-district entity traps (e.g., `Mannington Public Service District` -> ZERO
 *   transfer to `Mannington city`).
 * - Holds the three printed alias reviews (`Berkeley Springs` vs `Bath`, `Coalton` vs `Womelsdorf`,
 *   `Ranson` vs `Ranson corporation`) for charter/entity verification (no automatic transfer).
 * - Collapses cross-county cities (`Weirton` in Hancock/Brooke; `Paden City` in Tyler/Wetzel) to
 *   a single city key.
 * - Preserves `periodEnd` separately from `releaseDate`: a newer release date NEVER renews old
 *   service.
 */
export function reconcileWvAuditEntity(input: {
  readonly auditBody: string;
  readonly auditCounty: string;
  readonly periodEnd: string;
  readonly releaseDate: string;
  readonly matchedUnitKey?: string | null;
}): WvAuditEntityReconciliation {
  const rawBody = words(input.auditBody);
  const county = normWvCounty(input.auditCounty);

  // 1. Entity trap guard: Public Service Districts / water / sewer / sanitary / housing / transit districts
  if (
    /\b(?:public\s+service\s+district|p\.?\s*s\.?\s*d\.?|water\s+district|sewer\s+district|sanitary\s+board|housing\s+authority|fire\s+district|conservation\s+district)\b/iu.test(
      rawBody,
    )
  ) {
    return {
      auditBody: rawBody,
      auditCounty: words(input.auditCounty),
      periodEnd: input.periodEnd,
      releaseDate: input.releaseDate,
      disposition: 'rejected_entity_trap',
      canonicalUnitKey: null,
      canAutoJoin: false,
      releaseDateRenewsService: false,
      reason:
        'Special-purpose district (e.g., Public Service District) cannot join to a municipal city key.',
    };
  }

  const place = normWvPlace(rawBody);

  // 2. Printed alias reviews (hold for verification; no automatic transfer)
  const alias = WV_AUDIT_ALIAS_REVIEWS[`${place}|${county}`];
  if (alias) {
    return {
      auditBody: rawBody,
      auditCounty: words(input.auditCounty),
      periodEnd: input.periodEnd,
      releaseDate: input.releaseDate,
      disposition: 'printed_alias_review',
      canonicalUnitKey: alias.targetUnitKey,
      canAutoJoin: false,
      releaseDateRenewsService: false,
      reason: `Verify printed alias against ${alias.inventoryName} and reporting entity before transfer.`,
    };
  }

  // 3. Cross-county municipal controls (confirm reporting entity, collapse to ONE city key)
  const cross = WV_CROSS_COUNTY_CONTROLS[place];
  if (cross && cross.counties.includes(county)) {
    return {
      auditBody: rawBody,
      auditCounty: words(input.auditCounty),
      periodEnd: input.periodEnd,
      releaseDate: input.releaseDate,
      disposition: 'cross_county_control',
      canonicalUnitKey: cross.unitKey,
      canAutoJoin: false,
      releaseDateRenewsService: false,
      reason:
        'Cross-county municipality; confirm single financial reporting entity and use one city key.',
    };
  }

  // 4. Standard normalized county + unit match
  return {
    auditBody: rawBody,
    auditCounty: words(input.auditCounty),
    periodEnd: input.periodEnd,
    releaseDate: input.releaseDate,
    disposition: 'normalized_county_and_unit',
    canonicalUnitKey: input.matchedUnitKey ?? null,
    canAutoJoin: input.matchedUnitKey != null,
    releaseDateRenewsService: false,
    reason:
      'Normalized county and municipality match; service clock anchored strictly to audit periodEnd.',
  };
}
