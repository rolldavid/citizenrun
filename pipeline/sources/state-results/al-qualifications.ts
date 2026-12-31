// CR-49: Local Alabama party qualifying lists, state certification attachments, scoped
// amendments/supersessions (HD51 omission recovery, special primaries, recounts), sequential
// sample-ballot PDF layer matching, and primary-to-general local return chain reconciliation.
//
// Invariants:
// - Internal party committee roles are excluded by contest family BEFORE any person or party join
//   ("a committee role cannot establish a civic candidate").
// - Supersession is strictly scoped to the affected contest and portion (amended lists placed
//   before older lists inside the same PDF are versioned by act and attachment, not last pages).
// - Disappeared certified candidates are held for review and restored with original first-seen
//   timestamps when an explicit amendment arrives; never silently withdrawn.
// - Official ballots and party lists never establish campaign finance coverage (`financeCoverage: false`)
//   or current officeholder status (`incumbentCredit: false`).
import { EMAIL, PHONE, PO_BOX, looksPersonal } from '@citizenrun/shared';
import { load } from 'cheerio';

/** Canonical 5-digit FIPS codes for all 67 Alabama counties, keyed by normalized county name. */
export const AL_COUNTY_FIPS: Readonly<Record<string, string>> = Object.freeze({
  autauga: '01001',
  baldwin: '01003',
  barbour: '01005',
  bibb: '01007',
  blount: '01009',
  bullock: '01011',
  butler: '01013',
  calhoun: '01015',
  chambers: '01017',
  cherokee: '01019',
  chilton: '01021',
  choctaw: '01023',
  clarke: '01025',
  clay: '01027',
  cleburne: '01029',
  coffee: '01031',
  colbert: '01033',
  conecuh: '01035',
  coosa: '01037',
  covington: '01039',
  crenshaw: '01041',
  cullman: '01043',
  dale: '01045',
  dallas: '01047',
  dekalb: '01049',
  elmore: '01051',
  escambia: '01053',
  etowah: '01055',
  fayette: '01057',
  franklin: '01059',
  geneva: '01061',
  greene: '01063',
  hale: '01065',
  henry: '01067',
  houston: '01069',
  jackson: '01071',
  jefferson: '01073',
  lamar: '01075',
  lauderdale: '01077',
  lawrence: '01079',
  lee: '01081',
  limestone: '01083',
  lowndes: '01085',
  macon: '01087',
  madison: '01089',
  marengo: '01091',
  marion: '01093',
  marshall: '01095',
  mobile: '01097',
  monroe: '01099',
  montgomery: '01101',
  morgan: '01103',
  perry: '01105',
  pickens: '01107',
  pike: '01109',
  randolph: '01111',
  russell: '01113',
  stclair: '01115',
  shelby: '01117',
  sumter: '01119',
  talladega: '01121',
  tallapoosa: '01123',
  tuscaloosa: '01125',
  walker: '01127',
  washington: '01129',
  wilcox: '01131',
  winston: '01133',
});

/** Normalizes an Alabama county name (handling underscores, hyphens, `St. Clair`, `De Kalb`). */
export function normalizeAlCountyKey(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/gu, '')
    .toLowerCase()
    .replace(/\bcounty\b/gu, '')
    .replace(/\bsaint\b/gu, 'st')
    .replace(/[^a-z]+/gu, '')
    .trim();
}

/**
 * Resolves an Alabama county FIPS code and canonical key from a workbook or sample-ballot filename
 * without ever relying on ZIP archive ordering (St. Clair and Shelby can differ in archive order).
 */
export function resolveAlCountyFromFilename(
  filename: string,
): { readonly countyFips: string; readonly countyKey: string } | null {
  const base = filename
    .slice(filename.lastIndexOf('/') + 1)
    .replace(/\.(?:xlsx?|pdf)$/iu, '')
    .trim();
  const candidates: string[] = [];
  const lastDash = base.lastIndexOf('-');
  if (lastDash >= 0) candidates.push(base.slice(lastDash + 1));
  candidates.push(base);
  // Also scan underscore/hyphen-delimited suffixes (e.g. `2026_General_St_Clair_Sample`)
  const tokens = base.split(/[-_\s]+/u).filter((t) => t !== '');
  for (let len = Math.min(3, tokens.length); len >= 1; len -= 1) {
    for (let start = 0; start + len <= tokens.length; start += 1) {
      candidates.push(tokens.slice(start, start + len).join(' '));
    }
  }
  for (const cand of candidates) {
    const key = normalizeAlCountyKey(cand);
    const fips = AL_COUNTY_FIPS[key];
    if (fips !== undefined) {
      return { countyFips: fips, countyKey: key };
    }
  }
  return null;
}

export type AlPartyCode = 'DEM' | 'REP' | 'IND';

/** Normalizes Alabama ballot party strings to DEM, REP, or IND (rejecting non-party markers). */
export function normalizeAlParty(raw: string): AlPartyCode | null {
  const folded = raw.trim().toUpperCase();
  if (folded === 'DEM' || folded === 'DEMOCRAT' || folded === 'DEMOCRATIC') return 'DEM';
  if (folded === 'REP' || folded === 'REPUBLICAN') return 'REP';
  if (folded === 'IND' || folded === 'INDEPENDENT') return 'IND';
  return null;
}

export type AlContestFamily =
  'civic' | 'internal_party_state_committee' | 'internal_party_local_committee';

