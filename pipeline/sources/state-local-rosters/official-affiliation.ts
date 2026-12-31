// Only the party printed with a named serving official. Never infer from a race,
// a voter file, the party of a predecessor or the body's majority.
import { IsoDateSchema, PartySchema, looksPersonal } from '@citizenrun/shared';
import { filingParty } from '../../filings/status-map.ts';
import type { DirectoryHolder } from '../../stages/local/state.ts';
import { isAzPrecinctCommitteemenKey } from './az-precinct-committeemen.ts';
import { MD_MANUAL } from './md.ts';
import { PA_DCED_OFFICIALS } from './pa.ts';
import { paCycleStart, paEvidence } from './pa-statewide.ts';
import type { DirectoryRow } from './types.ts';

type Party = NonNullable<DirectoryHolder['roster_party']>;
const manualPage =
  /^https:\/\/msa\.maryland\.gov\/msa\/mdmanual\/(?:36loc|37mun)\/[a-z0-9]+\/html\/[a-z0-9]+\.html$/u;

type PartyLabelMap = Readonly<Record<string, string | null>> | 'standard';

const DRI_MAP: Readonly<Record<string, string | null>> = {
  d: 'democratic',
  dem: 'democratic',
  democrat: 'democratic',
  democratic: 'democratic',
  r: 'republican',
  rep: 'republican',
  republican: 'republican',
  i: 'independent',
  ind: 'independent',
  indep: 'independent',
  independent: 'independent',
};

const DRIL_MAP: Readonly<Record<string, string | null>> = {
  ...DRI_MAP,
  l: 'libertarian',
  lib: 'libertarian',
  libertarian: 'libertarian',
};

const CT_TOWN_MAP: Readonly<Record<string, string | null>> = {
  d: 'democratic',
  r: 'republican',
  u: 'independent',
  unaffiliated: 'independent',
  uk: null,
};

const WI_BLUE_BOOK_MAP: Readonly<Record<string, string | null>> = {
  d: 'democratic',
  r: 'republican',
  i: 'independent',
  a: null,
};

const NY_COUNTY_MAP: Readonly<Record<string, string | null>> = {
  ...DRIL_MAP,
  c: 'conservative',
  con: 'conservative',
  conservative: 'conservative',
  wf: 'working_families',
  wfp: 'working_families',
  'working families': 'working_families',
  blk: null,
  blank: null,
};

/**
 * Single table mapping vetted public-office directory keys to their party-label rule.
 * State-ambiguous short codes (`I`, `L`, `C`, `CON`, `U`, `UK`, `A`, `BLK`) stay scoped to the
 * readers whose source defines them.
 */
const PUBLIC_PARTY_READERS: Readonly<Record<string, PartyLabelMap>> = {
  'la-sos-judges': 'standard',
  'la-sos-local-officials': 'standard',
  'la-sos-municipal-mayors': 'standard',
  'la-sos-sheriff': 'standard',
  'la-sos-clerk': 'standard',
  'la-sos-assessor': 'standard',
  'la-sos-coroner': 'standard',
  'oh-ccao-county-officials': DRIL_MAP,
  'oh-stark-elected-officials': DRI_MAP,
  'oh-trumbull-townships': DRI_MAP,
  'oh-medina-officials': DRI_MAP,
  'ok-seb-county-officers': DRIL_MAP,
  'ia-isaca-auditors': DRI_MAP,
  'in-acccind-clerks': DRI_MAP,
  'il-ilsaap-states-attorneys': DRI_MAP,
  'il-17161-elected-officials': DRI_MAP,
  'nm-sos-county-clerks': DRIL_MAP,
  'mi-macomb-townships': DRIL_MAP,
  'mi-livingston-townships': DRIL_MAP,
  'mi-macomb-school-boards': DRIL_MAP,
  'mo-sos-county-officials': DRIL_MAP,
  'ks-ike-lab-county-officers': DRIL_MAP,
  'ct-sots-town-clerks': CT_TOWN_MAP,
  'ct-sots-registrars': CT_TOWN_MAP,
  'wi-county-constitutional-officers': WI_BLUE_BOOK_MAP,
  'md-msa-circuit-judges': DRI_MAP,
  'md-msa-court-officers': DRI_MAP,
  'ny-monroe-legislature': NY_COUNTY_MAP,
  'nyc-council': DRIL_MAP,
};

const PUBLIC_PARTY_PATTERNS: readonly (readonly [RegExp, PartyLabelMap])[] = [
  [/^ok-\d{5}-officials$/u, DRIL_MAP],
  [/^ia-\d{5}-/u, DRI_MAP],
  [/^il-\d{5}-townships$/u, DRI_MAP],
];

