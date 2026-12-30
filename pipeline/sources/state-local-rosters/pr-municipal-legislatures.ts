// Puerto Rico 78 Municipal Legislatures & Mayoral Returns (CEEPR XML) + Municipal Roster
// (Caguas & Guaynabo) parser and election-option crosswalk.
//
// Enforces critical Puerto Rico accuracy and privacy rules:
// - Parses CEEPR 2024 XML (`LEGISLADORES_MUNICIPALES_Municipios.xml` and `ALCALDES_Municipios.xml`)
//   covering all 78 municipalities while deduplicating identical `<name><es>` / `<name><en>` fields
//   so vote options are never doubled.
// - Keys ballot options by `(electionId, officeKind, municipality, ballotSortKey)` — never treating
//   ballot order as a cross-year person identifier, and NEVER inferring municipal legislature
//   winners from simple vote ranking (statutory minority-representation allocation applies).
// - Parses Caguas (`caguas.gov.pr/legislatura-municipal-de-caguas/`) and Guaynabo
//   (`guaynabocity.gov.pr/legislatura-municipal/`) HTML rosters (16 legislators each), stopping
//   cleanly before staff sections, handling legislators without `Hon.` honorifics, preserving
//   stand-alone leadership vacancy markers without subtracting seated legislators, preserving
//   Spanish accents and dual/compound surnames, and stripping ALL personal contact data.
import { looksPersonal } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type DirectorySource,
} from './types.ts';

export const PR_MUNICIPAL_LEGISLATURES: DirectorySource = {
  key: 'pr-municipal-legislatures',
  state: 'PR',
  name: 'Puerto Rico Municipal Legislatures Official Rosters',
  publisher: 'Puerto Rico Municipal Governments (Caguas & Guaynabo)',
  url: 'https://caguas.gov.pr/legislatura-municipal-de-caguas/',
  hosts: ['caguas.gov.pr', 'www.guaynabocity.gov.pr'],
  form: 'html',
  cadence: 'monthly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-26',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'selection'],
  notes:
    'Reads Puerto Rico municipal legislature rosters (Caguas and Guaynabo), preserving Spanish accents and compound surnames while stripping all personal contact data and stopping before staff sections.',
};

export const PR_MUNICIPALITY_COUNT = 78 as const;

export const PR_CEEPUR_URLS = Object.freeze({
  legisladoresMunicipales2024:
    'https://elecciones2024.ceepur.org/Escrutinio_General_123/data/LEGISLADORES_MUNICIPALES_Municipios.xml',
  alcaldes2024:
    'https://elecciones2024.ceepur.org/Escrutinio_General_123/data/ALCALDES_Municipios.xml',
});

export const PR_MUNICIPAL_ROSTER_URLS = Object.freeze({
  caguas: 'https://caguas.gov.pr/legislatura-municipal-de-caguas/',
  guaynabo: 'https://www.guaynabocity.gov.pr/legislatura-municipal/',
});

export type PrOfficeKind = 'legislador_municipal' | 'alcalde';

export type PrCeepurOption = {
  readonly optionKey: string;
  readonly electionId: string;
  readonly officeKind: PrOfficeKind;
  readonly municipality: string;
  readonly ballotSortKey: string;
  readonly partyLabel: string | null;
  readonly votes: number;
  readonly publicName: string;
};

export type PrCeepurMunicipalityGroup = {
  readonly groupIndex: number;
  readonly officeKind: PrOfficeKind;
  readonly municipality: string;
  readonly returnedFilename: string | null;
  readonly publisherTime: string | null;
  readonly options: readonly PrCeepurOption[];
  /** Municipal legislators cannot be inferred from raw vote ranking under PR electoral law. */
  readonly winnerInferredFromVoteRank: false;
};

export type PrCeepurXmlParseResult = {
  readonly electionId: string;
  readonly officeKind: PrOfficeKind;
  readonly publisherTime: string | null;
  readonly groups: readonly PrCeepurMunicipalityGroup[];
  readonly totalOptions: number;
  readonly duplicateBallotKeysRejected: number;
};

/**
 * Parses a CEEPR municipal XML return (`LEGISLADORES_MUNICIPALES_Municipios.xml` or
 * `ALCALDES_Municipios.xml`) across all 78 Puerto Rico municipalities.
 * Reads `<name><es>` once (verifying `<name><en>` does not double-emit the option) and preserves
 * Spanish accents and compound surnames.
 */
