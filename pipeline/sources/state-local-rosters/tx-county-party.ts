// Direct county party precinct chair rosters for counties in the reviewed Texas
// 2026 primary precinct map (Tex. Elec. Code §§ 171.022-.023). Incumbents and
// explicitly printed Vacant rows (when opted in); skip pending applications,
// captains, and all contact columns.
import { nameKey } from '@citizenrun/shared';
import type { BJurisdiction } from '@citizenrun/shared';
import type { CheerioAPI } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import type { VacancyRow } from '../../stages/local/holders.ts';
import type { DirectoryHolder } from '../../stages/local/state.ts';
import type { OfficeRefRow } from '../../stages/shared/office-ref.ts';
import { texasKey } from '../tx-precincts.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, HolderName } from './types.ts';

export type TxCountyPartyConfig = {
  readonly key: string;
  readonly county: string;
  readonly fips: string;
  readonly party: 'democratic' | 'republican';
  readonly partyLabel: 'Democratic' | 'Republican';
  readonly url: string;
  readonly host: string;
  readonly quotePrefix: string;
};

export const TX_DENTON_CFG: TxCountyPartyConfig = {
  key: 'tx-denton-republican-precinct-chairs',
  county: 'Denton',
  fips: '48121',
  party: 'republican',
  partyLabel: 'Republican',
  url: 'https://dentongop.org/our-party/precinct-chairs/',
  host: 'dentongop.org',
  quotePrefix: 'Precinct Chairs - Denton County GOP',
};

export const TX_MCLENNAN_CFG: TxCountyPartyConfig = {
  key: 'tx-mclennan-republican-precinct-chairs',
  county: 'McLennan',
  fips: '48309',
  party: 'republican',
  partyLabel: 'Republican',
  url: 'https://mclennanrepublicans.org/precinct-chairs/',
  host: 'mclennanrepublicans.org',
  quotePrefix: 'Precinct Chairs – McLennan County Republican Party',
};

export const TX_BASTROP_CFG: TxCountyPartyConfig = {
  key: 'tx-bastrop-republican-precinct-chairs',
  county: 'Bastrop',
  fips: '48021',
  party: 'republican',
  partyLabel: 'Republican',
  url: 'https://www.bastropctygop.com/about/precinct-chairs/',
  host: 'www.bastropctygop.com',
  quotePrefix: 'Precinct Chairs | Bastrop County Republican Party',
};

export const TX_COMAL_CFG: TxCountyPartyConfig = {
  key: 'tx-comal-democratic-precinct-chairs',
  county: 'Comal',
  fips: '48091',
  party: 'democratic',
  partyLabel: 'Democratic',
  url: 'https://www.comaldemocrats.org/precinct-chairs',
  host: 'www.comaldemocrats.org',
  quotePrefix: 'Precinct Chairs | Comal Democratic Party',
};

export const TX_BEXAR_GOP_CFG: TxCountyPartyConfig = {
  key: 'tx-bexar-republican-precinct-chairs',
  county: 'Bexar',
  fips: '48029',
  party: 'republican',
  partyLabel: 'Republican',
  url: 'https://bexargop.org/our-county-party/county-precinct-chairs/',
  host: 'bexargop.org',
  quotePrefix: 'Republican Party of Bexar County',
};

export const TX_BRAZOS_GOP_CFG: TxCountyPartyConfig = {
  key: 'tx-brazos-republican-precinct-chairs',
  county: 'Brazos',
  fips: '48041',
  party: 'republican',
  partyLabel: 'Republican',
  url: 'https://brazosgop.org/PrecinctChairs',
  host: 'brazosgop.org',
  quotePrefix: 'Republican Party of Brazos County Precinct Chairs',
};

export const TX_SMITH_GOP_CFG: TxCountyPartyConfig = {
  key: 'tx-smith-republican-precinct-chairs',
  county: 'Smith',
  fips: '48423',
  party: 'republican',
  partyLabel: 'Republican',
  url: 'https://smithcountytxgop.com/precinct-chairs/',
  host: 'smithcountytxgop.com',
  quotePrefix: 'Precinct Chairs – Smith County Republican Party',
};

export const TX_ELLIS_GOP_CFG: TxCountyPartyConfig = {
  key: 'tx-ellis-republican-precinct-chairs',
  county: 'Ellis',
  fips: '48139',
  party: 'republican',
  partyLabel: 'Republican',
  url: 'https://elliscountygop.org/precincts',
  host: 'elliscountygop.org',
  quotePrefix: 'Ellis County GOP Precinct Chairs',
};

