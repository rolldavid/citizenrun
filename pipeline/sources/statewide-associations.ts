// Second-source readers for statewide executive officeholders from five public association and
// reference directories: NGA (governors), NLGA (lieutenant governors), NASS (secretaries of state),
// NASDA (agriculture commissioners/secretaries), and Wikipedia (attorneys general).
// Strictly extracts state, office role, holder name, optional published party, and grounded quote;
// never retains personal contact fields, emails, phone numbers, or street addresses.
import { looksPersonal } from '@citizenrun/shared';
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../lib/runner.ts';
import { fetchBody, hasUnsafeComma, holderName, words } from './state-local-rosters/types.ts';
import type { HolderName } from './state-local-rosters/types.ts';

export const SOURCE_IDS = [
  'nga-governors',
  'nlga-lt-governors',
  'nass-secretaries',
  'nasda-agriculture',
  'wikipedia-attorneys-general',
] as const;
export type StatewideAssociationSourceId = (typeof SOURCE_IDS)[number];

export type StatewideOfficeRole =
  | 'governor'
  | 'lieutenant-governor'
  | 'secretary-of-state'
  | 'attorney-general'
  | 'agriculture-commissioner';

export type StatewideParty = 'democratic' | 'republican' | 'independent' | 'other';

export type StatewideAssociationHolder = {
  readonly sourceId: StatewideAssociationSourceId;
  readonly state: string;
  readonly role: StatewideOfficeRole;
  readonly holder: HolderName;
  readonly party: StatewideParty | null;
  readonly sourceUrl: string;
  readonly quote: string;
  readonly readOn: string;
};

export const STATEWIDE_ASSOCIATION_URLS: Readonly<Record<StatewideAssociationSourceId, string>> = {
  'nga-governors': 'https://www.nga.org/governors/',
  'nlga-lt-governors': 'https://nlga.us/lt-governors/',
  'nass-secretaries': 'https://www.nass.org/about-nass/members',
  'nasda-agriculture': 'https://www.nasda.org/about-nasda/members/',
  'wikipedia-attorneys-general':
    'https://en.wikipedia.org/wiki/List_of_current_United_States_attorneys_general',
};

const STATE_BY_NAME: ReadonlyMap<string, string> = new Map([
  ['alabama', 'AL'],
  ['alaska', 'AK'],
  ['arizona', 'AZ'],
  ['arkansas', 'AR'],
  ['california', 'CA'],
  ['colorado', 'CO'],
  ['connecticut', 'CT'],
  ['delaware', 'DE'],
  ['florida', 'FL'],
  ['georgia', 'GA'],
  ['hawaii', 'HI'],
  ['idaho', 'ID'],
  ['illinois', 'IL'],
  ['indiana', 'IN'],
  ['iowa', 'IA'],
  ['kansas', 'KS'],
  ['kentucky', 'KY'],
  ['louisiana', 'LA'],
  ['maine', 'ME'],
  ['maryland', 'MD'],
  ['massachusetts', 'MA'],
  ['michigan', 'MI'],
  ['minnesota', 'MN'],
  ['mississippi', 'MS'],
  ['missouri', 'MO'],
  ['montana', 'MT'],
  ['nebraska', 'NE'],
  ['nevada', 'NV'],
  ['new hampshire', 'NH'],
  ['new jersey', 'NJ'],
  ['new mexico', 'NM'],
  ['new york', 'NY'],
  ['north carolina', 'NC'],
  ['north dakota', 'ND'],
  ['ohio', 'OH'],
  ['oklahoma', 'OK'],
  ['oregon', 'OR'],
  ['pennsylvania', 'PA'],
  ['rhode island', 'RI'],
  ['south carolina', 'SC'],
  ['south dakota', 'SD'],
  ['tennessee', 'TN'],
  ['texas', 'TX'],
  ['utah', 'UT'],
  ['vermont', 'VT'],
  ['virginia', 'VA'],
  ['washington', 'WA'],
  ['west virginia', 'WV'],
  ['wisconsin', 'WI'],
  ['wyoming', 'WY'],
]);

const VALID_STATES: ReadonlySet<string> = new Set(STATE_BY_NAME.values());
const IsoDateSchema = z.iso.date();
const MAX_BYTES = 2_000_000;

const HONORIFIC_RE =
  /^(?:the\s+honorable|honorable|hon\.?|gov\.?|governor|lt\.?\s*gov\.?|lieutenant\s+governor|sec\.?|secretary(?:\s+of\s+(?:state|agriculture))?|commissioner|director|attorney\s+general|ag|dr\.?)\s+/iu;