export function parsePrCeepurMunicipalXml(
  xml: string,
  opts: { readonly electionId: string; readonly officeKind: PrOfficeKind },
): PrCeepurXmlParseResult {
  const $ = load(xml, { xmlMode: true });
  const publisherTime = words($('date').first().text()) || null;
  const groups: PrCeepurMunicipalityGroup[] = [];
  let totalOptions = 0;
  let duplicateBallotKeysRejected = 0;

  $('group').each((idx, groupEl) => {
    const municipality = words($(groupEl).find('> name > description > es').first().text());
    if (municipality === '') return;
    const returnedFilename = words($(groupEl).find('> name > link > es').first().text()) || null;
    const seenBallotKeys = new Set<string>();
    const options: PrCeepurOption[] = [];

    $(groupEl)
      .find('> option')
      .each((_, optEl) => {
        const ballotSortKey = words($(optEl).find('> ballotSortKey').first().text());
        const nameEs = words($(optEl).find('> name > es').first().text());
        const nameEn = words($(optEl).find('> name > en').first().text());
        const publicName = nameEs || nameEn;
        const votesRaw = words($(optEl).find('> votes').first().text());
        const partyLabel = words($(optEl).find('> peini > es').first().text()) || null;

        if (ballotSortKey === '' || publicName === '' || !/^\d+$/u.test(votesRaw)) return;
        if (seenBallotKeys.has(ballotSortKey)) {
          duplicateBallotKeysRejected += 1;
          return;
        }
        seenBallotKeys.add(ballotSortKey);
        const optionKey = `${opts.electionId}|${opts.officeKind}|${municipality}|${ballotSortKey}`;
        options.push({
          optionKey,
          electionId: opts.electionId,
          officeKind: opts.officeKind,
          municipality,
          ballotSortKey,
          partyLabel,
          votes: Number(votesRaw),
          publicName,
        });
        totalOptions += 1;
      });

    groups.push({
      groupIndex: idx + 1,
      officeKind: opts.officeKind,
      municipality,
      returnedFilename,
      publisherTime,
      options,
      winnerInferredFromVoteRank: false,
    });
  });

  return {
    electionId: opts.electionId,
    officeKind: opts.officeKind,
    publisherTime,
    groups,
    totalOptions,
    duplicateBallotKeysRejected,
  };
}

const CONTACT_SCRUB_RE =
  /(?:\S+@\S+|\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}|\b(?:Ext\.?|Tel\.?|Teléfono|Correo|Email|Fax)\s*:?\s*[^\n,|]+|\b(?:P\.?\s*O\.?\s*Box|Apartado|Calle|Ave\.?|Avenida|Urb\.?|Urbanización)\b.*$)/giu;

const STAFF_SECTION_STOP_RE =
  /^(?:personal(?:\s+administrativo)?|secretar[íi]a(?:\s+de\s+la\s+legislatura)?|administraci[óo]n|empleados|equipo\s+de\s+trabajo|directorio\s+administrativo|staff|oficina\s+del\s+secretario)$/iu;

const HONORIFIC_PREFIX_RE =
  /^(?:Hon\.?|Honorable|Sr\.?|Sra\.?|Lcdo\.?|Lcda\.?|Dr\.?|Dra\.?|Ing\.?)\s+/iu;

const LEADERSHIP_ROLE_RE =
  /\b(President[ea](?:\s+de\s+la\s+Legislatura)?|Vicepresident[ea]|Portavoz(?:\s+de\s+(?:la\s+)?(?:Mayor[íi]a|Minor[íi]a))?|Portavoz\s+Altern[oa]|Legislador(?:a)?\s+Municipal)\b/iu;

const VACANT_MARKER_RE = /^(?:vacante|vacant|puesto\s+vacante|cargo\s+vacante)$/iu;

export type PrLegislatureRosterResult = {
  readonly municipality: string;
  readonly rows: readonly DirectoryRow[];
  readonly leadershipVacancyMarkers: number;
  readonly stoppedBeforeStaff: boolean;
  readonly droppedContactCount: number;
};

/**
 * Parses a Puerto Rico municipal legislature roster page (such as Caguas or Guaynabo, 16
 * legislators each). Stops before staff/secretariat sections, handles legislators listed without
 * `Hon.`, preserves Spanish accents and dual family names, retains stand-alone leadership vacancy
 * markers without subtracting seated legislators, and strips all personal contact text.
 */