export const TX_RANDALL_GOP_CFG: TxCountyPartyConfig = {
  key: 'tx-randall-republican-precinct-chairs',
  county: 'Randall',
  fips: '48381',
  party: 'republican',
  partyLabel: 'Republican',
  url: 'https://randallcountygop.com/precinct-chairs/',
  host: 'randallcountygop.com',
  quotePrefix: 'Precinct Chairs – Randall County GOP',
};

export const TX_KENDALL_GOP_CFG: TxCountyPartyConfig = {
  key: 'tx-kendall-republican-precinct-chairs',
  county: 'Kendall',
  fips: '48259',
  party: 'republican',
  partyLabel: 'Republican',
  url: 'https://www.kcrptx.com/precinct-chairs',
  host: 'www.kcrptx.com',
  quotePrefix: 'Precinct Chairs — Kendall County Republican Party',
};

export const TX_DENTON_DEM_CFG: TxCountyPartyConfig = {
  key: 'tx-denton-democratic-precinct-chairs',
  county: 'Denton',
  fips: '48121',
  party: 'democratic',
  partyLabel: 'Democratic',
  url: 'https://www.dentondemocrats.org/precinct-chairs',
  host: 'www.dentondemocrats.org',
  quotePrefix: 'Precinct Chairs - Denton County Democratic Party',
};

export const TX_COUNTY_PARTY_CONFIGS: readonly TxCountyPartyConfig[] = [
  TX_DENTON_CFG,
  TX_DENTON_DEM_CFG,
  TX_MCLENNAN_CFG,
  TX_BASTROP_CFG,
  TX_COMAL_CFG,
  TX_BEXAR_GOP_CFG,
  TX_BRAZOS_GOP_CFG,
  TX_SMITH_GOP_CFG,
  TX_ELLIS_GOP_CFG,
  TX_RANDALL_GOP_CFG,
  TX_KENDALL_GOP_CFG,
] as const;

const byKey = new Map(TX_COUNTY_PARTY_CONFIGS.map((c) => [c.key, c]));
const ROLE_PREFIX = 'Precinct Chair, Precinct ';
const SEP = ' … ';

export function txCountyPartyConfig(key: string): TxCountyPartyConfig | undefined {
  return byKey.get(key);
}

export function txCountyPartyUnitName(cfg: TxCountyPartyConfig): string {
  return cfg.county + ' County ' + cfg.partyLabel + ' Party';
}

export function txCountyPartyUnitKey(cfg: TxCountyPartyConfig): string {
  return 'party:TX:' + cfg.fips + ':' + cfg.party;
}

export function txCountyPartyPeriod(day: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/u.test(day) && day >= '2026-12-22' && day < '2028-01-01';
}

const NON_INCUMBENT =
  /\b(?:vacan\w*|application|applicant|pending|resigned|interim|acting|former|captain|adopted|unknown|unfilled|open|inactive|position|chair|tbd|deceased|removed|none|contact|volunteer|club|committee|democrats?|republicans?)\b/iu;

export function cleanChairIdentity(raw: string): HolderName | null {
  const cleaned = words(raw);
  if (!cleaned || NON_INCUMBENT.test(cleaned)) return null;
  const holder = holderName(cleaned);
  if (!holder || holder.full !== cleaned || !holder.first || !holder.last) return null;
  if (hasUnsafeComma(cleaned, holder)) return null;
  return holder;
}

export function hasUnexpectedTermsLink($: CheerioAPI): boolean {
  return $('a[href]')
    .toArray()
    .some((a) => {
      const text = words($(a).text());
      const href = $(a).attr('href') ?? '';
      return /\b(?:terms of use|terms of service|terms and conditions|terms & conditions|use policy)\b/iu.test(
        text + ' ' + href,
      );
    });
}

function personKey(holder: HolderName): string {
  return (
    nameKey(holder.first, holder.last) ??
    holder.full
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[^\p{L}]/gu, '')
  );
}

export type PrecinctChairEntry = {
  readonly code: string;
  readonly rawName: string;
};

/** True only when a directory cell explicitly prints the word "Vacant" (never "Application In", "Pending", or blank). */
export function isExplicitPrintedVacant(raw: string): boolean {
  return /^vacant$/iu.test(words(raw));
}