function publicPartyRule(directory: string): PartyLabelMap | null {
  if (Object.hasOwn(PUBLIC_PARTY_READERS, directory)) {
    return PUBLIC_PARTY_READERS[directory] ?? null;
  }
  for (const [pattern, rule] of PUBLIC_PARTY_PATTERNS) {
    if (pattern.test(directory)) return rule;
  }
  return null;
}

const EXCLUDED_PARTY_READERS: ReadonlySet<string> = new Set([
  'va-vsa-sheriffs',
  'la-sos-dpec',
  'la-sos-rpec',
  'la-sos-rscc',
  'la-sos-rpec-district',
  'la-sos-dpec-district',
  'ca-dem-delegates',
  'ct-town-committee-certificates',
  'ct-town-site-party-committees',
  'ct-town-committees',
  'ct-republican-town-committee-chairs',
  'ct-democratic-town-committee-chairs',
  'ma-democratic-local-committee-chairs',
  'ma-republican-local-committee-chairs',
  'ma-republican-state-committee',
  'ma-democratic-state-committee',
  'ma-boston-democratic-ward-committees',
  'ma-boston-republican-ward-committees',
  'ma-cambridge-democratic-ward-committees',
  'nj-somerset-board-democratic-committee',
  'nj-somerset-board-republican-committee',
  'pa-state-committee',
]);

const PARTY_COMMITTEE_DIRECTORY_RE =
  /(?:^la-sos-[dr]pec$|-precinct-chairs$|-county-chairs$|-precinct-committee$|-central-committee$|-elected-pcos$|-(?:dem|rep|republican|democratic)-pcos$|-pcos$|-pcp$|-(?:republican|democratic)-committee$|-county-committee$|-state-committee$|-executive-committee$|-party-committee$|-precinct-committeemen$|^mt-democratic-county-officers$|^wa-republican-county-officers$|^tx-democratic-chairs$|-precinct-delegates$|-committeepersons?$)/u;

/** True when `directory` is a political party committee reader whose rows belong on party posts only. */
export function isPartyCommitteeDirectory(directory: string): boolean {
  const trimmed = directory.trim().toLowerCase();
  if (trimmed === '') return false;
  if (publicPartyRule(trimmed) !== null) return false;
  return PARTY_COMMITTEE_DIRECTORY_RE.test(trimmed);
}

/** True when `directory` is a public-office reader whose printed party passes the unified gate. */
export function isPublicPartyReader(directory: string): boolean {
  if (publicPartyRule(directory) !== null) return true;
  const trimmed = directory.trim();
  return (
    trimmed !== '' &&
    trimmed !== 'unverified' &&
    trimmed !== MD_MANUAL.key &&
    trimmed !== PA_DCED_OFFICIALS.key &&
    !EXCLUDED_PARTY_READERS.has(trimmed) &&
    !isAzPrecinctCommitteemenKey(trimmed) &&
    !isPartyCommitteeDirectory(trimmed)
  );
}

function mapReaderParty(raw: string, rule: PartyLabelMap): Party | null {
  const cleaned = raw.trim().replace(/\s+/gu, ' ');
  if (cleaned === '') return null;
  const candidate =
    rule === 'standard'
      ? filingParty(cleaned)
      : Object.hasOwn(rule, cleaned.toLowerCase())
        ? (rule[cleaned.toLowerCase()] ?? null)
        : null;
  if (candidate === null) return null;
  const parsed = PartySchema.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}

export function officialPartyLabel(row: DirectoryRow): Party | null {
  if (row.directory === MD_MANUAL.key && row.selection === 'elected')
    return row.party === 'D' ? 'democratic' : row.party === 'R' ? 'republican' : null;
  if (row.directory === PA_DCED_OFFICIALS.key && row.selection !== 'appointed') {
    if (row.party === 'Democrat' || row.party === 'Democratic') return 'democratic';
    if (row.party === 'Republican') return 'republican';
    if (row.party === 'Independent') return 'independent';
    return null;
  }
  if (row.party === null) return null;
  if (!isPublicPartyReader(row.directory)) return null;
  const rule = publicPartyRule(row.directory) ?? 'standard';
  return mapReaderParty(row.party, rule);
}