const PARTY_SUFFIX_RE = /\s*\((D|R|I|DFL|Dem\.?|Rep\.?|Ind\.?)\)\s*$/iu;
const FOOTNOTE_RE = /\[[^\]]+\]/gu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|office|governor|secretary|attorney|commissioner|director|state|territory)\b/iu;

function resolveStateCode(raw: string): string | null {
  const cleaned = words(raw)
    .replace(FOOTNOTE_RE, '')
    .replace(/^(?:state|commonwealth)\s+of\s+/iu, '')
    .replace(/[:,-]+$/u, '')
    .trim();
  const upper = cleaned.toUpperCase();
  if (VALID_STATES.has(upper)) return upper;
  return STATE_BY_NAME.get(cleaned.toLowerCase()) ?? null;
}

function parseParty(raw: string | null | undefined): StatewideParty | null {
  if (!raw) return null;
  const cleaned = words(raw).replace(FOOTNOTE_RE, '').toLowerCase();
  if (/^(?:d|dem|democrat|democratic|dfl|democratic-farmer-labor)\b/u.test(cleaned)) {
    return 'democratic';
  }
  if (/^(?:r|rep|republican|gop)\b/u.test(cleaned)) {
    return 'republican';
  }
  if (/^(?:i|ind|independent|nonpartisan)\b/u.test(cleaned)) {
    return 'independent';
  }
  return null;
}

function cleanPersonName(raw: string): {
  readonly name: string;
  readonly party: StatewideParty | null;
} {
  let text = words(raw).replace(FOOTNOTE_RE, '').trim();
  let party: StatewideParty | null = null;
  const suffix = PARTY_SUFFIX_RE.exec(text);
  if (suffix?.[1]) {
    party = parseParty(suffix[1]);
    text = text.slice(0, suffix.index).trim();
  }
  let prev = '';
  while (text !== prev) {
    prev = text;
    text = text.replace(HONORIFIC_RE, '').trim();
  }
  text = text.replace(/\s*\([^)]*\)\s*$/u, '').trim();
  return { name: text, party };
}

function makeHolder(params: {
  readonly sourceId: StatewideAssociationSourceId;
  readonly state: string;
  readonly role: StatewideOfficeRole;
  readonly rawName: string;
  readonly rawParty?: string | null;
  readonly sourceUrl: string;
  readonly readOn: string;
  readonly roleLabel: string;
}): StatewideAssociationHolder | null {
  const { name, party: inlineParty } = cleanPersonName(params.rawName);
  if (name === '' || BLOCKED_NAME_RE.test(name) || looksPersonal(name)) return null;
  const parsed = holderName(name);
  if (
    parsed === null ||
    parsed.first === null ||
    parsed.last === null ||
    hasUnsafeComma(name, parsed)
  ) {
    return null;
  }
  const party = parseParty(params.rawParty) ?? inlineParty;
  const quote = `${params.state} | ${params.roleLabel} | ${parsed.full}`;
  if (looksPersonal(quote)) return null;
  return {
    sourceId: params.sourceId,
    state: params.state,
    role: params.role,
    holder: parsed,
    party,
    sourceUrl: params.sourceUrl,
    quote,
    readOn: params.readOn,
  };
}

function dedupeByState(
  rows: readonly StatewideAssociationHolder[],
): readonly StatewideAssociationHolder[] {
  const byState = new Map<string, StatewideAssociationHolder | null>();
  for (const row of rows) {
    const existing = byState.get(row.state);
    if (existing === undefined) {
      byState.set(row.state, row);
    } else if (existing !== null && existing.holder.full !== row.holder.full) {
      // Conflicting entries for the same state: withhold rather than guess.
      byState.set(row.state, null);
    }
  }
  return [...byState.values()]
    .filter((r): r is StatewideAssociationHolder => r !== null)
    .sort((a, b) => a.state.localeCompare(b.state));
}