export function parsePrMunicipalLegislatureRosterHtml(
  html: string,
  opts: {
    readonly municipality: string;
    readonly sourceUrl: string;
    readonly readOn: string;
    readonly asOf?: string | null;
  },
): PrLegislatureRosterResult {
  const $ = load(html);
  const rawRows: DirectoryRow[] = [];
  const seen = new Set<string>();
  let leadershipVacancyMarkers = 0;
  let stoppedBeforeStaff = false;
  let droppedContactCount = 0;

  // Walk headings, cards, table rows, and list items in document order so staff stop-headings
  // halt extraction cleanly.
  const nodes = $('h1, h2, h3, h4, .legislator-card, .member-card, tr, li').toArray();
  for (const el of nodes) {
    const tag = (el.tagName || '').toLowerCase();
    const rawText = words($(el).text());
    if (rawText === '') continue;

    if (tag === 'h1' || tag === 'h2' || tag === 'h3' || tag === 'h4') {
      if (STAFF_SECTION_STOP_RE.test(rawText)) {
        stoppedBeforeStaff = true;
        break;
      }
      continue;
    }

    // If a container itself begins with a staff section title, stop immediately.
    if (STAFF_SECTION_STOP_RE.test(rawText)) {
      stoppedBeforeStaff = true;
      break;
    }

    // Stand-alone vacancy marker near leadership (e.g. Guaynabo) is counted separately without
    // subtracting seated legislators.
    if (VACANT_MARKER_RE.test(rawText)) {
      leadershipVacancyMarkers += 1;
      continue;
    }

    // Ignore container wrappers that hold nested list/card items.
    if ($(el).find('.legislator-card, .member-card, tr, li').length > 0) continue;

    const hadContact =
      /@|\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/u.test(rawText) || looksPersonal(rawText);
    const nameEl = $(el).find('.name, .legislator-name, strong, td:first-child').first();
    const candidateSource = words(nameEl.text()) || rawText;
    const roleMatch = LEADERSHIP_ROLE_RE.exec(rawText);
    const role = roleMatch?.[1] ? words(roleMatch[1]) : null;

    let cleanName = words(
      candidateSource
        .replace(CONTACT_SCRUB_RE, ' ')
        .replace(LEADERSHIP_ROLE_RE, ' ')
        .replace(/\s*[-–—|,]\s*$/u, ''),
    );
    // Strip leading honorifics while keeping Spanish accents and compound surnames intact.
    while (HONORIFIC_PREFIX_RE.test(cleanName)) {
      cleanName = cleanName.replace(HONORIFIC_PREFIX_RE, '').trim();
    }
    if (cleanName === '' || VACANT_MARKER_RE.test(cleanName)) {
      if (VACANT_MARKER_RE.test(cleanName)) leadershipVacancyMarkers += 1;
      continue;
    }
    if (
      /\b(?:secretari[oa]|administrador|director|ayudante|oficial\s+administrativo)\b/iu.test(
        rawText,
      )
    ) {
      continue;
    }

    const parsed = holderName(cleanName);
    if (parsed === null || parsed.first === null || parsed.last === null) continue;

    const dedupeKey = parsed.full
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/gu, '')
      .toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const row = directoryRow({
      directory: 'pr-municipal-legislatures',
      unit: {
        state: 'PR',
        kind: 'city',
        name: opts.municipality,
        county: opts.municipality,
      },
      officeTitle: 'Legislador Municipal',
      bodyName: `Legislatura Municipal de ${opts.municipality}`,
      holder: { ...parsed, full: cleanName },
      role,
      selection: 'elected',
      sourceUrl: opts.sourceUrl,
      quote: `${opts.municipality} | Legislatura Municipal | ${cleanName}${role ? ` (${role})` : ''}`,
      readOn: opts.readOn,
      asOf: opts.asOf ?? null,
    });
    if (rowCarriesContact(row)) {
      droppedContactCount += 1;
      continue;
    }
    if (hadContact) droppedContactCount += 1;
    rawRows.push(row);
  }

  const cleaned = cleanRows(rawRows);
  return {
    municipality: opts.municipality,
    rows: cleaned.rows,
    leadershipVacancyMarkers,
    stoppedBeforeStaff,
    droppedContactCount: droppedContactCount + cleaned.droppedContact,
  };
}

const STOP_NAME_TOKENS: ReadonlySet<string> = new Set([
  'hon',
  'jr',
  'sr',
  'dr',
  'dra',
  'lcdo',
  'lcda',
  'de',
  'del',
  'la',
  'las',
  'los',
  'cpa',
]);

function nameTokens(raw: string): ReadonlySet<string> {
  const ascii = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/gu, '')
    .toUpperCase();
  const tokens = ascii.match(/[A-Z]+/gu) ?? [];
  return new Set(tokens.filter((t) => !STOP_NAME_TOKENS.has(t.toLowerCase())));
}