function maryland(row: DirectoryHolder, name: string): Party | null {
  // A previous read retained the entire member line but not the separate label.
  // Accept "Name (D)", "Name, (D)", and "Name, Esq. (R)" forms.
  if (
    !manualPage.test(row.source_url) ||
    !row.quote.startsWith(name) ||
    row.quote.match(/\([A-Z]\)/gu)?.length !== 1
  )
    return null;
  const marker =
    /^(?:,?\s+(?:Esq\.?|M\.D\.|Ph\.D\.|D\.D\.S\.|CPA|P\.E\.|Jr\.?|Sr\.?|II|III|IV))?,?\s+\(([DR])\)(?:,|\s|$)/iu.exec(
      row.quote.slice(name.length),
    );
  const year = /\b(\d{4})\s*\.?$/u.exec(row.quote)?.[1];
  if (!marker || (year && year !== row.term_end?.slice(0, 4))) return null;
  const party = (marker[1] ?? '').toUpperCase() === 'D' ? 'democratic' : 'republican';
  return row.roster_party === undefined || row.roster_party === party ? party : null;
}

const paKinds = new Map([
  ['county', ['COUNTY, Counties']],
  ['borough', ['BORO, Boroughs', 'BOROUGH, Boroughs']],
  ['city', ['CITY, Cities']],
  ['town', ['TOWN, Towns']],
  [
    'township',
    [
      'TWP, First Class Townships',
      'TWP, Second Class Townships',
      'TOWNSHIP, First Class Townships',
      'TOWNSHIP, Second Class Townships',
    ],
  ],
]);

function pennsylvania(row: DirectoryHolder, name: string, today: string): Party | null {
  // Require an actual political-affiliation column and its exact place in the
  // report. Statewide workbook rows are validated against each person's own
  // running term and edit day; county-only CSV rows require an edit on or after
  // the first Monday of January of the current municipal cycle.
  if (
    row.source_url !== PA_DCED_OFFICIALS.url ||
    !row.roster_party ||
    !row.as_of ||
    !IsoDateSchema.safeParse(row.as_of).success ||
    row.as_of > row.read_on ||
    !row.office_title ||
    !row.unit_kind ||
    !row.term_end ||
    !/^\d{4}$/u.test(row.term_end)
  )
    return null;
  if (row.quote.includes(' … ')) {
    // Statewide workbook. Recheck the official code and municipal class,
    // county review holds, per-person term window and exact update date before
    // crediting the party column.
    const source = paEvidence(row.quote, today)?.row;
    return source?.holder?.full === name &&
      source.holder.first === row.first &&
      source.holder.last === row.last &&
      source.holder.middle === row.middle &&
      source.holder.suffix === row.suffix &&
      source.unit.name === row.unit_name &&
      source.unit.kind === row.unit_kind &&
      source.officeTitle === row.office_title &&
      source.asOf === row.as_of &&
      source.termEnd === row.term_end &&
      source.role === row.role &&
      row.seat === null &&
      officialPartyLabel(source) === row.roster_party
      ? row.roster_party
      : null;
  }
  // County-only CSV verification requires an edit in the current municipal cycle and narrower role list.
  if (row.as_of < paCycleStart(today)) return null;
  if (!/^(?:Mayor \/ Executive|Council Member|Commissioner|Supervisor)$/u.test(row.office_title))
    return null;
  const labels =
    row.roster_party === 'democratic'
      ? ['Democrat', 'Democratic']
      : row.roster_party === 'republican'
        ? ['Republican']
        : row.roster_party === 'independent'
          ? ['Independent']
          : [];
  const prefixes = paKinds.get(row.unit_kind);
  return prefixes?.some((suffix) =>
    labels.some(
      (label) =>
        row.quote ===
        [row.unit_name + ' ' + suffix, row.office_title, name, label, row.term_end].join(', '),
    ),
  )
    ? row.roster_party
    : null;
}

export function verifiedOfficialParty(
  row: DirectoryHolder,
  state: string | undefined,
  today: string,
  checkedAt: string,
  refreshDays: number,
): Party | null {
  const termExpired =
    row.term_end !== null &&
    (row.term_end.length === 4
      ? row.term_end < today.slice(0, 4)
      : row.term_end <= today.slice(0, row.term_end.length));
  if (
    !row.name ||
    !row.unit_kind ||
    !row.term_end ||
    termExpired ||
    !/^(?:20\d{2})(?:-(?:0[1-9]|1[012]))?$/u.test(row.term_end) ||
    row.term_start !== null ||
    row.read_on > today ||
    row.read_on !== checkedAt.slice(0, 10) ||
    !(Date.parse(today) - Date.parse(row.read_on) <= refreshDays * 86400000) ||
    row.saved_at !== undefined ||
    looksPersonal(row.quote) ||
    /\b(?:appointed|acting|interim|former|elect|resigned|vacant)\b/iu.test(row.quote)
  )
    return null;
  if (state === 'MD' && row.directory === MD_MANUAL.key) return maryland(row, row.name);
  if (state === 'PA' && row.directory === PA_DCED_OFFICIALS.key)
    return pennsylvania(row, row.name, today);
  return null;
}