function parseCardOrTableMembers(
  html: string,
  opts: {
    readonly sourceId: StatewideAssociationSourceId;
    readonly role: StatewideOfficeRole;
    readonly roleLabel: string;
    readonly sourceUrl: string;
    readonly readOn: string;
  },
): readonly StatewideAssociationHolder[] {
  if (!IsoDateSchema.safeParse(opts.readOn).success) return [];
  const $ = load(html);
  const found: StatewideAssociationHolder[] = [];

  // 1. Structured member cards (common on NGA, NLGA, NASS, NASDA WordPress/Drupal directories).
  const cards = $(
    '.governor-card, .member-card, .views-row, article, .card, .team-member, .directory-item, li.member',
  ).toArray();
  for (const el of cards) {
    const node = $(el);
    const stateText =
      words(
        node
          .find('.state, .member-state, .governor-state, .jurisdiction, [data-state]')
          .first()
          .text(),
      ) || words(node.attr('data-state') ?? '');
    const nameText = words(
      node.find('.name, .member-name, .governor-name, h2, h3, h4').first().text(),
    );
    const partyText = words(node.find('.party, .affiliation').first().text());
    let state = stateText ? resolveStateCode(stateText) : null;
    let candidateName = nameText;

    // Fallback when heading carries "Alaska: Mike Dunleavy" or "Mike Dunleavy — Alaska"
    if (state === null && nameText !== '') {
      const split = nameText.split(/\s*(?::|—|–|-|\|)\s*/u);
      if (split.length === 2) {
        const leftState = resolveStateCode(split[0] ?? '');
        const rightState = resolveStateCode(split[1] ?? '');
        if (leftState !== null && rightState === null) {
          state = leftState;
          candidateName = split[1] ?? '';
        } else if (rightState !== null && leftState === null) {
          state = rightState;
          candidateName = split[0] ?? '';
        }
      }
    }
    if (state === null || candidateName === '') continue;
    const holder = makeHolder({
      sourceId: opts.sourceId,
      state,
      role: opts.role,
      roleLabel: opts.roleLabel,
      rawName: candidateName,
      rawParty: partyText || null,
      sourceUrl: opts.sourceUrl,
      readOn: opts.readOn,
    });
    if (holder) found.push(holder);
  }

  // 2. HTML tables with State + Name columns.
  $('table').each((_, table) => {
    const headers = $(table)
      .find('tr')
      .first()
      .find('th, td')
      .toArray()
      .map((cell) => words($(cell).text()).toLowerCase());
    const stateIdx = headers.findIndex((h) => /\b(?:state|jurisdiction)\b/u.test(h));
    const nameIdx = headers.findIndex((h) =>
      /\b(?:name|governor|secretary|member|commissioner|director|official|incumbent|attorney\s+general)\b/u.test(
        h,
      ),
    );
    const partyIdx = headers.findIndex((h) => /\bparty\b/u.test(h));
    if (stateIdx < 0 || nameIdx < 0 || stateIdx === nameIdx) return;

    $(table)
      .find('tr')
      .slice(1)
      .each((__, tr) => {
        const cells = $(tr).children('th, td').toArray();
        const rawState = words($(cells[stateIdx]).text());
        const rawName = words($(cells[nameIdx]).text());
        const rawParty = partyIdx >= 0 ? words($(cells[partyIdx]).text()) : null;
        const state = resolveStateCode(rawState);
        if (state === null || rawName === '') return;
        const holder = makeHolder({
          sourceId: opts.sourceId,
          state,
          role: opts.role,
          roleLabel: opts.roleLabel,
          rawName,
          rawParty,
          sourceUrl: opts.sourceUrl,
          readOn: opts.readOn,
        });
        if (holder) found.push(holder);
      });
  });

  return dedupeByState(found);
}

/** Parses National Governors Association (`nga.org`) governors directory HTML. */
export function parseNgaGovernorsHtml(
  html: string,
  opts: { readonly sourceUrl: string; readonly readOn: string },
): readonly StatewideAssociationHolder[] {
  return parseCardOrTableMembers(html, {
    sourceId: 'nga-governors',
    role: 'governor',
    roleLabel: 'Governor',
    ...opts,
  });
}

/** Parses National Lieutenant Governors Association (`nlga.us`) directory HTML. */
export function parseNlgaLtGovernorsHtml(
  html: string,
  opts: { readonly sourceUrl: string; readonly readOn: string },
): readonly StatewideAssociationHolder[] {
  return parseCardOrTableMembers(html, {
    sourceId: 'nlga-lt-governors',
    role: 'lieutenant-governor',
    roleLabel: 'Lieutenant Governor',
    ...opts,
  });
}

/** Parses National Association of Secretaries of State (`nass.org`) directory HTML. */
export function parseNassSecretariesHtml(
  html: string,
  opts: { readonly sourceUrl: string; readonly readOn: string },
): readonly StatewideAssociationHolder[] {
  return parseCardOrTableMembers(html, {
    sourceId: 'nass-secretaries',
    role: 'secretary-of-state',
    roleLabel: 'Secretary of State',
    ...opts,
  });
}

/** Parses National Association of State Departments of Agriculture (`nasda.org`) directory HTML. */
export function parseNasdaAgricultureHtml(
  html: string,
  opts: { readonly sourceUrl: string; readonly readOn: string },
): readonly StatewideAssociationHolder[] {
  return parseCardOrTableMembers(html, {
    sourceId: 'nasda-agriculture',
    role: 'agriculture-commissioner',
    roleLabel: 'Agriculture Commissioner',
    ...opts,
  });
}