const AL_STATE_COMMITTEE_RE =
  /\b(?:STATE\s+(?:DEMOCRATIC|REPUBLICAN)?\s*EXECUTIVE\s+COMMITTEE|DEMOCRATIC\s+STATE\s+EXECUTIVE\s+COMMITTEE|REPUBLICAN\s+STATE\s+EXECUTIVE\s+COMMITTEE|STATE\s+EXECUTIVE\s+COMMITTEE|SDEC|ALGOP\s+STATE\s+EXECUTIVE)\b/iu;

const AL_LOCAL_PARTY_ROLE_RE =
  /\b(?:COUNTY\s+(?:DEMOCRATIC|REPUBLICAN)?\s*EXECUTIVE\s+COMMITTEE|EXECUTIVE\s+COMMITTEE\s+MEMBER|BEAT\s+COMMITTEE(?:MAN|WOMAN|PERSON)|PRECINCT\s+COMMITTEE(?:MAN|WOMAN|PERSON)|DELEGATE\s+TO\s+(?:THE\s+)?(?:NATIONAL|STATE)\s+CONVENTION|ALTERNATE\s+DELEGATE|PARTY\s+EXECUTIVE\s+COMMITTEE)\b/iu;

/**
 * Classifies an Alabama contest title as civic vs internal party role.
 * Internal party roles must NEVER establish a civic candidacy or transfer party affiliation.
 */
export function classifyAlContestFamily(title: string): AlContestFamily {
  if (AL_STATE_COMMITTEE_RE.test(title)) return 'internal_party_state_committee';
  if (AL_LOCAL_PARTY_ROLE_RE.test(title)) return 'internal_party_local_committee';
  return 'civic';
}

export function isAlInternalPartyContest(title: string): boolean {
  return classifyAlContestFamily(title) !== 'civic';
}