export type PrCrosswalkLead = {
  readonly rosterName: string;
  readonly municipality: string;
  readonly status: 'single_lead' | 'ambiguous' | 'unlinked';
  readonly matchedOptionKeys: readonly string[];
  /** Crosswalk is an identity review lead only; never copies predecessor party onto replacements. */
  readonly partyInheritedFromPredecessor: false;
};

/**
 * Screens municipal roster members against CEEPR ballot options restricted strictly to the SAME
 * municipality and office (`legislador_municipal`), requiring at least three overlapping name
 * tokens (or full token equality for two-token names).
 */
export function screenPrRosterAgainstOptions(
  rosterRows: readonly DirectoryRow[],
  options: readonly PrCeepurOption[],
): readonly PrCrosswalkLead[] {
  return rosterRows.map((row) => {
    const muni = row.unit.name;
    const holderName = row.holder?.full ?? '';
    const targetTokens = nameTokens(holderName);
    const sameMuniOptions = options.filter(
      (opt) =>
        opt.officeKind === 'legislador_municipal' &&
        opt.municipality.toLowerCase() === muni.toLowerCase(),
    );
    const hits: PrCeepurOption[] = [];
    for (const opt of sameMuniOptions) {
      const optTokens = nameTokens(opt.publicName);
      let overlap = 0;
      for (const tok of targetTokens) {
        if (optTokens.has(tok)) overlap += 1;
      }
      const minNeeded = Math.min(3, targetTokens.size, optTokens.size);
      if (minNeeded >= 2 && overlap >= minNeeded) {
        hits.push(opt);
      }
    }
    const status: PrCrosswalkLead['status'] =
      hits.length === 1 ? 'single_lead' : hits.length > 1 ? 'ambiguous' : 'unlinked';
    return {
      rosterName: holderName,
      municipality: muni,
      status,
      matchedOptionKeys: hits.map((h) => h.optionKey),
      partyInheritedFromPredecessor: false,
    };
  });
}

const PR_SUCCESSION_KEYWORDS_RE =
  /\b(vacante|renuncia|sustituci[óo]n|juramentaci[óo]n|acta\s+de\s+organizaci[óo]n)\b/giu;

/** Detects Spanish municipal resolution keywords that trigger a dated succession review. */
export function detectPrSuccessionKeywords(text: string): readonly string[] {
  const found = new Set<string>();
  for (const match of text.matchAll(PR_SUCCESSION_KEYWORDS_RE)) {
    const kw = match[1]?.toLowerCase();
    if (kw !== undefined) found.add(kw);
  }
  return [...found].sort();
}

/** Fetches and parses the verified Puerto Rico municipal legislature HTML rosters (Caguas & Guaynabo). */
export async function readPrMunicipalLegislatures(ctx: RunContext): Promise<DirectoryRead> {
  const targets: readonly { readonly municipality: string; readonly url: string }[] = [
    { municipality: 'Caguas', url: PR_MUNICIPAL_ROSTER_URLS.caguas },
    { municipality: 'Guaynabo', url: PR_MUNICIPAL_ROSTER_URLS.guaynabo },
  ];
  const rows: DirectoryRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 0;
  let droppedContact = 0;
  let lastFailure: Exclude<Awaited<ReturnType<typeof fetchBody>>, { kind: 'ok' }> | null = null;

  for (const target of targets) {
    const fetched = await fetchBody(ctx, target.url, {
      class: 'adapter',
      maxBytes: 8_000_000,
      state: 'PR',
    });
    if (fetched.kind !== 'ok') {
      lastFailure = fetched;
      if (fetched.kind === 'refused') refused.push(target.url);
      else failed.push(target.url);
      continue;
    }
    documents += 1;
    const html = new TextDecoder('utf-8').decode(fetched.bytes);
    const parsed = parsePrMunicipalLegislatureRosterHtml(html, {
      municipality: target.municipality,
      sourceUrl: fetched.finalUrl,
      readOn: ctx.today,
    });
    rows.push(...parsed.rows);
    droppedContact += parsed.droppedContactCount;
  }

  if (documents === 0 && lastFailure !== null) {
    return readFailure(PR_MUNICIPAL_LEGISLATURES.key, lastFailure);
  }
  const cleaned = cleanRows(rows);
  return {
    kind: 'ok',
    directory: PR_MUNICIPAL_LEGISLATURES.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, droppedContact + cleaned.droppedContact, 0),
    refused,
    failed,
    unreadLines: [],
  };
}