/** Parses Wikipedia's List of Current United States Attorneys General wikitable HTML. */
export function parseWikipediaAttorneysGeneralHtml(
  html: string,
  opts: { readonly sourceUrl: string; readonly readOn: string },
): readonly StatewideAssociationHolder[] {
  if (!IsoDateSchema.safeParse(opts.readOn).success) return [];
  const $ = load(html);
  const found: StatewideAssociationHolder[] = [];
  $('table.wikitable, table').each((_, table) => {
    const headerRow = $(table).find('tr').first();
    const headers = headerRow
      .find('th')
      .toArray()
      .map((th) => words($(th).text()).replace(FOOTNOTE_RE, '').toLowerCase());
    const stateIdx = headers.findIndex(
      (h) => /^state(?:\s+or\s+territory)?$/u.test(h) || h === 'jurisdiction',
    );
    const nameIdx = headers.findIndex((h) =>
      /^(?:attorney\s+general|name|officeholder|incumbent)$/u.test(h),
    );
    const partyIdx = headers.findIndex((h) => /^party$/u.test(h));
    if (stateIdx < 0 || nameIdx < 0) return;

    $(table)
      .find('tr')
      .slice(1)
      .each((__, tr) => {
        const cells = $(tr).children('th, td').toArray();
        if (cells.length <= Math.max(stateIdx, nameIdx)) return;
        const rawState = words($(cells[stateIdx]).text());
        const rawName = words($(cells[nameIdx]).text());
        // Skip explicitly acting/interim attorneys general.
        if (/\b(?:acting|interim|vacant)\b/iu.test(rawName)) return;
        const state = resolveStateCode(rawState);
        if (state === null) return;
        const rawParty = partyIdx >= 0 ? words($(cells[partyIdx]).text()) : null;
        const holder = makeHolder({
          sourceId: 'wikipedia-attorneys-general',
          state,
          role: 'attorney-general',
          roleLabel: 'Attorney General',
          rawName,
          rawParty,
          sourceUrl: opts.sourceUrl,
          readOn: opts.readOn,
        });
        if (holder) found.push(holder);
      });
  });
  return dedupeByState(found);
}

const PARSERS: Readonly<
  Record<
    StatewideAssociationSourceId,
    (
      html: string,
      opts: { readonly sourceUrl: string; readonly readOn: string },
    ) => readonly StatewideAssociationHolder[]
  >
> = {
  'nga-governors': parseNgaGovernorsHtml,
  'nlga-lt-governors': parseNlgaLtGovernorsHtml,
  'nass-secretaries': parseNassSecretariesHtml,
  'nasda-agriculture': parseNasdaAgricultureHtml,
  'wikipedia-attorneys-general': parseWikipediaAttorneysGeneralHtml,
};

export type StatewideAssociationsRead = {
  readonly holders: readonly StatewideAssociationHolder[];
  readonly counts: Readonly<Record<StatewideAssociationSourceId, number>>;
  readonly failures: readonly {
    readonly sourceId: StatewideAssociationSourceId;
    readonly reason: string;
  }[];
};

/** Fetches and parses the statewide association second-source pages. */
export async function readStatewideAssociations(
  ctx: RunContext,
  opts?: { readonly sources?: readonly StatewideAssociationSourceId[] },
): Promise<StatewideAssociationsRead> {
  const selected = opts?.sources ?? SOURCE_IDS;
  const holders: StatewideAssociationHolder[] = [];
  const counts: Record<StatewideAssociationSourceId, number> = {
    'nga-governors': 0,
    'nlga-lt-governors': 0,
    'nass-secretaries': 0,
    'nasda-agriculture': 0,
    'wikipedia-attorneys-general': 0,
  };
  const failures: { readonly sourceId: StatewideAssociationSourceId; readonly reason: string }[] =
    [];

  for (const sourceId of selected) {
    const url = STATEWIDE_ASSOCIATION_URLS[sourceId];
    const page = await fetchBody(ctx, url, { class: 'adapter', state: 'US', maxBytes: MAX_BYTES });
    if (page.kind !== 'ok') {
      failures.push({ sourceId, reason: page.kind });
      continue;
    }
    const html = Buffer.from(page.bytes).toString('utf8');
    const parsed = PARSERS[sourceId](html, { sourceUrl: page.finalUrl, readOn: ctx.today });
    counts[sourceId] = parsed.length;
    if (parsed.length === 0) {
      failures.push({ sourceId, reason: 'format' });
      continue;
    }
    holders.push(...parsed);
  }

  return { holders, counts, failures };
}