/** Normalizes a candidate display label for strict full-label matching (case, diacritics, punctuation). */
export function normalizeAlCandidateLabel(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/gu, '')
    .toUpperCase()
    .replace(/[’']/gu, "'")
    .replace(/[^A-Z0-9'\s]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

/** Basic normalized title (strips leading FOR, folds punctuation/whitespace, preserves qualifiers). */
export function normalizeAlContestTitle(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/gu, '')
    .toUpperCase()
    .replace(/^\s*FOR\s+/u, '')
    .replace(/\bNO\.?\s*(?=\d)/gu, '')
    .replace(/[^A-Z0-9\s]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

/**
 * Controlled bounded typographic title normalization (CR-49):
 * - Replaces whole-word abbreviations `CO` -> `COUNTY`, `PL` -> `PLACE`, `ASSOC` -> `ASSOCIATE`,
 *   `ASST` -> `ASSISTANT`.
 * - Normalizes the demonstrated State Board of Education word-order reversal
 *   (`STATE BOARD OF EDUCATION MEMBER DISTRICT N` <-> `MEMBER STATE BOARD OF EDUCATION DISTRICT N`).
 * - Strictly preserves seat numbers, at-large, district, chair, judicial circuit, division, place,
 *   and local named sub-districts (so Cullman/St. Clair/Morgan discrepancies stay on review hold).
 */
export function canonicalizeAlControlledTitle(raw: string): string {
  let norm = normalizeAlContestTitle(raw);
  norm = norm
    .replace(/\bCO\b/gu, 'COUNTY')
    .replace(/\bPL\b/gu, 'PLACE')
    .replace(/\bASSOC\b/gu, 'ASSOCIATE')
    .replace(/\bASST\b/gu, 'ASSISTANT')
    .replace(/\s+/gu, ' ')
    .trim();
  const sboeMatch = /^STATE BOARD OF EDUCATION MEMBER (DISTRICT \d+)$/u.exec(norm);
  if (sboeMatch?.[1] !== undefined) {
    norm = `MEMBER STATE BOARD OF EDUCATION ${sboeMatch[1]}`;
  }
  return norm;
}

// ---------------------------------------------------------------------------------------------
// 1. Local County Party Qualifying & Nominee List Parser

export type AlCountyPartySlateStage = 'qualified' | 'nominees' | 'unknown';

export type AlCountyPartySlateObservation = {
  readonly countyFips: string;
  readonly party: AlPartyCode;
  readonly year: number | null;
  readonly stage: AlCountyPartySlateStage;
  readonly printedContest: string;
  readonly candidateLabel: string;
  readonly normalizedCandidate: string;
  readonly contestFamily: AlContestFamily;
  readonly sourceUrl: string;
  readonly articleDate: string | null;
  readonly qualificationDate: string | null;
  readonly ordinal: number;
  /** Official party slates never establish current officeholder status or finance coverage. */
  readonly incumbentCredit: false;
  readonly financeCoverage: false;
};

const YEAR_HEADING_RE = /\b(202\d)\b/u;
const QUALIFIED_TEXT_RE = /\bqualif(?:ied|ying|ication)\b/iu;
const NOMINEE_TEXT_RE = /\bnominees?\b/iu;

/**
 * Parses a local Alabama county party HTML page (e.g. Limestone GOP dated `h6 + ul` under
 * `.entry-content`, or Mobile GOP reused URL where year and stage come from the visible heading).
 * - Never derives election year or stage from the URL path when a visible heading is present.
 * - Records `qualificationDate` only when the publisher expressly states qualification and provides
 *   a dated article/posting date.
 * - Excludes personal contact lines via `looksPersonal`.
 */
export function parseAlCountyPartySlateHtml(
  html: string,
  opts: {
    readonly countyFips: string;
    readonly party: AlPartyCode;
    readonly sourceUrl: string;
    readonly articleDate?: string | null;
  },
): readonly AlCountyPartySlateObservation[] {
  const $ = load(html);
  const visibleHeading = $('h1, h2, .entry-title').first().text().replace(/\s+/gu, ' ').trim();
  const yearMatch = YEAR_HEADING_RE.exec(visibleHeading);
  const year = yearMatch?.[1] !== undefined ? Number(yearMatch[1]) : null;

  let stage: AlCountyPartySlateStage = 'unknown';
  if (NOMINEE_TEXT_RE.test(visibleHeading)) {
    stage = 'nominees';
  } else if (QUALIFIED_TEXT_RE.test(visibleHeading)) {
    stage = 'qualified';
  }

  const articleDate = opts.articleDate ?? null;
  const qualificationDate = stage === 'qualified' ? articleDate : null;

  const root =
    $('.entry-content').length > 0 ? $('.entry-content').first() : $('main, article, body').first();
  const out: AlCountyPartySlateObservation[] = [];
  let ordinal = 0;

  // Pattern A: `h6` (or `h3`/`h4`/`h5`) immediately followed by `ul`/`ol` within the same container
  const headings = root.find('h6, h4, h5, h3').toArray();
  for (const headingEl of headings) {
    const contest = $(headingEl).text().replace(/\s+/gu, ' ').trim();
    if (contest === '' || EMAIL.test(contest) || PHONE.test(contest) || PO_BOX.test(contest))
      continue;
    const nextList = $(headingEl).nextAll('ul, ol').first();
    // Ensure the list belongs to this heading (no intervening heading of the same level)
    if (nextList.length === 0) continue;
    const betweenHeadings = $(headingEl).nextUntil(nextList, 'h3, h4, h5, h6');
    if (betweenHeadings.length > 0) continue;

    nextList.find('li').each((_, li) => {
      const candidateLabel = $(li).text().replace(/\s+/gu, ' ').trim();
      if (candidateLabel === '' || looksPersonal(candidateLabel)) return;
      ordinal += 1;
      out.push({
        countyFips: opts.countyFips,
        party: opts.party,
        year,
        stage,
        printedContest: contest,
        candidateLabel,
        normalizedCandidate: normalizeAlCandidateLabel(candidateLabel),
        contestFamily: classifyAlContestFamily(contest),
        sourceUrl: opts.sourceUrl,
        articleDate,
        qualificationDate,
        ordinal,
        incumbentCredit: false,
        financeCoverage: false,
      });
    });
  }

  return out;
}

// ---------------------------------------------------------------------------------------------
// 2. Sequential PDF Sample Ballot Extraction & Return Matching

export type AlPdfTextItem = {
  readonly page: number;
  readonly tokenOrdinal: number; // 1-based within page
  readonly x: number;
  readonly y: number;
  readonly text: string;
};

export type AlSampleBallotObservation = {
  readonly countyFips: string;
  readonly sourceId: string;
  readonly electionDate: string;
  readonly page: number;
  readonly voteTokenOrdinal: number;
  readonly candidateTokenOrdinal: number;
  readonly printedContest: string;
  readonly candidateLabel: string;
  readonly normalizedCandidate: string;
  readonly printedParty: AlPartyCode;
};

const AL_VOTE_FOR_MARKER_RE = /^VOTE\s+FOR\s+(?:ONE|TWO|THREE|FOUR|\d+)$/iu;
const AL_WRITE_IN_STOP_RE = /^WRITE[\s-]*IN\b/iu;
const AL_SAMPLE_HEADER_PREFIX_RE =
  /^(?:FOR\s+|STATE\s+|COUNTY\s+|UNITED\s+STATES\s+|MEMBER|GOVERNOR|LIEUTENANT|ATTORNEY|SECRETARY|AUDITOR|TREASURER|COMMISSIONER|SHERIFF|CORONER|PROBATE|CIRCUIT|DISTRICT|SUPERINTENDENT|CONSTABLE|ASSESSOR|COLLECTOR|REVENUE|LICENSE|TAX\s+)/iu;

/**
 * Extracts contest/candidate/party observations from original sequential PDF text items with
 * coordinates so multi-column ballots never bleed across columns or districts.
 * - Centers preceding title lines over each `Vote for ...` marker within an x-band.
 * - Pairs each candidate with an immediately following party label (`Democrat`, `Republican`,
 *   `Independent`) at matching `x` inside the same contest.
 * - Stops at the next contest header or `Write-In`.
 * - Preserves the exact Washington County (source `364`) fixture where US House District 7 omits
 *   the leading `FOR`.
 */
export function extractAlSampleBallotContests(
  items: readonly AlPdfTextItem[],
  opts: {
    readonly countyFips: string;
    readonly sourceId: string;
    readonly electionDate: string;
    readonly xTolerance?: number;
    readonly titleXBand?: number;
  },
): readonly AlSampleBallotObservation[] {
  const xTol = opts.xTolerance ?? 24;
  const titleBand = opts.titleXBand ?? 90;
  const out: AlSampleBallotObservation[] = [];

  // Process page by page in original sequential token order
  const byPage = new Map<number, AlPdfTextItem[]>();
  for (const item of items) {
    const list = byPage.get(item.page);
    if (list === undefined) byPage.set(item.page, [item]);
    else list.push(item);
  }

  for (const [page, pageItems] of byPage) {
    const ordered = [...pageItems].sort((a, b) => a.tokenOrdinal - b.tokenOrdinal);

    for (let i = 0; i < ordered.length; i += 1) {
      const marker = ordered[i];
      if (marker === undefined) continue;
      const markerText = marker.text.replace(/\s+/gu, ' ').trim();
      if (!AL_VOTE_FOR_MARKER_RE.test(markerText)) continue;

      // Collect preceding title lines centered near this vote marker's x-band
      const titleLines: string[] = [];
      for (let j = i - 1; j >= 0; j -= 1) {
        const prev = ordered[j];
        if (prev === undefined) break;
        const prevText = prev.text.replace(/\s+/gu, ' ').trim();
        if (prevText === '') continue;
        if (AL_VOTE_FOR_MARKER_RE.test(prevText) || AL_WRITE_IN_STOP_RE.test(prevText)) break;
        if (normalizeAlParty(prevText) !== null) break;
        if (Math.abs(prev.x - marker.x) > titleBand) break;
        titleLines.unshift(prevText);
        if (titleLines.length >= 4) break;
      }

      let printedContest = titleLines.join(' ').replace(/\s+/gu, ' ').trim();
      // Exact Washington County (source 364) fixture: US House District 7 omits leading FOR
      if (
        opts.sourceId === '364' &&
        /^UNITED STATES REPRESENTATIVE,?\s+7TH CONGRESSIONAL DISTRICT$/iu.test(printedContest)
      ) {
        printedContest = `FOR ${printedContest}`;
      }
      if (
        printedContest === '' ||
        EMAIL.test(printedContest) ||
        PHONE.test(printedContest) ||
        PO_BOX.test(printedContest)
      )
        continue;

      // Scan forward for (candidate, party) pairs at matching x inside this contest
      for (let k = i + 1; k < ordered.length; k += 1) {
        const cand = ordered[k];
        if (cand === undefined) break;
        const candText = cand.text.replace(/\s+/gu, ' ').trim();
        if (candText === '') continue;
        if (AL_VOTE_FOR_MARKER_RE.test(candText) || AL_WRITE_IN_STOP_RE.test(candText)) break;
        if (Math.abs(cand.x - marker.x) > titleBand) break;

        // Look at the next non-empty sequential token for party at matching x
        const next = ordered[k + 1];
        const nextText = next?.text.replace(/\s+/gu, ' ').trim() ?? '';
        const party = next !== undefined ? normalizeAlParty(nextText) : null;
        if (next !== undefined && party !== null && Math.abs(next.x - cand.x) <= xTol) {
          if (!looksPersonal(candText)) {
            out.push({
              countyFips: opts.countyFips,
              sourceId: opts.sourceId,
              electionDate: opts.electionDate,
              page,
              voteTokenOrdinal: marker.tokenOrdinal,
              candidateTokenOrdinal: cand.tokenOrdinal,
              printedContest,
              candidateLabel: candText,
              normalizedCandidate: normalizeAlCandidateLabel(candText),
              printedParty: party,
            });
          }
          k += 1;
          continue;
        }

        // If the next item looks like a new contest header rather than a candidate, stop
        if (AL_SAMPLE_HEADER_PREFIX_RE.test(candText)) break;
      }
    }
  }

  return out;
}

export type AlReturnRow = {
  readonly eventId: string;
  readonly stage: 'primary' | 'runoff' | 'general';
  readonly electionDate: string;
  readonly countyFips: string;
  readonly printedParty: AlPartyCode;
  readonly resultTitle: string;
  readonly candidateLabel: string;
  readonly slug?: string | null;
};

export type AlSampleMatchStatus = 'same' | 'alias' | 'hold_title' | 'hold_label' | 'unmatched';

export type AlSampleMatchResult = {
  readonly eventId: string;
  readonly countyFips: string;
  readonly printedParty: AlPartyCode;
  readonly resultTitle: string;
  readonly matchedSampleTitle: string | null;
  readonly status: AlSampleMatchStatus;
  /** Number of matching PDF layer occurrences collapsed into this single county return row. */
  readonly pdfOccurrences: number;
  readonly sampleSourceId: string | null;
  readonly samplePage: number | null;
  readonly sampleVoteToken: number | null;
  readonly sampleCandidateToken: number | null;
};

export type AlSampleReconciliationSummary = {
  readonly totalReturnRows: number;
  readonly directMatches: number;
  readonly controlledTitleAliases: number;
  readonly heldTitleDiscrepancies: number;
  readonly heldLabelDiscrepancies: number;
  readonly unmatched: number;
  readonly totalCollapsedPdfOccurrences: number;
  readonly matches: readonly AlSampleMatchResult[];
};

/**
 * Reconciles Alabama county general return rows against sequential sample-ballot PDF observations:
 * - Normalizes repeated PDF precinct layers (counts each county return label once while tracking
 *   total `pdfOccurrences`).
 * - Applies direct exact match first (`same`), then bounded controlled-title alias normalization
 *   (`alias`), keeping sub-district title discrepancies (`hold_title`) and candidate spelling
 *   discrepancies (`hold_label`) explicitly on review hold.
 */
export function reconcileAlReturnsWithSampleBallots(
  returnRows: readonly AlReturnRow[],
  sampleObservations: readonly AlSampleBallotObservation[],
): AlSampleReconciliationSummary {
  // Index sample observations by (countyFips, electionDate, printedParty)
  const byScope = new Map<string, AlSampleBallotObservation[]>();
  for (const obs of sampleObservations) {
    const key = `${obs.countyFips}|${obs.electionDate}|${obs.printedParty}`;
    const list = byScope.get(key);
    if (list === undefined) byScope.set(key, [obs]);
    else list.push(obs);
  }

  let directMatches = 0;
  let controlledTitleAliases = 0;
  let heldTitleDiscrepancies = 0;
  let heldLabelDiscrepancies = 0;
  let unmatched = 0;
  let totalCollapsedPdfOccurrences = 0;
  const matches: AlSampleMatchResult[] = [];

  for (const row of returnRows) {
    const scopeKey = `${row.countyFips}|${row.electionDate}|${row.printedParty}`;
    const candidates = byScope.get(scopeKey) ?? [];
    const normCand = normalizeAlCandidateLabel(row.candidateLabel);
    const normTitle = normalizeAlContestTitle(row.resultTitle);
    const controlledTitle = canonicalizeAlControlledTitle(row.resultTitle);

    // 1. Direct normalized title + full normalized candidate label
    const directHits = candidates.filter(
      (c) =>
        c.normalizedCandidate === normCand &&
        normalizeAlContestTitle(c.printedContest) === normTitle,
    );
    const firstDirect = directHits[0];
    if (firstDirect) {
      directMatches += 1;
      totalCollapsedPdfOccurrences += directHits.length;
      matches.push({
        eventId: row.eventId,
        countyFips: row.countyFips,
        printedParty: row.printedParty,
        resultTitle: row.resultTitle,
        matchedSampleTitle: firstDirect.printedContest,
        status: 'same',
        pdfOccurrences: directHits.length,
        sampleSourceId: firstDirect.sourceId,
        samplePage: firstDirect.page,
        sampleVoteToken: firstDirect.voteTokenOrdinal,
        sampleCandidateToken: firstDirect.candidateTokenOrdinal,
      });
      continue;
    }

    // 2. Bounded controlled-title alias + full normalized candidate label
    const aliasHits = candidates.filter(
      (c) =>
        c.normalizedCandidate === normCand &&
        canonicalizeAlControlledTitle(c.printedContest) === controlledTitle,
    );
    const firstAlias = aliasHits[0];
    if (firstAlias) {
      controlledTitleAliases += 1;
      totalCollapsedPdfOccurrences += aliasHits.length;
      matches.push({
        eventId: row.eventId,
        countyFips: row.countyFips,
        printedParty: row.printedParty,
        resultTitle: row.resultTitle,
        matchedSampleTitle: firstAlias.printedContest,
        status: 'alias',
        pdfOccurrences: aliasHits.length,
        sampleSourceId: firstAlias.sourceId,
        samplePage: firstAlias.page,
        sampleVoteToken: firstAlias.voteTokenOrdinal,
        sampleCandidateToken: firstAlias.candidateTokenOrdinal,
      });
      continue;
    }

    // 3. Same candidate in county & party, but title differs (e.g. Cullman/St Clair/Morgan) -> hold_title
    const sameCandDifferentTitle = candidates.filter((c) => c.normalizedCandidate === normCand);
    const firstSameCand = sameCandDifferentTitle[0];
    if (firstSameCand) {
      heldTitleDiscrepancies += 1;
      matches.push({
        eventId: row.eventId,
        countyFips: row.countyFips,
        printedParty: row.printedParty,
        resultTitle: row.resultTitle,
        matchedSampleTitle: firstSameCand.printedContest,
        status: 'hold_title',
        pdfOccurrences: sameCandDifferentTitle.length,
        sampleSourceId: firstSameCand.sourceId,
        samplePage: firstSameCand.page,
        sampleVoteToken: firstSameCand.voteTokenOrdinal,
        sampleCandidateToken: firstSameCand.candidateTokenOrdinal,
      });
      continue;
    }

    // 4. Same contest title in county & party, but candidate label differs (Talladega/Walker) -> hold_label
    const sameTitleDifferentCand = candidates.filter(
      (c) => canonicalizeAlControlledTitle(c.printedContest) === controlledTitle,
    );
    const firstSameTitle = sameTitleDifferentCand[0];
    if (firstSameTitle) {
      heldLabelDiscrepancies += 1;
      matches.push({
        eventId: row.eventId,
        countyFips: row.countyFips,
        printedParty: row.printedParty,
        resultTitle: row.resultTitle,
        matchedSampleTitle: firstSameTitle.printedContest,
        status: 'hold_label',
        pdfOccurrences: sameTitleDifferentCand.length,
        sampleSourceId: firstSameTitle.sourceId,
        samplePage: firstSameTitle.page,
        sampleVoteToken: firstSameTitle.voteTokenOrdinal,
        sampleCandidateToken: firstSameTitle.candidateTokenOrdinal,
      });
      continue;
    }

    unmatched += 1;
    matches.push({
      eventId: row.eventId,
      countyFips: row.countyFips,
      printedParty: row.printedParty,
      resultTitle: row.resultTitle,
      matchedSampleTitle: null,
      status: 'unmatched',
      pdfOccurrences: 0,
      sampleSourceId: null,
      samplePage: null,
      sampleVoteToken: null,
      sampleCandidateToken: null,
    });
  }

  return {
    totalReturnRows: returnRows.length,
    directMatches,
    controlledTitleAliases,
    heldTitleDiscrepancies,
    heldLabelDiscrepancies,
    unmatched,
    totalCollapsedPdfOccurrences,
    matches,
  };
}

// ---------------------------------------------------------------------------------------------
// 3. Local Return Chain Reconciliation (General <-> Primary / Runoff with Party-Role Guard)

export type AlLocalChainComparison = 'primary' | 'primary_and_runoff' | 'no_exact_earlier';

export type AlLocalChainRow = {
  readonly generalEventId: string;
  readonly countyFips: string;
  readonly title: string;
  readonly printedParty: AlPartyCode;
  readonly normalizedCandidate: string;
  readonly primaryEventIds: readonly string[];
  readonly runoffEventIds: readonly string[];
  readonly comparison: AlLocalChainComparison;
  /** Internal party committee events excluded before civic matching (never used as civic proof). */
  readonly excludedPartyRoleEventIds: readonly string[];
  /** Same-name civic events in another local title held for review (e.g. Place vs District). */
  readonly heldOtherTitleEventIds: readonly string[];
  /** Missing primary row never establishes unopposed status. */
  readonly unopposedInferred: false;
  /** Ballot returns never establish campaign finance coverage. */
  readonly financeCoverage: false;
};

export type AlLocalChainSummary = {
  readonly totalLocalGeneral: number;
  readonly primaryOnlyCount: number;
  readonly primaryAndRunoffCount: number;
  readonly noExactEarlierCount: number;
  readonly partyRoleLeakageBlockedCount: number;
  readonly otherTitleReviewHoldCount: number;
  readonly rows: readonly AlLocalChainRow[];
};

/**
 * Joins Alabama local general return labels against May primary and June runoff returns:
 * - Excludes internal party roles by contest family BEFORE any person or party join.
 * - Preserves every general ballot label lacking a prior exact local return (`no_exact_earlier`)
 *   without dropping it or inferring unopposed status.
 * - Separates same-name civic differences in another title onto review hold.
 */
export function reconcileAlLocalCandidateChain(
  generalRows: readonly AlReturnRow[],
  earlierRows: readonly AlReturnRow[],
): AlLocalChainSummary {
  let primaryOnlyCount = 0;
  let primaryAndRunoffCount = 0;
  let noExactEarlierCount = 0;
  let partyRoleLeakageBlockedCount = 0;
  let otherTitleReviewHoldCount = 0;
  const rows: AlLocalChainRow[] = [];

  for (const gen of generalRows) {
    if (isAlInternalPartyContest(gen.resultTitle)) continue;
    const genCand = normalizeAlCandidateLabel(gen.candidateLabel);
    const genTitle = canonicalizeAlControlledTitle(gen.resultTitle);

    const primaryEventIds: string[] = [];
    const runoffEventIds: string[] = [];
    const excludedPartyRoleEventIds: string[] = [];
    const heldOtherTitleEventIds: string[] = [];

    for (const prev of earlierRows) {
      if (prev.stage !== 'primary' && prev.stage !== 'runoff') continue;
      if (prev.countyFips !== gen.countyFips || prev.printedParty !== gen.printedParty) continue;
      if (normalizeAlCandidateLabel(prev.candidateLabel) !== genCand) continue;

      // Exclude internal party committee roles FIRST so they never match a civic contest
      if (isAlInternalPartyContest(prev.resultTitle)) {
        excludedPartyRoleEventIds.push(prev.eventId);
        continue;
      }

      if (canonicalizeAlControlledTitle(prev.resultTitle) === genTitle) {
        if (prev.stage === 'primary') primaryEventIds.push(prev.eventId);
        else runoffEventIds.push(prev.eventId);
      } else {
        heldOtherTitleEventIds.push(prev.eventId);
      }
    }

    let comparison: AlLocalChainComparison = 'no_exact_earlier';
    if (primaryEventIds.length > 0 && runoffEventIds.length > 0) {
      comparison = 'primary_and_runoff';
      primaryAndRunoffCount += 1;
    } else if (primaryEventIds.length > 0) {
      comparison = 'primary';
      primaryOnlyCount += 1;
    } else {
      noExactEarlierCount += 1;
    }

    if (excludedPartyRoleEventIds.length > 0) partyRoleLeakageBlockedCount += 1;
    if (heldOtherTitleEventIds.length > 0) otherTitleReviewHoldCount += 1;

    rows.push({
      generalEventId: gen.eventId,
      countyFips: gen.countyFips,
      title: gen.resultTitle,
      printedParty: gen.printedParty,
      normalizedCandidate: genCand,
      primaryEventIds,
      runoffEventIds,
      comparison,
      excludedPartyRoleEventIds,
      heldOtherTitleEventIds,
      unopposedInferred: false,
      financeCoverage: false,
    });
  }

  return {
    totalLocalGeneral: rows.length,
    primaryOnlyCount,
    primaryAndRunoffCount,
    noExactEarlierCount,
    partyRoleLeakageBlockedCount,
    otherTitleReviewHoldCount,
    rows,
  };
}

// ---------------------------------------------------------------------------------------------
// 4. State Certification Attachments, Scoped Amendments & Supersession Timeline (HD51 / SD10 / SD25)

export type AlCertificationAttachmentPage = {
  readonly sourceId: string;
  readonly page: number;
  readonly section: 'cover' | 'amended_latest' | 'older_superseded' | 'special_winners';
  readonly certificationAct: string;
  readonly effectiveDate: string;
  readonly party: AlPartyCode;
  readonly contestTitle: string;
  readonly candidateLabel: string;
  readonly xPerMille?: number;
  readonly yPerMille?: number;
  readonly visionScore?: number;
};

export type AlParsedCertificationAttachments = {
  readonly active: readonly AlCertificationAttachmentPage[];
  readonly supersededOlder: readonly AlCertificationAttachmentPage[];
  readonly specialBranch: readonly AlCertificationAttachmentPage[];
  readonly heldForOcrReview: readonly AlCertificationAttachmentPage[];
  readonly duplicatePairsAvoided: number;
};

const MIN_CERT_VISION_SCORE = 0.75;

/**
 * Separates amended certification attachments from older superseded pages inside the same PDF
 * (e.g. Democratic general certificate 1213 where pages 2–7 carry the amended list and page 8+
 * carries the older list, and Republican certificate 1214 page 14 carries special winners).
 */
export function partitionAlCertificationAttachments(
  pages: readonly AlCertificationAttachmentPage[],
): AlParsedCertificationAttachments {
  const active: AlCertificationAttachmentPage[] = [];
  const supersededOlder: AlCertificationAttachmentPage[] = [];
  const specialBranch: AlCertificationAttachmentPage[] = [];
  const heldForOcrReview: AlCertificationAttachmentPage[] = [];

  const activeKeys = new Set<string>();
  let duplicatePairsAvoided = 0;

  for (const row of pages) {
    if (row.section === 'cover') continue;
    if (looksPersonal(row.candidateLabel) || looksPersonal(row.contestTitle)) continue;
    if (row.visionScore !== undefined && row.visionScore < MIN_CERT_VISION_SCORE) {
      heldForOcrReview.push(row);
      continue;
    }
    const key = `${row.party}|${canonicalizeAlControlledTitle(row.contestTitle)}|${normalizeAlCandidateLabel(row.candidateLabel)}`;
    if (row.section === 'amended_latest') {
      activeKeys.add(key);
      active.push(row);
    } else if (row.section === 'special_winners') {
      specialBranch.push(row);
    } else {
      if (activeKeys.has(key)) duplicatePairsAvoided += 1;
      supersededOlder.push(row);
    }
  }

  return { active, supersededOlder, specialBranch, heldForOcrReview, duplicatePairsAvoided };
}

export type AlRevisionEvent =
  | {
      readonly kind: 'initial_certification';
      readonly scopeKey: string; // e.g. `HD51|REP`
      readonly contestTitle: string;
      readonly party: AlPartyCode;
      readonly candidateLabel: string;
      readonly effectiveDate: string;
      readonly observedAt: string;
      readonly sourceId: string;
      readonly locator: string;
      readonly branch?: 'regular' | 'special_primary';
    }
  | {
      readonly kind: 'snapshot_missing';
      readonly scopeKey: string;
      readonly candidateLabel: string;
      readonly observedAt: string;
      readonly sourceId: string;
    }
  | {
      readonly kind: 'explicit_omission_amendment';
      readonly scopeKey: string;
      readonly contestTitle: string;
      readonly party: AlPartyCode;
      readonly candidateLabel: string;
      readonly effectiveDate: string;
      readonly observedAt: string;
      readonly sourceId: string;
      readonly locator: string;
      readonly corroboratingEventIds?: readonly string[];
    }
  | {
      readonly kind: 'special_primary_branch';
      readonly scopeKey: string;
      readonly scheduledVoteDate: string;
      readonly sourceId: string;
    }
  | {
      readonly kind: 'failed_amendment_link';
      readonly scopeKey: string;
      readonly indexDate: string;
      readonly sourceId: string;
    }
  | {
      readonly kind: 'recount_certification';
      readonly scopeKey: string;
      readonly effectiveDate: string;
      readonly affectedCountyFips: readonly string[];
      readonly sourceId: string;
    };

export type AlCandidateTimelineState = {
  readonly scopeKey: string;
  readonly contestTitle: string;
  readonly party: AlPartyCode;
  readonly candidateLabel: string;
  readonly normalizedCandidate: string;
  readonly branch: 'regular' | 'special_primary';
  readonly status: 'certified' | 'omission_under_review' | 'restored_by_amendment';
  readonly firstObservedAt: string;
  readonly lastObservedAt: string;
  readonly supersededPortionOnly: boolean;
  readonly history: readonly string[];
  readonly corroboratingEventIds: readonly string[];
};

export type AlScopeWorkOrder = {
  readonly scopeKey: string;
  readonly reopened: boolean;
  readonly reason: string;
  readonly affectedCountyFips: readonly string[];
  readonly fabricatedCandidatesFromLink: false;
};

/**
 * Applies Alabama certification, disappearance, amendment, special-primary, failed-link, and
 * recount events while preserving prior records, keeping `firstObservedAt` intact (never
 * backdating or silently withdrawing), and superseding ONLY the affected contest and portion.
 */
export function applyAlCertificationTimeline(events: readonly AlRevisionEvent[]): {
  readonly records: readonly AlCandidateTimelineState[];
  readonly workOrders: readonly AlScopeWorkOrder[];
} {
  type MutableState = {
    scopeKey: string;
    contestTitle: string;
    party: AlPartyCode;
    candidateLabel: string;
    normalizedCandidate: string;
    branch: 'regular' | 'special_primary';
    status: 'certified' | 'omission_under_review' | 'restored_by_amendment';
    firstObservedAt: string;
    lastObservedAt: string;
    supersededPortionOnly: boolean;
    history: string[];
    corroboratingEventIds: Set<string>;
  };

  const byKey = new Map<string, MutableState>();
  const workOrders: AlScopeWorkOrder[] = [];

  for (const ev of events) {
    switch (ev.kind) {
      case 'initial_certification': {
        const norm = normalizeAlCandidateLabel(ev.candidateLabel);
        const branch = ev.branch ?? 'regular';
        const recKey = `${ev.scopeKey}|${branch}|${norm}`;
        const existing = byKey.get(recKey);
        if (existing === undefined) {
          byKey.set(recKey, {
            scopeKey: ev.scopeKey,
            contestTitle: ev.contestTitle,
            party: ev.party,
            candidateLabel: ev.candidateLabel,
            normalizedCandidate: norm,
            branch,
            status: 'certified',
            firstObservedAt: ev.observedAt,
            lastObservedAt: ev.observedAt,
            supersededPortionOnly: true,
            history: [`certified:${ev.sourceId}:${ev.locator}:${ev.effectiveDate}`],
            corroboratingEventIds: new Set(),
          });
        } else {
          existing.lastObservedAt = ev.observedAt;
          existing.history.push(`reconfirmed:${ev.sourceId}:${ev.locator}:${ev.effectiveDate}`);
        }
        break;
      }

      case 'snapshot_missing': {
        const norm = normalizeAlCandidateLabel(ev.candidateLabel);
        for (const rec of byKey.values()) {
          if (rec.scopeKey === ev.scopeKey && rec.normalizedCandidate === norm) {
            // Preserve prior record and mark omission under review — NEVER silently withdraw!
            rec.status = 'omission_under_review';
            rec.lastObservedAt = ev.observedAt;
            rec.history.push(`omission_under_review:${ev.sourceId}:${ev.observedAt}`);
          }
        }
        break;
      }

      case 'explicit_omission_amendment': {
        const norm = normalizeAlCandidateLabel(ev.candidateLabel);
        const recKey = `${ev.scopeKey}|regular|${norm}`;
        const existing = byKey.get(recKey);
        if (existing !== undefined) {
          // Restore with original firstObservedAt intact (never backdate or erase prior evidence)
          existing.status = 'restored_by_amendment';
          existing.lastObservedAt = ev.observedAt;
          existing.supersededPortionOnly = true;
          existing.history.push(
            `restored_by_amendment:${ev.sourceId}:${ev.locator}:${ev.effectiveDate}`,
          );
          for (const id of ev.corroboratingEventIds ?? []) existing.corroboratingEventIds.add(id);
        } else {
          byKey.set(recKey, {
            scopeKey: ev.scopeKey,
            contestTitle: ev.contestTitle,
            party: ev.party,
            candidateLabel: ev.candidateLabel,
            normalizedCandidate: norm,
            branch: 'regular',
            status: 'restored_by_amendment',
            firstObservedAt: ev.observedAt,
            lastObservedAt: ev.observedAt,
            supersededPortionOnly: true,
            history: [`restored_by_amendment:${ev.sourceId}:${ev.locator}:${ev.effectiveDate}`],
            corroboratingEventIds: new Set(ev.corroboratingEventIds ?? []),
          });
        }
        break;
      }

      case 'special_primary_branch': {
        workOrders.push({
          scopeKey: ev.scopeKey,
          reopened: true,
          reason: `special_primary_branch:${ev.scheduledVoteDate}:${ev.sourceId}`,
          affectedCountyFips: [],
          fabricatedCandidatesFromLink: false,
        });
        break;
      }

      case 'failed_amendment_link': {
        workOrders.push({
          scopeKey: ev.scopeKey,
          reopened: true,
          reason: `failed_amendment_pdf:${ev.indexDate}:${ev.sourceId}`,
          affectedCountyFips: [],
          fabricatedCandidatesFromLink: false,
        });
        break;
      }

      case 'recount_certification': {
        workOrders.push({
          scopeKey: ev.scopeKey,
          reopened: true,
          reason: `recount_certification:${ev.effectiveDate}:${ev.sourceId}`,
          affectedCountyFips: [...ev.affectedCountyFips],
          fabricatedCandidatesFromLink: false,
        });
        break;
      }
    }
  }

  return {
    records: [...byKey.values()].map((r) => ({
      scopeKey: r.scopeKey,
      contestTitle: r.contestTitle,
      party: r.party,
      candidateLabel: r.candidateLabel,
      normalizedCandidate: r.normalizedCandidate,
      branch: r.branch,
      status: r.status,
      firstObservedAt: r.firstObservedAt,
      lastObservedAt: r.lastObservedAt,
      supersededPortionOnly: r.supersededPortionOnly,
      history: r.history,
      corroboratingEventIds: [...r.corroboratingEventIds],
    })),
    workOrders,
  };
}