export function buildTxCountyPartyRows(input: {
  readonly cfg: TxCountyPartyConfig;
  readonly entries: readonly PrecinctChairEntry[];
  readonly today: string;
  readonly bodyPage: string | null;
  readonly pagesRead: number;
  readonly totalRecords: number;
  readonly keepPrintedVacancies?: boolean;
}): DirectoryRead {
  const {
    cfg,
    entries,
    today,
    bodyPage,
    pagesRead,
    totalRecords,
    keepPrintedVacancies = false,
  } = input;
  const failed = { kind: 'format', directory: cfg.key, url: cfg.url } as const;
  if (!txCountyPartyPeriod(today)) return failed;

  const seenSeats = new Set<string>();
  const seenPeople = new Set<string>();
  const ambiguousSeats = new Set<string>();
  const ambiguousPeople = new Set<string>();
  const parsed: { seat: string; holder: HolderName; rawCode: string }[] = [];
  const printedVacancies: { seat: string; rawCode: string }[] = [];

  for (const entry of entries) {
    const rawCode = words(entry.code);
    if (!/^\d{1,4}$/u.test(rawCode)) return failed;
    const seat = rawCode.padStart(4, '0');
    if (!texasKey(cfg.fips, seat)) continue;

    if (seenSeats.has(seat)) ambiguousSeats.add(seat);
    seenSeats.add(seat);

    if (keepPrintedVacancies && isExplicitPrintedVacant(entry.rawName)) {
      printedVacancies.push({ seat, rawCode });
      continue;
    }

    const holder = cleanChairIdentity(entry.rawName);
    if (!holder) continue;

    const pk = personKey(holder);
    if (seenPeople.has(pk)) ambiguousPeople.add(pk);
    seenPeople.add(pk);

    parsed.push({ seat, holder, rawCode });
  }

  const candidates: DirectoryRow[] = [];
  for (const item of parsed) {
    if (ambiguousSeats.has(item.seat) || ambiguousPeople.has(personKey(item.holder))) continue;
    const row = directoryRow({
      directory: cfg.key,
      unit: { state: 'TX', kind: null, name: txCountyPartyUnitName(cfg), county: null },
      officeTitle: ROLE_PREFIX + item.seat,
      seat: item.seat,
      holder: item.holder,
      party: cfg.party,
      bodyPage,
      sourceUrl: cfg.url,
      quote: [cfg.quotePrefix, 'Precinct ' + item.rawCode, item.holder.full].join(SEP),
      readOn: today,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  for (const item of printedVacancies) {
    if (ambiguousSeats.has(item.seat)) continue;
    const row = directoryRow({
      directory: cfg.key,
      unit: { state: 'TX', kind: null, name: txCountyPartyUnitName(cfg), county: null },
      officeTitle: ROLE_PREFIX + item.seat,
      seat: item.seat,
      holder: null,
      role: 'Vacant',
      party: cfg.party,
      bodyPage,
      sourceUrl: cfg.url,
      quote: [cfg.quotePrefix, 'Precinct ' + item.rawCode, 'Vacant', today].join(SEP),
      readOn: today,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (!rows.length) return failed;
  return {
    kind: 'ok',
    directory: cfg.key,
    rows,
    counts: countsOf(rows, pagesRead, droppedContact, Math.max(0, totalRecords - rows.length)),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

/**
 * Converts verified explicit printed-vacancy directory rows (`name === null`, `role === 'Vacant'`)
 * into `VacancyRow` records, holding any vacancy whose office already has a current holder from
 * another source (such as a state chair list naming a sitting chair).
 */
export function extractPrintedPartyVacancies(input: {
  readonly rows: readonly DirectoryHolder[];
  readonly officeByRow: (row: DirectoryHolder) => string | null;
  readonly currentHolderOffices: ReadonlySet<string>;
  readonly checkedAt: string;
}): readonly VacancyRow[] {
  const seen = new Set<string>();
  const out: VacancyRow[] = [];
  for (const row of input.rows) {
    if (row.name !== null || row.role !== 'Vacant') continue;
    const officeKey = input.officeByRow(row);
    if (!officeKey || input.currentHolderOffices.has(officeKey) || seen.has(officeKey)) continue;
    seen.add(officeKey);
    out.push({
      office_key: officeKey,
      seat_label: row.seat,
      start: row.as_of ?? row.read_on,
      end: null,
      source_url: row.source_url,
      checked_at: input.checkedAt,
    });
  }
  return out;
}

export function txCountyPartyTitle(
  unitName: string,
  title: string,
  seat: string | null,
): string | null {
  return seat && /^\d{4}$/u.test(seat) && title === ROLE_PREFIX + seat
    ? unitName + ' ' + title
    : null;
}

export function txCountyPartyDistrict(row: DirectoryHolder): string | null {
  const cfg = txCountyPartyConfig(row.directory);
  return cfg && row.seat ? texasKey(cfg.fips, row.seat) : null;
}

export function txCountyPartyUnit(
  row: DirectoryHolder,
  units: readonly Pick<BJurisdiction, 'source_key' | 'state' | 'kind' | 'name'>[],
  today: string,
  carried = false,
): string | null {
  const cfg = txCountyPartyConfig(row.directory);
  if (
    !cfg ||
    !row.name ||
    !cleanChairIdentity(row.name) ||
    !row.seat ||
    !txCountyPartyDistrict(row) ||
    row.source_url !== cfg.url ||
    row.unit_kind !== null ||
    row.unit_name !== txCountyPartyUnitName(cfg) ||
    row.office_title !== ROLE_PREFIX + row.seat ||
    row.roster_party !== cfg.party ||
    row.term_start !== null ||
    row.term_end !== null ||
    !txCountyPartyPeriod(today) ||
    !txCountyPartyPeriod(row.read_on) ||
    row.read_on > today ||
    !(Date.parse(today) - Date.parse(row.read_on) <= (carried ? 60 : 7) * 86_400_000)
  )
    return null;

  const [prefix, precPart, namePart, ...extra] = row.quote.split(SEP);
  const rawDigits = /^Precinct (\d{1,4})$/u.exec(precPart ?? '')?.[1];
  if (
    prefix !== cfg.quotePrefix ||
    !rawDigits ||
    rawDigits.padStart(4, '0') !== row.seat ||
    namePart !== row.name ||
    extra.length > 0
  )
    return null;

  const k = txCountyPartyUnitKey(cfg);
  const matches = units.filter((u) => u.source_key === k);
  return matches.length === 1 &&
    matches[0]?.state === 'TX' &&
    matches[0].kind === 'party' &&
    matches[0].name === txCountyPartyUnitName(cfg)
    ? k
    : null;
}

export function txCountyPartyOffices(
  refs: readonly OfficeRefRow[] | undefined,
): Map<string, string | null> {
  const found = new Map<string, string | null>();
  for (const r of refs ?? []) {
    const cfg = TX_COUNTY_PARTY_CONFIGS.find((c) => r.jurisdiction_key === txCountyPartyUnitKey(c));
    if (!cfg || !r.district_key.startsWith('precinct:TX:')) continue;
    const k = r.jurisdiction_key + '|' + r.district_key;
    const ok =
      !found.has(k) &&
      r.ramp === 'precinct' &&
      r.origin === 's04-expand' &&
      r.office_type_id === 'party-precinct-committee' &&
      r.jurisdiction_kind === 'party' &&
      r.county_geoid === cfg.fips &&
      r.party === cfg.party &&
      r.template_key === 'precinct-chair' &&
      r.seats === 1 &&
      r.template_seats === 1 &&
      r.partisan === true &&
      r.party_selection === 'primary_ballot' &&
      r.schedule === 'tx_party_primary' &&
      r.track_set === 'tx_party_office';
    found.set(k, ok ? r.slug : null);
  }
  return found;
}

export function txCountyPartyFallback<
  T extends { officeKey: string; proof: { source_url: string | null } },
>(
  rows: readonly T[],
  holders: readonly { office_key: string; until: string | null }[],
  vacancies: readonly { office_key: string }[],
): T[] {
  const urls = new Set(TX_COUNTY_PARTY_CONFIGS.map((c) => c.url));
  const reserved = new Set(vacancies.map((v) => v.office_key));
  for (const h of holders) if (h.until === null) reserved.add(h.office_key);
  const seen = new Set<string>();
  for (const row of rows) {
    if (!urls.has(row.proof.source_url ?? '') || seen.has(row.officeKey)) {
      reserved.add(row.officeKey);
    }
    seen.add(row.officeKey);
  }
  return rows.filter((r) => !reserved.has(r.officeKey) || !urls.has(r.proof.source_url ?? ''));
}

export async function fetchStreamBytes(
  ctx: RunContext,
  directory: string,
  url: string,
  maxBytes: number,
): Promise<Buffer | DirectoryRead> {
  const parts: Uint8Array[] = [];
  let total = 0;
  const result = await ctx.fetcher.stream(
    {
      class: 'adapter',
      state: 'TX',
      url,
      maxBytes,
      transientStream: true,
      followRedirect: () => false,
    },
    async (body) => {
      for await (const part of body) {
        if (!(part instanceof Uint8Array) || (total += part.length) > maxBytes) return 'abort';
        parts.push(part);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') return readFailure(directory, failureOf(url, result));
  if (result.aborted || result.status !== 200 || result.finalUrl !== url) {
    return { kind: 'fetch_error', directory, url };
  }
  return Buffer.concat(parts);
}
