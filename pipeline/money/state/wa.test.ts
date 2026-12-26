// The Washington adapter (`wa-pdc`, PIPE-money-state-wa) on the saved PDC responses under
// __fixtures__/wa: the parsers, the queries it sends, the join, the receipt links, the local
// campaigns and the registry.
// No case fetches: a fake fetcher serves the saved files by URL.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { STREET_ADDRESS, looksPersonal } from '@citizenrun/shared';
import { SPENDING_PURPOSES } from '@citizenrun/shared/funding';
import { BMoneySpendingLineSchema } from '@citizenrun/shared/kinds';
import { hostAllowed } from '@citizenrun/shared/record';
import { describe, expect, it } from 'vitest';
import { loadFundingFiles, loadSources } from '../../lib/data-files.ts';
import type {
  FetchRequest,
  FetchResult,
  Fetcher,
  StreamMeta,
  StreamResult,
} from '../../lib/fetch/types.ts';
import { repoRoot } from '../../lib/paths.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  DatasetFieldsChanged,
  EXPENDITURE_SELECT,
  SOCRATA_PAGE_ROWS,
  SUMMARY_SELECT,
  WA_NOT_ITEMISED_LABEL,
  WA_PDC_COLUMNS,
  WA_PDC_CONTRIBUTIONS,
  WA_PDC_EXPENDITURES,
  WA_PDC_IE,
  WA_PDC_METADATA,
  WA_IE_OFFICE_TYPES,
  WA_PDC_SUMMARY,
  WA_PDC_SUMMARY_CONTACT_COLUMNS,
  WA_PDC_SUMMARY_WINNER_SELECT,
  WA_PDC_SUMMARY_PREFIX,
  WA_PURPOSE_CLASSES,
  WA_STATEWIDE_OFFICES,
  WA_TEXT_COLUMNS,
  WaPdcError,
  createWaPdcAdapter,
  parseContributionPage,
  parseExpenditurePage,
  parseFilerRows,
  parseIndividualSums,
  parseSpendingRows,
  parseSummaryRows,
  parseWaPdcSummaryLocalCandidates,
  spendingCampaignOf,
  sumSelect,
  WA_FILER_OFFICE_GROUPS,
  WA_FILER_OFFICES,
  WA_LOCAL_FILER_OFFICE_GROUPS,
  WA_LOCAL_JURISDICTION_TYPES,
  WA_LOCAL_OFFICES,
  WA_POSITION_COLUMN,
  localFilerGroup,
  localFilerSelect,
  waFilerWhere,
  waJurisdictionName,
  waLocalFilerWhere,
  waPdcC6DocumentUrl,
  waPdcEntry,
  waPdcProfile,
  waPdcReportUrl,
  waPdcSummaryLocalCandidatesUrl,
  waPdcSummaryMinYear,
  waPdcSummaryWinnerStatus,
  waPositionSeat,
} from '../../sources/states/wa-pdc.ts';
import type { RecordedFields } from '../../sources/states/wa-pdc.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import type { MemoryBucket } from '../../testing/memory-bucket.ts';
import { readSavedSample, SidecarSchema } from '../../testing/saved-sample.ts';
import { parseCents } from '../amounts.ts';
import { recordingClassifier } from './__fixtures__/zz-recording-classifier.ts';
import { STATE_ADAPTERS, stateAdapterFor } from './adapters.ts';
import { STATE_SCOPE_STATEWIDE_TYPES } from './inputs.ts';
import type { StatePerson } from './inputs.ts';
import { filerNameVariants, givenNameRule, proposeLinks, usedLinks } from './join.ts';
import type { UsedLink } from './join.ts';
import { jurisdictionKeyOf, loadLocalOfficeTypes, seatLabelKey } from './local.ts';
import type { JurisdictionName } from './local.ts';
import { buildStateReceipts, classify, donorIndex, spellingKey } from './rows.ts';
import { unclassifiedStateClassifier } from './rows-individuals.ts';
import { windowsFor } from './scope.ts';
import { NO_PURPOSE_MAP, buildStateSpendingLines, statePurposeOf } from './spending.ts';
import type {
  LinksFileEntry,
  StateExpenditureRow,
  StateExpenditureTotal,
  StateFiler,
  StateScopeEntry,
  StateWindow,
} from './types.ts';

const FIXTURE_DIR = join(import.meta.dirname, '__fixtures__', 'wa');
const NOW = new Date('2026-12-13T12:00:00.000Z');
const TODAY = '2026-12-13';
const CYCLE = 2024;
const NO_PAIRS: ReadonlySet<string> = new Set();

/** The path of a saved Washington response; throws when the fixture does not exist. */
function waFixturePath(name: string): string {
  const path = join(FIXTURE_DIR, name);
  if (!existsSync(path)) {
    throw new Error(`no Washington fixture named ${name}`);
  }
  return path;
}

type Row = Record<string, unknown>;

function fixtureText(name: string): string {
  return readFileSync(waFixturePath(name), 'utf8');
}

function fixtureRows(name: string): Row[] {
  return JSON.parse(fixtureText(name)) as Row[];
}

function metadataColumns(
  name:
    | 'metadata-contributions.json'
    | 'metadata-ie.json'
    | 'metadata-expenditures.json'
    | 'metadata-summary.json',
): string[] {
  return (JSON.parse(fixtureText(name)) as { columns: string[] }).columns;
}

function str(row: Row | undefined, key: string): string {
  const value = row?.[key];
  if (typeof value !== 'string') {
    throw new Error(`the fixture row has no ${key}`);
  }
  return value;
}

// ---------------------------------------------------------------------------------------------
// The fake fetcher and context

type Answer = { body: string; lastModified?: string | null };
type Route = (url: URL) => Answer | null;

type FakeFetcher = Fetcher & {
  readonly urls: string[];
  readonly fetchCalls: number;
  readonly downloadCalls: number;
};

function fakeFetcher(routes: readonly Route[]): FakeFetcher {
  const urls: string[] = [];
  let fetchCalls = 0;
  let downloadCalls = 0;
  return {
    urls,
    get fetchCalls() {
      return fetchCalls;
    },
    get downloadCalls() {
      return downloadCalls;
    },
    fetch(): Promise<FetchResult> {
      fetchCalls += 1;
      return Promise.reject(new Error('the adapter called fetch()'));
    },
    download(): Promise<FetchResult> {
      downloadCalls += 1;
      return Promise.reject(new Error('the adapter called download()'));
    },
    async stream(
      req: FetchRequest,
      consume: (body: Readable, meta: StreamMeta) => Promise<'done' | 'abort'>,
    ): Promise<StreamResult> {
      urls.push(req.url);
      const url = new URL(req.url);
      const answer = routes
        .map((route) => route(url))
        .find((found): found is Answer => found !== null);
      if (answer === undefined) {
        throw new Error(`no fixture answers ${req.url}`);
      }
      const bytes = Buffer.from(answer.body, 'utf8');
      const verdict = await consume(Readable.from([bytes]), {
        status: 200,
        contentType: 'application/json',
        etag: null,
        lastModified: answer.lastModified ?? null,
        contentRange: null,
        contentLength: bytes.length,
      });
      return {
        kind: 'streamed',
        finalUrl: req.url,
        status: 200,
        bytes: bytes.length,
        aborted: verdict === 'abort',
      };
    },
  };
}

const SELECT_FILERS =
  'committee_id,filer_id,filer_name,office,legislative_district,election_year,count(id) AS row_count';
/** The filer query's condition for the legislative group and for the statewide group. */
const LEGISLATIVE_FILER_WHERE = waFilerWhere(WA_FILER_OFFICE_GROUPS[0] ?? []);
const STATEWIDE_FILER_WHERE = waFilerWhere(WA_FILER_OFFICE_GROUPS[1] ?? []);
const SELECT_ORG =
  'id,report_number,origin,committee_id,election_year,amount,receipt_date,code,contributor_category,contributor_name';
/** The individuals' sums query when the recorded fields name the employer and occupation columns. */
const SELECT_SUMS = sumSelect(WA_TEXT_COLUMNS).join(',');
/** The same query when they do not (the register as committed). */
const SELECT_SUMS_NO_TEXT = sumSelect({ employer: null, occupation: null }).join(',');
const SELECT_IE =
  'id,report_number,report_type,report_date,election_year,sponsor_name,candidate_committee_id,candidate_filer_id,candidate_office_type,portion_of_amount,for_or_against';
const SELECT_EXPENDITURES =
  'id,origin,report_number,committee_id,amount,itemized_or_non_itemized,expenditure_date,code,description,recipient_name,recipient_zip';
const SELECT_SUMMARY = 'id,committee_id,election_year,filing_type,expenditures_amount,updated_at';
/** The local filer query when the recorded fields name the position, and when they do not. */
const SELECT_LOCAL_FILERS = localFilerSelect(WA_POSITION_COLUMN).join(',');
const SELECT_LOCAL_FILERS_NO_POSITION = localFilerSelect(null).join(',');

function select(url: URL): string | null {
  return url.searchParams.get('$select');
}

function metadataRoute(
  overrides: {
    contributions?: string[];
    ie?: string[];
    expenditures?: string[];
    summary?: string[];
  } = {},
): Route {
  return (url) => {
    for (const [datasetId, name, columns] of [
      ['tijg-9zyp', 'metadata-expenditures.json', overrides.expenditures],
      ['3h9x-7bvm', 'metadata-summary.json', overrides.summary],
    ] as const) {
      if (url.href === WA_PDC_METADATA(datasetId)) {
        return {
          body: JSON.stringify({
            columns: (columns ?? metadataColumns(name)).map((fieldName) => ({ fieldName })),
          }),
        };
      }
    }
    if (url.href === WA_PDC_METADATA('kv7h-kjye')) {
      return {
        body: JSON.stringify({
          columns: (overrides.contributions ?? metadataColumns('metadata-contributions.json')).map(
            (fieldName) => ({ fieldName, name: 'Fixture column' }),
          ),
        }),
      };
    }
    if (url.href === WA_PDC_METADATA('67cp-h962')) {
      return {
        body: JSON.stringify({
          columns: (overrides.ie ?? metadataColumns('metadata-ie.json')).map((fieldName) => ({
            fieldName,
          })),
        }),
      };
    }
    return null;
  };
}

/** The data queries, each answered by one saved file. */
function dataRoute(files: {
  filers?: string;
  statewideFilers?: string;
  localFilers?: string;
  org?: string;
  sums?: string;
  ie?: string;
  expenditures?: string;
  summary?: string;
  lastModified?: string;
}): Route {
  const bySelect: Readonly<Record<string, string | undefined>> = {
    [SELECT_FILERS]: files.filers ?? fixtureText('filers.json'),
    [SELECT_ORG]: files.org ?? fixtureText('contributions-org.json'),
    [SELECT_SUMS]: files.sums ?? fixtureText('individual-sums.json'),
    [SELECT_SUMS_NO_TEXT]: files.sums ?? fixtureText('individual-sums.json'),
    [SELECT_IE]: files.ie ?? fixtureText('ie.json'),
    [SELECT_EXPENDITURES]: files.expenditures ?? fixtureText('expenditures.json'),
    [SELECT_SUMMARY]: files.summary ?? fixtureText('summary.json'),
    [SELECT_LOCAL_FILERS]: files.localFilers ?? '[]',
    [SELECT_LOCAL_FILERS_NO_POSITION]: files.localFilers ?? '[]',
  };
  return (url) => {
    if (select(url) === SELECT_FILERS && url.searchParams.get('$where') === STATEWIDE_FILER_WHERE) {
      return { body: files.statewideFilers ?? '[]', lastModified: files.lastModified ?? null };
    }
    const chosen = bySelect[select(url) ?? ''];
    return chosen === undefined ? null : { body: chosen, lastModified: files.lastModified ?? null };
  };
}

/** The fixture metadata as the recorded field lists (the dataset entries as they should read). */
const RECORDED: () => Promise<RecordedFields> = () =>
  Promise.resolve({
    'wa-pdc-contributions': metadataColumns('metadata-contributions.json'),
    'wa-pdc-ie': metadataColumns('metadata-ie.json'),
    'wa-pdc-expenditures': metadataColumns('metadata-expenditures.json'),
    'wa-pdc-summary': metadataColumns('metadata-summary.json'),
  });

function context(fetcher: Fetcher, bucket: MemoryBucket = createMemoryBucket()): RunContext {
  return fixtureContext({ bucket, fetcher, now: NOW });
}

async function collect<T>(iterable: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of iterable) out.push(item);
  return out;
}

function window(
  filerIds: readonly string[],
  rule: StateWindow['rule'] = 'latest_campaign',
): StateWindow {
  return {
    rule,
    cycle: CYCLE,
    from: `${String(CYCLE - 1)}-01-01`,
    to: `${String(CYCLE)}-12-31`,
    chamber: null,
    filerIds: [...filerIds].sort(),
  };
}

function committeesOf(rows: readonly Row[]): string[] {
  return [...new Set(rows.map((row) => str(row, 'committee_id')))].sort();
}

function waScope(): StateScopeEntry {
  const entry = loadFundingFiles(repoRoot()).scopes.find(
    (scope) => scope.scope === waPdcEntry.state,
  );
  if (entry === undefined || entry.scope === 'federal') {
    throw new Error('data/funding/scopes.yaml has no WA entry');
  }
  return entry;
}

function stringsOf(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(stringsOf);
  if (typeof value === 'object' && value !== null) return Object.values(value).flatMap(stringsOf);
  return [];
}

function person(
  extra: Partial<StatePerson> & Pick<StatePerson, 'firstName' | 'lastName'>,
): StatePerson {
  return {
    personKey: 'openstates:ocd-person/fixture-wa-1',
    role: 'officeholder',
    name: `${extra.firstName ?? ''} ${extra.lastName ?? ''}`,
    officeKey: 'wa-house-fixture',
    chamber: 'house',
    district: null,
    raceKey: null,
    electionKey: null,
    electionYear: null,
    ...extra,
  };
}

/** The capture year's filer of the fixture whose candidate name holds a parenthetical second name. */
function filerWhere(test: (filer: StateFiler) => boolean): StateFiler {
  const found = parseFilerRows(fixtureRows('filers.json')).filers.find(test);
  if (found === undefined) {
    throw new Error('filers.json holds no such filer');
  }
  return found;
}

// ---------------------------------------------------------------------------------------------

describe('the wa-pdc parsers', () => {
  it('addresses, phones and emails are dropped at parse', () => {
    const full = fixtureRows('contributions-full.json');
    const ieFull = fixtureRows('ie-full.json');
    // The saved spending rows carry no phone or email; one row gets both, as the source can give them.
    const withContact = {
      ...ieFull[0],
      sponsor_email: 'fixture@example.test',
      sponsor_phone: '555-0100',
    };
    const input = JSON.stringify([full, ieFull, withContact]);
    for (const value of [
      '123 Fixture St',
      'Testville',
      '00000',
      '555-0100',
      'fixture@example.test',
    ]) {
      expect(input).toContain(value);
    }
    const contributions = parseContributionPage(full);
    const spending = parseSpendingRows([...ieFull, withContact], (row) => row.committeeId);
    expect(contributions.named.length).toBeGreaterThan(0);
    expect(spending.spending).toHaveLength(ieFull.length + 1);
    const out = stringsOf([contributions.named, contributions.individuals, spending.spending]);
    for (const text of out) {
      for (const value of [
        '123 Fixture St',
        'Testville',
        '00000',
        '555-0100',
        'fixture@example.test',
      ]) {
        expect(text).not.toContain(value);
      }
      expect(looksPersonal(text), text).toBe(false);
    }
  });

  it("an individual's rows leave the adapter only as one total per filer, class and category, with no name", async () => {
    const full = fixtureRows('contributions-full.json');
    const sums = fixtureRows('individual-sums.json');
    const keyOf = (row: Row): string =>
      `${str(row, 'committee_id')}|${str(row, 'code')}|${str(row, 'contributor_category')}`;
    const fromFull = new Map<string, number>();
    for (const row of full) {
      if (row['contributor_category'] === 'Organization') continue;
      fromFull.set(keyOf(row), (fromFull.get(keyOf(row)) ?? 0) + parseCents(str(row, 'amount')));
    }
    expect(fromFull.size).toBeGreaterThan(0);
    const parsed = parseContributionPage(full);
    const parts = new Map<string, number>();
    for (const part of parsed.individuals) {
      const key = `${part.filerId}|${part.contributorClass}`;
      parts.set(key, (parts.get(key) ?? 0) + part.amountCents);
    }
    expect(parts).toEqual(fromFull);
    expect(parsed.named.every((row) => row.contributorClass.endsWith('|Organization'))).toBe(true);
    expect(parsed.named.map((row) => row.organisationName)).not.toContain('Fixture Person');

    // Through the adapter: the parts of a full-row page and of the server sums, one total per key.
    const expected = new Map(fromFull);
    for (const sum of sums) {
      expected.set(
        keyOf(sum),
        (expected.get(keyOf(sum)) ?? 0) + parseCents(str(sum, 'amount_sum')),
      );
    }
    const fetcher = fakeFetcher([
      metadataRoute(),
      dataRoute({ org: fixtureText('contributions-full.json') }),
    ]);
    const adapter = createWaPdcAdapter({ recordedFields: RECORDED });
    const rows = await collect(
      adapter.contributions(context(fetcher), window(committeesOf([...full, ...sums]))),
    );
    const individual = rows.filter(
      (row) => waPdcProfile.classes[row.contributorClass] === 'individual',
    );
    expect(individual.every((row) => row.organisationName === null)).toBe(true);
    expect(individual.every((row) => row.industryKey === null)).toBe(true);
    expect(
      new Map(individual.map((row) => [`${row.filerId}|${row.contributorClass}`, row.amountCents])),
    ).toEqual(expected);
    expect(JSON.stringify(individual)).not.toContain('Fixture Person');
  });

  it('every class in codes.json is in the profile, and Other is an organisation or an individual by its category', () => {
    const codes = fixtureRows('codes.json');
    expect(codes.length).toBeGreaterThan(0);
    for (const row of codes) {
      const key = `${typeof row['code'] === 'string' ? row['code'] : ''}|${typeof row['contributor_category'] === 'string' ? row['contributor_category'] : ''}`;
      expect(Object.hasOwn(waPdcProfile.classes, key), key).toBe(true);
    }
    expect(
      codes.some(
        (row) => row['code'] === 'Other' && row['contributor_category'] === 'Organization',
      ),
    ).toBe(true);
    expect(
      codes.some((row) => row['code'] === 'Other' && row['contributor_category'] === 'Individual'),
    ).toBe(true);
    expect(waPdcProfile.classes['Other|Organization']).toBe('organisation');
    expect(waPdcProfile.classes['Other|Individual']).toBe('individual');
    expect(waPdcProfile.classes['Party|Organization']).toBe('party_caucus');
    expect(waPdcProfile.classes['Self|Individual']).toBe('self');
    expect(Object.hasOwn(waPdcProfile.classes, 'Fixture Code|Organization')).toBe(false);
  });

  it('a committee filed under two names is one filer, with the name of most rows', () => {
    const rows = fixtureRows('filers.json');
    const base = rows[rows.length - 1];
    const committee = str(base, 'committee_id');
    const rowCount = Number(str(base, 'row_count'));
    const fewer = {
      ...base,
      filer_name: 'Fixture Other Spelling',
      row_count: String(rowCount - 1),
    };
    const once = parseFilerRows([...rows, fewer]);
    expect(once.variants).toBe(1);
    expect(once.filers.filter((filer) => filer.filerId === committee)).toEqual([
      expect.objectContaining({ candidateName: str(base, 'filer_name') }),
    ]);
    const more = { ...base, filer_name: 'Fixture Other Spelling', row_count: String(rowCount + 1) };
    expect(
      parseFilerRows([...rows, more]).filers.find((filer) => filer.filerId === committee)
        ?.candidateName,
    ).toBe('Fixture Other Spelling');
    expect(parseFilerRows(rows).filers).toHaveLength(committeesOf(rows).length);
  });

  it('a filer row whose committee id is not 1 to 12 digits is dropped and counted', () => {
    const rows = fixtureRows('filers.json');
    const parsed = parseFilerRows([
      ...rows,
      { ...rows[0], committee_id: str(rows[0], 'filer_id') },
    ]);
    expect(parsed.dropped).toBe(1);
    expect(parsed.filers.every((filer) => /^[0-9]{1,12}$/.test(filer.filerId))).toBe(true);
  });

  it('a server sum with three non-zero decimals fails amount_format', () => {
    const sums = fixtureRows('individual-sums.json');
    const first = sums[0];
    expect(() => parseIndividualSums([{ ...first, amount_sum: '21850.125' }])).toThrow(
      expect.objectContaining({ reason: 'amount_format' }) as Error,
    );
    expect(() => parseIndividualSums([{ ...first, amount_sum: '21850.125' }])).toThrow(WaPdcError);
    expect(
      parseIndividualSums([{ ...first, amount_sum: '21850.1200' }]).parts[0]?.amountCents,
    ).toBe(2_185_012);
    expect(parseIndividualSums(sums).parts.map((row) => row.amountCents)).toEqual(
      sums.map((row) => parseCents(str(row, 'amount_sum'))),
    );
  });

  it('a contribution row with an unparsable amount, date or report number is dropped as row_invalid', () => {
    const rows = fixtureRows('contributions-org.json');
    const parsed = parseContributionPage([
      ...rows,
      { ...rows[0], amount: '1e3' },
      { ...rows[0], receipt_date: '2024-02-30T00:00:00.000' },
      { ...rows[0], report_number: 'C3-1' },
    ]);
    expect(parsed.named).toHaveLength(rows.length);
    expect(parsed.dropped).toEqual({ row_invalid: 3 });
  });
});

describe('the wa-pdc spending rows', () => {
  it('spending rows carry their position', () => {
    const rows = fixtureRows('ie.json');
    const unknown = { ...rows[0], for_or_against: 'Fixture' };
    const parsed = parseSpendingRows([...rows, unknown], (row) => row.committeeId);
    expect(parsed.spending).toHaveLength(rows.length);
    expect(parsed.dropped).toEqual({ ie_position_unknown: 1 });
    rows.forEach((row, i) => {
      expect(parsed.spending[i]?.position).toBe(
        row['for_or_against'] === 'For' ? 'support' : 'oppose',
      );
      expect(parsed.spending[i]?.amountCents).toBe(parseCents(str(row, 'portion_of_amount')));
    });
    expect(new Set(parsed.spending.map((row) => row.position))).toEqual(
      new Set(['support', 'oppose']),
    );
    const ec = rows.findIndex((row) => row['report_type'] === 'Electioneering Communication');
    expect(ec).toBeGreaterThanOrEqual(0);
    expect(parsed.spending[ec]).toBeDefined();
    const other = parseSpendingRows(
      [{ ...rows[0], report_type: 'Fixture Report' }],
      (row) => row.committeeId,
    );
    expect(other).toEqual({ spending: [], dropped: { ie_type_other: 1 } });
    const noAmount: Row = { ...rows[0] };
    delete noAmount['portion_of_amount'];
    expect(parseSpendingRows([noAmount], (row) => row.committeeId).dropped).toEqual({
      ie_amount_missing: 1,
    });
  });

  it('a spending row joins by candidate_committee_id, else by candidate_filer_id and election year; an unjoined row is dropped and counted', async () => {
    const filerRows = fixtureRows('filers.json');
    const { pdcIds } = parseFilerRows(filerRows);
    const rows = fixtureRows('ie.json');
    const joinedRow = rows.find((row) => pdcIds.has(str(row, 'candidate_committee_id')));
    if (joinedRow === undefined)
      throw new Error('ie.json holds no spending on a filers.json campaign');
    const committee = str(joinedRow, 'candidate_committee_id');
    const byFiler: Row = { ...joinedRow };
    delete byFiler['candidate_committee_id'];
    const unknownFiler: Row = { ...byFiler, candidate_filer_id: 'FIXTURE 999' };
    const otherYear: Row = { ...byFiler, election_year: '2018' };
    const campaignOf = spendingCampaignOf(pdcIds);
    const parsed = parseSpendingRows([joinedRow, byFiler, unknownFiler, otherYear], campaignOf);
    expect(parsed.spending.map((row) => row.filerId)).toEqual([committee, committee]);
    expect(parsed.dropped).toEqual({ ie_unjoined: 2 });

    // Two campaigns of one PDC filer id and year: no join.
    const pdc = pdcIds.get(committee);
    if (pdc === undefined) throw new Error('no PDC filer id');
    const twice = parseFilerRows([
      ...filerRows,
      {
        ...filerRows.find((row) => row['committee_id'] === committee),
        committee_id: '999999999999',
      },
    ]).pdcIds;
    expect(parseSpendingRows([byFiler], spendingCampaignOf(twice)).dropped).toEqual({
      ie_unjoined: 1,
    });

    // Person-shaped names and personal contact strings filed on Organization rows are withheld
    // and never passed to the classifier.
    const orgRow = fixtureRows('contributions-org.json')[0];
    if (orgRow !== undefined) {
      const classifier = recordingClassifier({ 'SMITH, JANE': 'naics-52' });
      const parsedOrgs = parseContributionPage(
        [
          { ...orgRow, contributor_name: 'SMITH, JANE' },
          { ...orgRow, contributor_name: '123 Main St' },
        ],
        {
          classifier,
          text: { employer: null, occupation: null },
        },
      );
      expect(parsedOrgs.named.map((r) => [r.organisationName, r.industryKey])).toEqual([
        [null, null],
        [null, null],
      ]);
      expect(classifier.texts).toEqual([]);
    }

    // Filer-id fallback never crosses office groups: a Legislative IE row ignores a Statewide
    // campaign of the same PDC filer id and joins only the Legislative campaign.
    const crossGroup = new Map([
      [
        '100001',
        { pdcFilerId: 'SMITH J 101', electionYear: 2024, officeGroup: 'Legislative' as const },
      ],
      [
        '100002',
        { pdcFilerId: 'SMITH J 101', electionYear: 2024, officeGroup: 'Statewide' as const },
      ],
    ]);
    const crossCampaignOf = spendingCampaignOf(crossGroup);
    expect(
      parseSpendingRows(
        [
          {
            ...byFiler,
            candidate_filer_id: 'SMITH J 101',
            election_year: '2024',
            candidate_office_type: 'Legislative',
          },
          {
            ...byFiler,
            candidate_filer_id: 'SMITH J 101',
            election_year: '2024',
            candidate_office_type: 'Local',
          },
        ],
        crossCampaignOf,
      ),
    ).toMatchObject({
      spending: [expect.objectContaining({ filerId: '100001' })],
      dropped: { ie_unjoined: 1 },
    });

    // The adapter yields only the window's campaigns, its filer request made first.
    const fetcher = fakeFetcher([metadataRoute(), dataRoute({})]);
    const adapter = createWaPdcAdapter({ recordedFields: RECORDED });
    const yielded = await collect(adapter.spending(context(fetcher), window([committee])));
    expect(yielded.length).toBe(
      rows.filter((row) => row['candidate_committee_id'] === committee).length,
    );
    expect(yielded.every((row) => row.filerId === committee)).toBe(true);
    expect(fetcher.urls.some((url) => select(new URL(url)) === SELECT_FILERS)).toBe(true);
  });
});

describe('the wa-pdc queries', () => {
  it("the live queries select no address, phone, email or location, and an individual's name and texts only in the sums query", async () => {
    const org = fixtureRows('contributions-org.json');
    const fetcher = fakeFetcher([metadataRoute(), dataRoute({})]);
    const adapter = createWaPdcAdapter({ recordedFields: RECORDED });
    const ctx = context(fetcher);
    await collect(adapter.filers(ctx));
    await collect(adapter.contributions(ctx, window(committeesOf(org))));
    await collect(adapter.spending(ctx, window(committeesOf(org))));
    const data = fetcher.urls
      .map((url) => new URL(url))
      .filter((url) => url.pathname.startsWith('/resource/'));
    // Two state filer groups, the local filer groups, the named rows, the sums and the spending.
    expect(data.length).toBe(5 + WA_LOCAL_FILER_OFFICE_GROUPS.length);
    const allowed = new Set([
      SELECT_FILERS,
      SELECT_LOCAL_FILERS,
      SELECT_ORG,
      SELECT_SUMS,
      SELECT_IE,
    ]);
    for (const url of data) {
      const list = select(url) ?? '';
      expect(allowed.has(list), list).toBe(true);
      expect(list).not.toMatch(/address|phone|email|city|location|\*/);
      if (list !== SELECT_SUMS) {
        expect(list).not.toMatch(/occupation|employer|zip/);
      }
    }
    const named = data.filter((url) => select(url) === SELECT_ORG);
    expect(named).toHaveLength(1);
    expect(named[0]?.searchParams.get('$where')).toContain("contributor_category='Organization'");
    const sums = data.find((url) => select(url) === SELECT_SUMS);
    // The name and ZIP code group the sums per contributor, for the in-memory count (D-946).
    expect(sums?.searchParams.get('$group')).toBe(
      'committee_id,code,contributor_category,contributor_name,contributor_zip,contributor_employer_name,contributor_occupation',
    );
    expect(sums?.searchParams.get('$where')).toContain(
      "(contributor_category='Individual' OR contributor_category IS NULL)",
    );
    const base = (url: URL): string => `${url.origin}${url.pathname}`;
    expect(data.filter((url) => select(url) === SELECT_IE).map(base)).toEqual([WA_PDC_IE]);
    expect(data.filter((url) => base(url) === WA_PDC_CONTRIBUTIONS)).toHaveLength(
      4 + WA_LOCAL_FILER_OFFICE_GROUPS.length,
    );
  });

  it('the employer and occupation columns are requested only when the recorded fields name them', async () => {
    const org = fixtureRows('contributions-org.json');
    const register = await loadSources();
    const fields = register.find((entry) => entry.id === 'wa-pdc-contributions')?.fields ?? null;
    const withoutText = (fields ?? metadataColumns('metadata-contributions.json')).filter(
      (column) => column !== WA_TEXT_COLUMNS.employer && column !== WA_TEXT_COLUMNS.occupation,
    );
    const fetcher = fakeFetcher([metadataRoute(), dataRoute({})]);
    const adapter = createWaPdcAdapter({
      recordedFields: () =>
        Promise.resolve({
          'wa-pdc-contributions': withoutText,
          'wa-pdc-ie': metadataColumns('metadata-ie.json'),
        }),
    });
    await collect(adapter.contributions(context(fetcher), window(committeesOf(org))));
    const lists = fetcher.urls.map((url) => select(new URL(url)) ?? '');
    expect(lists).toContain(SELECT_SUMS_NO_TEXT);
    expect(lists.some((list) => /occupation|employer/.test(list))).toBe(false);
  });

  it('employer and occupation reach the classifier and not the row', async () => {
    const reply = [1, 2, 3, 4, 5, 6, 7].map((n) => ({
      committee_id: '26387',
      code: 'Individual',
      contributor_category: 'Individual',
      contributor_name: `Fixture Person ${String(n)}`,
      contributor_zip: '00000',
      contributor_employer_name: n <= 6 ? 'FIXTURE EMPLOYER MARKER 1' : 'FIXTURE EMPLOYER 2',
      contributor_occupation: 'FIXTURE OCCUPATION MARKER 1',
      amount_sum: '100.00',
      row_count: '1',
      last_date: `2024-05-0${String(n)}T00:00:00.000`,
      last_report: `11000000${String(n)}`,
    }));
    const classifier = recordingClassifier({ 'FIXTURE EMPLOYER MARKER 1': 'naics-54' });
    const fetcher = fakeFetcher([
      metadataRoute(),
      dataRoute({ org: '[]', sums: JSON.stringify(reply) }),
    ]);
    const adapter = createWaPdcAdapter({ recordedFields: RECORDED, classifier });
    const rows = await collect(adapter.contributions(context(fetcher), window(['26387'])));
    expect(classifier.texts).toContainEqual({
      kind: 'individual',
      employer: 'FIXTURE EMPLOYER MARKER 1',
      occupation: 'FIXTURE OCCUPATION MARKER 1',
    });
    expect(classifier.hashes()).toBe(7);
    const text = JSON.stringify(rows);
    expect(text).not.toContain('MARKER');
    expect(text).not.toContain('Fixture Person');
    expect(text).not.toContain('FIXTURE EMPLOYER');
    expect(rows).toEqual([
      {
        filerId: '26387',
        reportId: '110000007',
        date: '2024-05-07',
        amountCents: 10_000,
        contributorClass: 'Individual|Individual',
        organisationName: null,
        industryKey: null,
        contributorsCapped: 1,
      },
      {
        filerId: '26387',
        reportId: '110000006',
        date: '2024-05-06',
        amountCents: 60_000,
        contributorClass: 'Individual|Individual',
        organisationName: null,
        industryKey: 'naics-54',
        contributorsCapped: 5,
      },
    ]);
    expect(adapter.report().categoryCents).toEqual({ rule: 60_000, model: 0, none: 10_000 });
  });

  it('uses the committed sources.yaml field list to expose employer, occupation, and position columns', async () => {
    const reply = [1, 2, 3, 4, 5].map((n) => ({
      committee_id: '26387',
      code: 'Individual',
      contributor_category: 'Individual',
      contributor_name: `Fixture Person ${String(n)}`,
      contributor_zip: '00000',
      contributor_employer_name: 'FIXTURE EMPLOYER REGISTER 1',
      contributor_occupation: 'FIXTURE OCCUPATION REGISTER 1',
      amount_sum: '100.00',
      row_count: '1',
      last_date: `2024-05-0${String(n)}T00:00:00.000`,
      last_report: `11000000${String(n)}`,
    }));
    const classifier = recordingClassifier({ 'FIXTURE EMPLOYER REGISTER 1': 'naics-54' });
    const fetcher = fakeFetcher([
      metadataRoute(),
      dataRoute({
        org: '[]',
        sums: JSON.stringify(reply),
        localFilers: fixtureText('local-filers.json'),
      }),
    ]);
    // No recordedFields override: reads wa-pdc-contributions directly from data/sources.yaml.
    const adapter = createWaPdcAdapter({ classifier });
    const filers = await collect(adapter.filers(context(fetcher)));
    const council = filers.find((filer) => filer.officeText === 'CITY COUNCIL MEMBER');
    expect(council?.district).toBe('POSITION 2');

    const rows = await collect(adapter.contributions(context(fetcher), window(['26387'])));
    expect(classifier.texts).toContainEqual({
      kind: 'individual',
      employer: 'FIXTURE EMPLOYER REGISTER 1',
      occupation: 'FIXTURE OCCUPATION REGISTER 1',
    });
    expect(rows).toEqual([
      expect.objectContaining({
        filerId: '26387',
        industryKey: 'naics-54',
        contributorsCapped: 5,
      }),
    ]);
    const selects = fetcher.urls.map((url) => select(new URL(url)) ?? '');
    expect(selects).toContain(SELECT_SUMS);
    expect(selects).toContain(SELECT_LOCAL_FILERS);
  });

  it('contributorsCapped counts distinct contributors up to five', () => {
    const base = {
      committee_id: '26387',
      code: 'Individual',
      contributor_category: 'Individual',
      contributor_zip: '00000',
      amount_sum: '10.00',
      row_count: '1',
      last_date: '2024-05-01T00:00:00.000',
      last_report: '110000001',
    };
    const classifier = recordingClassifier();
    const parsed = parseIndividualSums(
      [
        { ...base, contributor_name: 'Fixture Person 1' },
        { ...base, contributor_name: 'Fixture Person 1', contributor_zip: '00000-1234' },
        { ...base, contributor_name: 'Fixture Person 2' },
      ],
      { classifier, text: { employer: null, occupation: null } },
    );
    const distinct = new Set(parsed.parts.map((part) => part.contributor));
    expect(distinct.size).toBe(2);
    expect(parsed.parts.every((part) => part.counted)).toBe(true);
  });
});

describe('the wa-pdc queries, continued', () => {
  it('a page of exactly 50,000 rows asks for the next page with $offset and the same $order', async () => {
    const rows = fixtureRows('filers.json');
    const template = rows[0];
    const full = Array.from({ length: SOCRATA_PAGE_ROWS }, (_, i) => ({
      ...template,
      committee_id: String(1_000_000 + i),
    }));
    const pages: Route = (url) => {
      if (select(url) === SELECT_LOCAL_FILERS) return { body: '[]' };
      if (select(url) !== SELECT_FILERS) return null;
      if (url.searchParams.get('$where') === STATEWIDE_FILER_WHERE) return { body: '[]' };
      return { body: JSON.stringify(url.searchParams.get('$offset') === '0' ? full : rows) };
    };
    const fetcher = fakeFetcher([metadataRoute(), pages]);
    const filers = await collect(
      createWaPdcAdapter({ recordedFields: RECORDED }).filers(context(fetcher)),
    );
    const data = fetcher.urls
      .map((url) => new URL(url))
      .filter(
        (url) =>
          select(url) === SELECT_FILERS &&
          url.searchParams.get('$where') === LEGISLATIVE_FILER_WHERE,
      );
    expect(data).toHaveLength(2);
    expect(data.map((url) => url.searchParams.get('$offset'))).toEqual([
      '0',
      String(SOCRATA_PAGE_ROWS),
    ]);
    expect(data.map((url) => url.searchParams.get('$limit'))).toEqual([
      String(SOCRATA_PAGE_ROWS),
      String(SOCRATA_PAGE_ROWS),
    ]);
    expect(data[1]?.searchParams.get('$order')).toBe(data[0]?.searchParams.get('$order'));
    expect(data[1]?.searchParams.get('$where')).toBe(data[0]?.searchParams.get('$where'));
    // Every campaign since 2018, whatever the year of the run (D-1024).
    expect(data[0]?.searchParams.get('$where')).toContain('election_year >= 2018');
    expect(filers).toHaveLength(SOCRATA_PAGE_ROWS + committeesOf(rows).length);
  });

  it('a selected column missing from the metadata fails with DatasetFieldsChanged naming it', async () => {
    const columns = metadataColumns('metadata-contributions.json').filter(
      (column) => column !== 'legislative_district',
    );
    const fetcher = fakeFetcher([metadataRoute({ contributions: columns }), dataRoute({})]);
    const failure = collect(
      createWaPdcAdapter({ recordedFields: RECORDED }).filers(context(fetcher)),
    );
    await expect(failure).rejects.toBeInstanceOf(DatasetFieldsChanged);
    await expect(failure).rejects.toMatchObject({
      datasetId: 'kv7h-kjye',
      column: 'legislative_district',
    });
    expect(fetcher.urls.every((url) => new URL(url).pathname.startsWith('/api/views/'))).toBe(true);

    // A column the metadata has but the recorded list lacks fails the same way.
    const ieColumns = metadataColumns('metadata-ie.json').filter(
      (column) => column !== 'for_or_against',
    );
    const recorded = () =>
      Promise.resolve({
        'wa-pdc-contributions': metadataColumns('metadata-contributions.json'),
        'wa-pdc-ie': ieColumns,
      });
    await expect(
      collect(
        createWaPdcAdapter({ recordedFields: recorded }).filers(
          context(fakeFetcher([metadataRoute(), dataRoute({})])),
        ),
      ),
    ).rejects.toMatchObject({ datasetId: '67cp-h962', column: 'for_or_against' });

    // An entry with no recorded list is checked against the adapter's own columns and noted.
    const unrecorded = createWaPdcAdapter({
      recordedFields: () => Promise.resolve({ 'wa-pdc-contributions': null, 'wa-pdc-ie': null }),
    });
    await collect(unrecorded.filers(context(fakeFetcher([metadataRoute(), dataRoute({})]))));
    expect(unrecorded.report().rowsDropped).toContainEqual({
      reason: 'fields_unrecorded',
      count: 2,
    });
  });

  it('a window whose rule is not latest_campaign is refused', async () => {
    const fetcher = fakeFetcher([metadataRoute(), dataRoute({})]);
    const adapter = createWaPdcAdapter({ recordedFields: RECORDED });
    const ids = committeesOf(fixtureRows('contributions-org.json'));
    for (const rule of ['two_year_dated', 'election_cycle_by_chamber'] as const) {
      await expect(
        collect(adapter.contributions(context(fetcher), window(ids, rule))),
      ).rejects.toMatchObject({
        reason: 'window_rule_unsupported',
      });
      await expect(
        collect(adapter.spending(context(fetcher), window(ids, rule))),
      ).rejects.toMatchObject({
        reason: 'window_rule_unsupported',
      });
    }
    expect(fetcher.urls).toEqual([]);
  });

  it('a committee id that is not 1 to 12 digits never enters a query', async () => {
    const fetcher = fakeFetcher([metadataRoute(), dataRoute({})]);
    const adapter = createWaPdcAdapter({ recordedFields: RECORDED });
    await expect(
      collect(adapter.contributions(context(fetcher), window(["1') OR (1=1"]))),
    ).rejects.toMatchObject({ reason: 'filer_id_invalid' });
    expect(fetcher.urls.some((url) => url.includes('resource'))).toBe(false);
  });

  it('the adapter writes nothing to the bucket and never calls fetch()', async () => {
    const org = fixtureRows('contributions-org.json');
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher([
      metadataRoute(),
      dataRoute({ lastModified: 'Tue, 10 Dec 2026 08:00:00 GMT' }),
    ]);
    const adapter = createWaPdcAdapter({ recordedFields: RECORDED });
    const ctx = context(fetcher, bucket);
    await collect(adapter.filers(ctx));
    await collect(adapter.contributions(ctx, window(committeesOf(org))));
    const before = adapter.report();
    expect(Object.keys(before.datasets)).toEqual(['wa-pdc-contributions']);
    await collect(adapter.spending(ctx, window(committeesOf(org))));
    expect(bucket.keys()).toEqual([]);
    expect(fetcher.fetchCalls).toBe(0);
    expect(fetcher.downloadCalls).toBe(0);
    const report = adapter.report();
    expect(report.datasets).toEqual({
      'wa-pdc-contributions': {
        edition: '2026-12-10',
        downloaded_on: TODAY,
        source_url: WA_PDC_CONTRIBUTIONS,
      },
      'wa-pdc-ie': { edition: '2026-12-10', downloaded_on: TODAY, source_url: WA_PDC_IE },
    });
    expect(report.requests).toBe(fetcher.urls.length);
    expect(report.duplicatesRemoved).toBe(0);
    expect(report.rowsRead).toBeGreaterThan(0);
  });
});

describe('the wa-pdc join and links', () => {
  it('a filer whose family name matches and whose given name does not is queued, not linked', () => {
    const filers = parseFilerRows(fixtureRows('filers.json')).filers;
    const filer = filerWhere(
      (f) => f.electionYear === CYCLE && waPdcProfile.chamberOf(f.officeText) === 'senate',
    );
    const family = filerNameVariants(filer.candidateName, 'first_last')[0]?.last ?? null;
    const someone = person({
      firstName: 'Fixture',
      lastName: family,
      chamber: 'senate',
      district: Number(filer.district),
    });
    const { proposals, noFiler } = proposeLinks({
      persons: [someone],
      filers,
      profile: waPdcProfile,
      rule: 'latest_campaign',
      pairs: NO_PAIRS,
      today: TODAY,
    });
    expect(noFiler).toEqual([]);
    // Every campaign for the seat since 2018 is proposed, the capture year's among them.
    expect(proposals.filter((p) => p.cycle === CYCLE)).toEqual([
      expect.objectContaining({
        personKey: someone.personKey,
        filerId: filer.filerId,
        cycle: CYCLE,
        tier: 'chamber_district_family',
        outcome: 'given_name_disagrees',
      }),
    ]);
    const seatCampaigns = filers.filter(
      (f) =>
        f.district === filer.district &&
        waPdcProfile.chamberOf(f.officeText) === 'senate' &&
        f.candidateName.toUpperCase().includes((family ?? '').toUpperCase()),
    );
    expect(proposals.map((p) => p.filerId).sort()).toEqual(
      seatCampaigns.map((f) => f.filerId).sort(),
    );
    expect(new Set(proposals.map((p) => p.outcome))).toEqual(new Set(['given_name_disagrees']));
    const used = usedLinks({
      state: 'WA',
      rule: 'latest_campaign',
      proposals,
      noFiler,
      entries: [],
      filers: new Map(filers.map((f) => [f.filerId, f])),
    });
    expect(used.links).toEqual([]);
    expect(used.queue).toEqual(
      proposals.map(() =>
        expect.objectContaining({
          kind: 'state_given_name_disagrees',
          personKey: someone.personKey,
        }),
      ),
    );
  });

  it('a nickname agrees and the parenthetical second name is a variant', () => {
    const filers = parseFilerRows(fixtureRows('filers.json')).filers;
    // A filer written "First Last (Nick Last)": the second form's given name is a variant.
    const twoForms = filerWhere(
      (f) =>
        f.electionYear === CYCLE &&
        /\(([^)]+)\)/.exec(f.candidateName)?.[1]?.split(' ').length === 2,
    );
    const variants = filerNameVariants(twoForms.candidateName, 'first_last');
    expect(variants).toHaveLength(2);
    const second = variants[1];
    const first = variants[0];
    if (second?.first === null || second === undefined || first === undefined)
      throw new Error('no variant');
    expect(givenNameRule(second.first, variants, NO_PAIRS)).toBe('exact');
    const bySecond = person({
      firstName: second.first,
      lastName: first.last,
      chamber: waPdcProfile.chamberOf(twoForms.officeText) ?? 'house',
      district: Number(twoForms.district),
    });
    const proposed = proposeLinks({
      persons: [bySecond],
      filers,
      profile: waPdcProfile,
      rule: 'latest_campaign',
      pairs: NO_PAIRS,
      today: TODAY,
    }).proposals;
    expect(proposed.filter((p) => p.cycle === CYCLE)).toEqual([
      expect.objectContaining({ filerId: twoForms.filerId, outcome: 'proposed' }),
    ]);

    // A person named by a listed nickname of the filer's given name agrees by the nickname rule.
    const plain = filerWhere((f) => f.electionYear === CYCLE && !f.candidateName.includes('('));
    const plainFirst = filerNameVariants(plain.candidateName, 'first_last')[0];
    if (plainFirst?.first === null || plainFirst === undefined) throw new Error('no given name');
    const nickname = 'fixturenick';
    const pairs: ReadonlySet<string> = new Set([`${plainFirst.first.toLowerCase()}|${nickname}`]);
    const byNickname = person({
      personKey: 'openstates:ocd-person/fixture-wa-2',
      firstName: 'Fixturenick',
      lastName: plainFirst.last,
      chamber: waPdcProfile.chamberOf(plain.officeText) ?? 'house',
      district: Number(plain.district),
    });
    const withPairs = proposeLinks({
      persons: [byNickname],
      filers,
      profile: waPdcProfile,
      rule: 'latest_campaign',
      pairs,
      today: TODAY,
    }).proposals;
    expect(withPairs.filter((p) => p.cycle === CYCLE)).toEqual([
      expect.objectContaining({
        filerId: plain.filerId,
        outcome: 'proposed',
        evidence: expect.objectContaining({ givenNameRule: 'nickname' }) as object,
      }),
    ]);
    const withoutPairs = proposeLinks({
      persons: [byNickname],
      filers,
      profile: waPdcProfile,
      rule: 'latest_campaign',
      pairs: NO_PAIRS,
      today: TODAY,
    }).proposals;
    expect(withoutPairs.filter((p) => p.cycle === CYCLE).map((p) => p.outcome)).toEqual([
      'given_name_disagrees',
    ]);
  });

  it('a filer with 2018, 2020 and 2024 campaigns gives three windows; a 2016 campaign gives none', () => {
    const campaign = (filerId: string, year: number): StateFiler => ({
      filerId,
      officeText: 'STATE REPRESENTATIVE',
      district: '7',
      candidateName: 'Jane Fixture',
      electionYear: year,
    });
    const filers = [
      campaign('F2016', 2016),
      campaign('F2018', 2018),
      campaign('F2020', 2020),
      campaign('F2024', 2024),
    ];
    const jane = person({ firstName: 'Jane', lastName: 'Fixture', chamber: 'house', district: 7 });
    const { proposals, noFiler } = proposeLinks({
      persons: [jane],
      filers,
      profile: waPdcProfile,
      rule: 'latest_campaign',
      pairs: NO_PAIRS,
      today: TODAY,
    });
    expect(noFiler).toEqual([]);
    expect(proposals.map((p) => [p.filerId, p.cycle, p.outcome])).toEqual([
      ['F2018', 2018, 'proposed'],
      ['F2020', 2020, 'proposed'],
      ['F2024', 2024, 'proposed'],
    ]);
    const byId = new Map(filers.map((f) => [f.filerId, f]));
    // Unreviewed, nothing is used: each older campaign goes to the review queue.
    const unreviewed = usedLinks({
      state: 'WA',
      rule: 'latest_campaign',
      proposals,
      noFiler,
      entries: [],
      filers: byId,
    });
    expect(unreviewed.links).toEqual([]);
    expect(unreviewed.queue.map((q) => [q.kind, q.filerId, q.cycle])).toEqual([
      ['state_link_proposed', 'F2018', 2018],
      ['state_link_proposed', 'F2020', 2020],
      ['state_link_proposed', 'F2024', 2024],
    ]);
    // Reviewed, each campaign is its own window of its own election year.
    const entries: LinksFileEntry[] = proposals.map((p) => ({
      person: p.personKey,
      scope: 'WA',
      decision: 'link',
      cycle: p.cycle ?? 0,
      fec_candidate_id: null,
      fec_committee_id: null,
      state_filer_id: p.filerId,
      link_kind: 'campaign',
      decided_on: '2026-12-01',
    }));
    const used = usedLinks({
      state: 'WA',
      rule: 'latest_campaign',
      proposals,
      noFiler,
      entries,
      filers: byId,
    });
    expect(used.queue).toEqual([]);
    const windows = windowsFor({
      rule: 'latest_campaign',
      links: used.links,
      chamberOf: () => 'house',
      termYears: null,
    });
    expect(windows.map((w) => [w.cycle, w.from, w.to, w.filerIds])).toEqual([
      [2018, '2017-01-01', '2018-12-31', ['F2018']],
      [2020, '2019-01-01', '2020-12-31', ['F2020']],
      [2024, '2023-01-01', '2024-12-31', ['F2024']],
    ]);
  });

  it('an unreviewed spelling is never named', () => {
    const rows = parseContributionPage(fixtureRows('contributions-org.json')).named;
    const classified = classify(rows, waPdcProfile);
    expect(classified.unknownClasses).toEqual([]);
    // The spelling with the most cents is left out of the table; every other spelling is listed.
    const centsBySpelling = new Map<string, number>();
    for (const row of rows) {
      const spelling = spellingKey(row.organisationName ?? '');
      centsBySpelling.set(spelling, (centsBySpelling.get(spelling) ?? 0) + row.amountCents);
    }
    const [omitted, omittedCents] = [...centsBySpelling.entries()].sort(
      (a, b) => b[1] - a[1],
    )[0] ?? ['', 0];
    const listed = [...centsBySpelling.keys()].filter((spelling) => spelling !== omitted);
    const donors = donorIndex({
      state: 'WA',
      reviewedOn: '2026-12-01',
      sha256: 'a'.repeat(64),
      donors: listed.map((spelling, i) => ({
        key: `state:WA:fixture-donor-${String(i + 1)}`,
        name: `Fixture Donor ${String(i + 1)}`,
        spellings: [spelling],
        decidedOn: '2026-12-01',
      })),
    });
    const filerIds = [...new Set(rows.map((row) => row.filerId))].sort();
    const links: UsedLink[] = filerIds.map((filerId, i) => ({
      personKey: `openstates:ocd-person/fixture-wa-${String(i + 1)}`,
      filerId,
      cycle: CYCLE,
      method: 'state_rule',
      reviewedOn: '2026-12-01',
      committeeName: 'Fixture Campaign',
    }));
    const built = buildStateReceipts({
      state: 'WA',
      scopeEntry: waScope(),
      profile: waPdcProfile,
      links,
      windows: [window(filerIds)],
      rows: classified.rows,
      spending: [],
      donors,
      today: TODAY,
      now: NOW.toISOString(),
    });
    expect(omittedCents).toBeGreaterThan(0);
    expect(built.unnamedOrgCents).toBe(omittedCents);
    expect(built.unnamedOrgRows).toBe(
      rows.filter((row) => spellingKey(row.organisationName ?? '') === omitted).length,
    );
    expect(built.receipts.length).toBeGreaterThan(0);
    const entities = new Set(donors.values());
    expect(built.receipts.every((receipt) => entities.has(receipt.entity_key))).toBe(true);
    expect(JSON.stringify(built.receipts).toUpperCase()).not.toContain(omitted);
  });

  it("the report link is the PDC report page of the row's report number, on a host of the WA scope's official_hosts", () => {
    const scope = waScope();
    const org = parseContributionPage(fixtureRows('contributions-org.json')).named;
    const ie = parseSpendingRows(fixtureRows('ie.json'), (row) => row.committeeId).spending;
    const direct = org[0];
    const spent = ie[0];
    if (direct === undefined || spent === undefined) throw new Error('empty fixtures');
    const directUrl = waPdcProfile.reportUrl(direct.reportId, direct.filerId);
    expect(directUrl).toBe(
      `https://my.pdc.wa.gov/public/registrations/campaign-finance-report/${str(fixtureRows('contributions-org.json')[0], 'report_number')}`,
    );
    expect(directUrl).toBe(waPdcReportUrl(direct.reportId));
    // A spending row is a C-6 report: its receipt is the PDC's document of that report.
    const spentUrl = waPdcProfile.reportUrl(spent.reportId, spent.filerId);
    expect(spentUrl).toBe(
      `https://my.pdc.wa.gov/public/document?repno=C6-${str(fixtureRows('ie.json')[0], 'report_number')}`,
    );
    expect(spentUrl).toBe(waPdcC6DocumentUrl(spent.reportId));
    for (const url of [directUrl, spentUrl]) {
      expect(url).not.toBeNull();
      expect(hostAllowed(url ?? '', scope.official_hosts)).toBe(true);
    }
  });
});

// ---------------------------------------------------------------------------------------------
// Statewide campaigns

/** The legislative fixture filers and the statewide campaign's, as one filer response. */
function allFilerRows(): Row[] {
  return [...fixtureRows('filers.json'), ...fixtureRows('statewide-filers.json')];
}

describe('the wa-pdc statewide campaigns', () => {
  it("every statewide office the adapter lists is an office value of the capture's offices.json and names a statewide office type, and chamberOf stays null for it", () => {
    const offices = new Set(fixtureRows('offices.json').map((row) => str(row, 'office')));
    for (const [office, type] of Object.entries(WA_STATEWIDE_OFFICES)) {
      expect(offices.has(office), office).toBe(true);
      expect(STATE_SCOPE_STATEWIDE_TYPES, office).toContain(type);
      expect(waPdcProfile.statewideOfficeOf?.(` ${office.toLowerCase()} `)).toBe(type);
      expect(waPdcProfile.chamberOf(office), office).toBeNull();
    }
    for (const office of [
      'STATE REPRESENTATIVE',
      'STATE SENATOR',
      'SUPERIOR COURT JUDGE',
      'MAYOR',
    ]) {
      expect(offices.has(office), office).toBe(true);
      expect(waPdcProfile.statewideOfficeOf?.(office) ?? null, office).toBeNull();
    }
    expect(waPdcProfile.chamberOf('STATE SENATOR')).toBe('senate');
    expect(waPdcProfile.statewideOfficeOf?.(null) ?? null).toBeNull();
    const ieTypes = new Set(
      fixtureRows('ie-offices.json')
        .map((row) => row['candidate_office_type'])
        .filter((type): type is string => typeof type === 'string'),
    );
    for (const type of WA_IE_OFFICE_TYPES) {
      expect(ieTypes.has(type), type).toBe(true);
    }
    expect(WA_IE_OFFICE_TYPES).toEqual(expect.arrayContaining(['Legislative', 'Statewide']));
  });

  it('the filer query asks for both chambers and every statewide office, and the spending query for the statewide campaigns too', async () => {
    const fetcher = fakeFetcher([
      metadataRoute(),
      dataRoute({ statewideFilers: fixtureText('statewide-filers.json') }),
    ]);
    const adapter = createWaPdcAdapter({ recordedFields: RECORDED });
    const ctx = context(fetcher);
    const filers = await collect(adapter.filers(ctx));
    await collect(adapter.spending(ctx, window(filers.map((filer) => filer.filerId))));
    const urls = fetcher.urls.map((url) => new URL(url));
    const filerQueries = urls.filter((url) => select(url) === SELECT_FILERS);
    expect(filerQueries.map((url) => url.searchParams.get('$where'))).toEqual(
      WA_FILER_OFFICE_GROUPS.map((offices) => waFilerWhere(offices)),
    );
    expect(WA_FILER_OFFICE_GROUPS.flat()).toEqual(WA_FILER_OFFICES);
    expect(filers.length).toBe(parseFilerRows(allFilerRows()).filers.length);
    for (const office of [
      'STATE REPRESENTATIVE',
      'STATE SENATOR',
      ...Object.keys(WA_STATEWIDE_OFFICES),
    ]) {
      expect(waFilerWhere()).toContain(`'${office}'`);
    }
    const spending = urls.find((url) => select(url) === SELECT_IE);
    expect(spending?.searchParams.get('$where')).toContain("'Statewide'");
    // The saved statewide campaign was captured through the adapter's own filer condition.
    const sidecar = JSON.parse(fixtureText('statewide-filers.json.meta.json')) as { url: string };
    expect(new URL(sidecar.url).searchParams.get('$where')?.startsWith(waFilerWhere())).toBe(true);
  });

  it('a statewide filer is resolved to its office type and a legislative one is not', () => {
    const parsed = parseFilerRows(allFilerRows());
    const statewideIds = new Set(committeesOf(fixtureRows('statewide-filers.json')));
    const statewide = parsed.filers.filter((filer) => statewideIds.has(filer.filerId));
    const legislative = parsed.filers.filter((filer) => !statewideIds.has(filer.filerId));
    expect(statewide.length).toBeGreaterThan(1);
    expect(legislative.length).toBeGreaterThan(1);
    for (const filer of statewide) {
      expect(filer.officeText).toBe('GOVERNOR');
      expect(waPdcProfile.statewideOfficeOf?.(filer.officeText)).toBe('governor');
      expect(waPdcProfile.chamberOf(filer.officeText)).toBeNull();
      expect(filer.district).toBeNull();
      expect(filer.electionYear).toBe(2024);
    }
    for (const filer of legislative) {
      expect(waPdcProfile.chamberOf(filer.officeText)).not.toBeNull();
      expect(waPdcProfile.statewideOfficeOf?.(filer.officeText) ?? null).toBeNull();
    }
  });

  it('a statewide person is linked only through office_full_name, and a legislator never through it', () => {
    const filers = parseFilerRows(allFilerRows()).filers;
    const statewide = filers.filter(
      (filer) => (waPdcProfile.statewideOfficeOf?.(filer.officeText) ?? null) !== null,
    );
    const familyOf = (filer: StateFiler): string =>
      filerNameVariants(filer.candidateName, 'first_last')[0]?.last ?? '';
    const filer = statewide.find(
      (item) =>
        familyOf(item) !== '' &&
        filers.filter((other) => familyOf(other) === familyOf(item)).length === 1,
    );
    const parts =
      filer === undefined ? undefined : filerNameVariants(filer.candidateName, 'first_last')[0];
    if (filer === undefined || parts === undefined) {
      throw new Error('statewide-filers.json holds no campaign with a family name of its own');
    }
    const governor = person({
      personKey: 'roster:fixture-wa-governor',
      firstName: parts.first,
      lastName: parts.last,
      chamber: null,
      officeTypeId: 'governor',
    });
    const propose = (persons: StatePerson[]) =>
      proposeLinks({
        persons,
        filers,
        profile: waPdcProfile,
        rule: 'latest_campaign',
        pairs: NO_PAIRS,
        today: TODAY,
      });
    const linked = propose([governor]);
    expect(linked.proposals).toEqual([
      expect.objectContaining({
        personKey: governor.personKey,
        filerId: filer.filerId,
        cycle: 2024,
        tier: 'office_full_name',
        outcome: 'proposed',
      }),
    ]);
    // Washington lists no full_name tier: another statewide office of the same name finds no filer.
    const general = propose([{ ...governor, officeTypeId: 'attorney-general' }]);
    expect(general.proposals).toEqual([]);
    expect(general.noFiler).toEqual([governor.personKey]);
    // A legislator of the same name is never tried on office_full_name.
    const member = propose([
      { ...governor, chamber: 'senate', district: 99, officeTypeId: 'state-senate' },
    ]);
    expect(member.proposals).toEqual([]);
    // The given-name rule holds: the family name alone matches no statewide filer.
    const other = propose([{ ...governor, firstName: 'Fixture' }]);
    expect(other.proposals).toEqual([]);
    expect(other.noFiler).toEqual([governor.personKey]);
  });
});

// ---------------------------------------------------------------------------------------------
// Local campaigns

/**
 * Fixture B-jurisdictions named as Washington's own: the saved campaigns' city and school district,
 * a county, and the school district and city that share the city's and the school district's name.
 */
const CENTRALIA_CITY: JurisdictionName = { source_key: 'census:fixture-1', name: 'Centralia city' };
const MEDICAL_LAKE_SD: JurisdictionName = {
  source_key: 'census:fixture-2',
  name: 'Medical Lake School District',
};
const KING_COUNTY: JurisdictionName = { source_key: 'census:fixture-3', name: 'King County' };
const CENTRALIA_SD: JurisdictionName = {
  source_key: 'census:fixture-4',
  name: 'Centralia School District',
};
const MEDICAL_LAKE_CITY: JurisdictionName = {
  source_key: 'census:fixture-5',
  name: 'Medical Lake city',
};
const OWN_NAMES: readonly JurisdictionName[] = [CENTRALIA_CITY, MEDICAL_LAKE_SD, KING_COUNTY];
const SHARED_NAMES: readonly JurisdictionName[] = [...OWN_NAMES, CENTRALIA_SD, MEDICAL_LAKE_CITY];

function localFilers(): StateFiler[] {
  return parseFilerRows(fixtureRows('local-filers.json')).filers;
}

function localFiler(office: string): StateFiler {
  const found = localFilers().find((filer) => filer.officeText === office);
  if (found === undefined) {
    throw new Error(`local-filers.json holds no ${office} campaign`);
  }
  return found;
}

/** A holder of a local office, named as the redacted filers are. */
function localPerson(extra: Partial<StatePerson> & Pick<StatePerson, 'officeTypeId'>): StatePerson {
  return person({
    personKey: 'roster:fixture-wa-local',
    firstName: 'Fixture',
    lastName: 'Person',
    chamber: null,
    jurisdictionKey: CENTRALIA_CITY.source_key,
    localDistrict: null,
    ...extra,
  });
}

function proposeLocal(
  persons: StatePerson[],
  jurisdictions: readonly JurisdictionName[],
  filers: StateFiler[] = localFilers(),
) {
  return proposeLinks({
    persons,
    filers,
    profile: waPdcProfile,
    rule: 'latest_campaign',
    pairs: NO_PAIRS,
    today: TODAY,
    jurisdictions,
  });
}

describe('the wa-pdc local campaigns', () => {
  it("every local office the adapter lists is a Local or Judicial office of the capture's local-offices.json and names a local office type, and chamberOf and statewideOfficeOf stay null for it", () => {
    const rows = fixtureRows('local-offices.json');
    const localTypes = loadLocalOfficeTypes(repoRoot());
    const captured = new Map(rows.map((row) => [str(row, 'office'), row['jurisdiction_type']]));
    for (const [office, type] of Object.entries(WA_LOCAL_OFFICES)) {
      expect(WA_LOCAL_JURISDICTION_TYPES, office).toContain(captured.get(office));
      if (type !== null) {
        expect(localTypes.has(type), office).toBe(true);
        expect(waPdcProfile.localOfficeOf?.(` ${office.toLowerCase()} `, 'KING CO')).toEqual({
          officeTypeId: type,
          jurisdictionName: 'KING COUNTY',
          district: null,
        });
      } else {
        expect(waPdcProfile.localOfficeOf?.(office, 'KING CO') ?? null, office).toBeNull();
      }
      expect(waPdcProfile.chamberOf(office), office).toBeNull();
      expect(waPdcProfile.statewideOfficeOf?.(office) ?? null, office).toBeNull();
    }
    // Every Local or Judicial office of the capture that is no state office is listed.
    const stateOffices = new Set<string>(WA_FILER_OFFICES);
    for (const row of rows) {
      const office = str(row, 'office');
      if (WA_LOCAL_JURISDICTION_TYPES.includes(String(row['jurisdiction_type']))) {
        expect(stateOffices.has(office) || Object.hasOwn(WA_LOCAL_OFFICES, office), office).toBe(
          true,
        );
      }
    }
    // A state office or a filer with no jurisdiction names no local office.
    expect(waPdcProfile.localOfficeOf?.('STATE SENATOR', 'KING CO') ?? null).toBeNull();
    expect(waPdcProfile.localOfficeOf?.('MAYOR', null) ?? null).toBeNull();
    expect(waPdcProfile.localOfficeOf?.(null, 'KING CO') ?? null).toBeNull();
    expect(WA_LOCAL_FILER_OFFICE_GROUPS.flat().sort()).toEqual(
      Object.keys(WA_LOCAL_OFFICES).sort(),
    );
  });

  it('the local filer query asks for every local office with the local jurisdiction types, groups by the jurisdiction, and by the position only when the recorded fields name it', async () => {
    const run = async (recordedFields: () => Promise<RecordedFields>) => {
      const fetcher = fakeFetcher([
        metadataRoute(),
        dataRoute({ localFilers: fixtureText('local-filers.json') }),
      ]);
      const adapter = createWaPdcAdapter({ recordedFields });
      const filers = await collect(adapter.filers(context(fetcher)));
      const local = fetcher.urls
        .map((url) => new URL(url))
        .filter((url) => (url.searchParams.get('$select') ?? '').includes('jurisdiction'));
      return { filers, local };
    };
    const withPosition = await run(RECORDED);
    expect(withPosition.local.map((url) => url.searchParams.get('$where'))).toEqual(
      WA_LOCAL_FILER_OFFICE_GROUPS.map((offices) => waLocalFilerWhere(offices)),
    );
    for (const url of withPosition.local) {
      expect(url.searchParams.get('$select')).toBe(SELECT_LOCAL_FILERS);
      expect(url.searchParams.get('$group')).toBe(localFilerGroup(WA_POSITION_COLUMN).join(','));
      expect(url.searchParams.get('$where')).toContain("jurisdiction_type in('Local','Judicial')");
    }
    // The saved local campaigns were captured through the adapter's own local condition.
    const sidecar = JSON.parse(fixtureText('local-filers.json.meta.json')) as { url: string };
    expect(
      new URL(sidecar.url).searchParams
        .get('$where')
        ?.startsWith(waLocalFilerWhere(Object.keys(WA_LOCAL_OFFICES))),
    ).toBe(true);
    const council = withPosition.filers.find((filer) => filer.officeText === 'CITY COUNCIL MEMBER');
    expect(council?.jurisdictionText).toBe('CITY OF CENTRALIA');
    expect(council?.district).toBe('POSITION 2');

    // The register as committed lists no position: the column is neither grouped nor read.
    const withoutPosition = await run(async () => {
      const recorded = await RECORDED();
      return {
        ...recorded,
        'wa-pdc-contributions': (recorded['wa-pdc-contributions'] ?? []).filter(
          (column) => column !== WA_POSITION_COLUMN,
        ),
      };
    });
    for (const url of withoutPosition.local) {
      expect(url.searchParams.get('$select')).toBe(SELECT_LOCAL_FILERS_NO_POSITION);
      expect(url.searchParams.get('$select')).not.toContain(WA_POSITION_COLUMN);
    }
    expect(withoutPosition.local).toHaveLength(WA_LOCAL_FILER_OFFICE_GROUPS.length);
  });

  it('a local filer resolves to its jurisdiction and office type', () => {
    const council = localFiler('CITY COUNCIL MEMBER');
    const school = localFiler('SCHOOL DIRECTOR');
    for (const [filer, type, jurisdiction, seat] of [
      [council, 'city-council', CENTRALIA_CITY, '2'],
      [school, 'school-board', MEDICAL_LAKE_SD, '3'],
    ] as const) {
      expect(filer.electionYear).toBe(2023);
      expect(filer.candidateName).toBe('Fixture Person');
      const local = waPdcProfile.localOfficeOf?.(filer.officeText, filer.jurisdictionText ?? null);
      expect(local?.officeTypeId).toBe(type);
      expect(jurisdictionKeyOf(local?.jurisdictionName ?? null, OWN_NAMES)).toBe(
        jurisdiction.source_key,
      );
      expect(seatLabelKey(filer.district)).toBe(seat);
      expect(waPdcProfile.chamberOf(filer.officeText)).toBeNull();
    }
  });

  it('a council filer links to the holder of its jurisdiction, office and seat, and to no other', () => {
    const holder = localPerson({ officeTypeId: 'city-council', localDistrict: 'position-2' });
    const linked = proposeLocal([holder], OWN_NAMES);
    expect(linked.proposals).toEqual([
      expect.objectContaining({
        personKey: holder.personKey,
        filerId: localFiler('CITY COUNCIL MEMBER').filerId,
        cycle: 2023,
        tier: 'jurisdiction_office_full_name',
        outcome: 'proposed',
      }),
    ]);
    // A holder whose seat is not known is still tried on the office and the jurisdiction.
    expect(proposeLocal([{ ...holder, localDistrict: null }], OWN_NAMES).proposals).toHaveLength(1);
    // Another seat, another office type, another jurisdiction: no filer.
    for (const other of [
      { ...holder, localDistrict: 'position-3' },
      { ...holder, officeTypeId: 'mayor' },
      { ...holder, jurisdictionKey: KING_COUNTY.source_key },
    ]) {
      const result = proposeLocal([other], OWN_NAMES);
      expect(result.proposals).toEqual([]);
      expect(result.noFiler).toEqual([holder.personKey]);
    }
    // The given-name rule holds for a local person.
    expect(proposeLocal([{ ...holder, firstName: 'Other' }], OWN_NAMES).proposals).toEqual([]);
    // The school director's campaign goes to the holder of the school board.
    const director = localPerson({
      personKey: 'roster:fixture-wa-school',
      officeTypeId: 'school-board',
      jurisdictionKey: MEDICAL_LAKE_SD.source_key,
      localDistrict: 'position-3',
    });
    expect(proposeLocal([director], OWN_NAMES).proposals.map((p) => p.filerId)).toEqual([
      localFiler('SCHOOL DIRECTOR').filerId,
    ]);
  });

  it('a city and its school district of one name are told apart by their kinds', () => {
    // Bellevue's city and school district, as PDC files them: each names its own kind.
    const bellevue: readonly JurisdictionName[] = [
      { source_key: 'census:fixture-21', name: 'Bellevue city', kind: 'city' },
      {
        source_key: 'census:fixture-22',
        name: 'Bellevue School District',
        kind: 'school_district',
      },
    ];
    const resolve = (office: string, jurisdiction: string) =>
      jurisdictionKeyOf(
        waPdcProfile.localOfficeOf?.(office, jurisdiction)?.jurisdictionName ?? null,
        bellevue,
      );
    expect(resolve('CITY COUNCIL MEMBER', 'CITY OF BELLEVUE')).toBe('census:fixture-21');
    expect(resolve('SCHOOL DIRECTOR', 'BELLEVUE SD 405')).toBe('census:fixture-22');
    // With their kinds known, the saved campaigns' city and school district are their own again.
    const kinds: Readonly<Record<string, string>> = {
      [CENTRALIA_CITY.source_key]: 'city',
      [MEDICAL_LAKE_CITY.source_key]: 'city',
      [MEDICAL_LAKE_SD.source_key]: 'school_district',
      [CENTRALIA_SD.source_key]: 'school_district',
      [KING_COUNTY.source_key]: 'county',
    };
    const kinded: JurisdictionName[] = SHARED_NAMES.map((row) => {
      const kind = kinds[row.source_key];
      return kind === undefined ? row : { ...row, kind };
    });
    const holders = [
      localPerson({ officeTypeId: 'city-council', localDistrict: 'position-2' }),
      localPerson({
        personKey: 'roster:fixture-wa-school',
        officeTypeId: 'school-board',
        jurisdictionKey: MEDICAL_LAKE_SD.source_key,
        localDistrict: 'position-3',
      }),
    ];
    expect(proposeLocal(holders, kinded).proposals).toEqual(
      proposeLocal(holders, OWN_NAMES).proposals,
    );
    expect(proposeLocal(holders, kinded).proposals.length).toBeGreaterThan(0);
  });

  it('a filer whose jurisdiction name matches two jurisdictions is not linked', () => {
    // With no kind known, "CITY OF CENTRALIA" and "MEDICAL LAKE SD 326" each read as both a city
    // and a school district.
    for (const filer of localFilers()) {
      const local = waPdcProfile.localOfficeOf?.(filer.officeText, filer.jurisdictionText ?? null);
      expect(jurisdictionKeyOf(local?.jurisdictionName ?? null, SHARED_NAMES)).toBeNull();
    }
    const holders = [
      localPerson({ officeTypeId: 'city-council', localDistrict: 'position-2' }),
      localPerson({
        personKey: 'roster:fixture-wa-school',
        officeTypeId: 'school-board',
        jurisdictionKey: MEDICAL_LAKE_SD.source_key,
      }),
    ];
    const result = proposeLocal(holders, SHARED_NAMES);
    expect(result.proposals).toEqual([]);
    expect(result.noFiler).toEqual(holders.map((holder) => holder.personKey));
  });

  it('a local person is linked only through jurisdiction_office_full_name or full_name', () => {
    expect(waPdcProfile.tiers).not.toContain('full_name');
    const filers = [...localFilers(), ...parseFilerRows(allFilerRows()).filers];
    const holder = localPerson({ officeTypeId: 'city-council' });
    const tiers = proposeLocal([holder], OWN_NAMES, filers).proposals.map((p) => p.tier);
    expect(tiers).toEqual(['jurisdiction_office_full_name']);
    // A legislator or a statewide person of the same name never takes a local campaign.
    const legislator = { ...holder, jurisdictionKey: null, chamber: 'house' as const, district: 2 };
    const statewide = { ...holder, jurisdictionKey: null, officeTypeId: 'governor' };
    for (const other of [legislator, statewide]) {
      const result = proposeLocal([other], OWN_NAMES, localFilers());
      expect(result.proposals).toEqual([]);
    }
    // A local person with no jurisdiction of its own resolved is no local person, and no other tier
    // names a local campaign.
    expect(
      proposeLocal([{ ...holder, jurisdictionKey: null }], OWN_NAMES, localFilers()).proposals,
    ).toEqual([]);
  });

  it('a mini-reporting campaign has no filer', async () => {
    const mini = fixtureRows('local-mini.json');
    expect(mini.length).toBeGreaterThan(0);
    for (const row of mini) {
      expect(row['reporting_option']).toBe('mini');
      expect(row['filer_type']).toBe('CA');
      expect(Object.hasOwn(WA_LOCAL_OFFICES, str(row, 'office'))).toBe(true);
    }
    const miniIds = committeesOf(mini);
    // The adapter's own local filer query for those campaigns answered no group.
    const sidecar = JSON.parse(fixtureText('local-mini-filers.json.meta.json')) as { url: string };
    const where = new URL(sidecar.url).searchParams.get('$where') ?? '';
    expect(where.startsWith(waLocalFilerWhere(Object.keys(WA_LOCAL_OFFICES)))).toBe(true);
    expect(where.endsWith(`committee_id in(${miniIds.map((id) => `'${id}'`).join(',')})`)).toBe(
      true,
    );
    expect(fixtureRows('local-mini-filers.json')).toEqual([]);
    // Served those answers, the adapter lists the full-reporting campaigns and no mini one.
    const fetcher = fakeFetcher([
      metadataRoute(),
      dataRoute({
        localFilers: JSON.stringify([
          ...fixtureRows('local-filers.json'),
          ...fixtureRows('local-mini-filers.json'),
        ]),
      }),
    ]);
    const filers = await collect(
      createWaPdcAdapter({ recordedFields: RECORDED }).filers(context(fetcher)),
    );
    const listed = new Set(filers.map((filer) => filer.filerId));
    expect(miniIds.filter((id) => listed.has(id))).toEqual([]);
    expect(committeesOf(fixtureRows('local-filers.json')).every((id) => listed.has(id))).toBe(true);
  });

  it('a local campaign whose office no type covers, or whose jurisdiction is not filed, is not listed and is counted', async () => {
    const [council, school] = fixtureRows('local-filers.json');
    const rows = [
      { ...council, office: 'COUNTY CHARTER REVIEW COMMISSIONER' },
      { ...school, jurisdiction: null },
      { ...school, committee_id: '99999991' },
    ];
    const parsed = parseFilerRows(rows);
    expect(parsed.uncovered).toBe(2);
    expect(parsed.filers.map((filer) => filer.filerId)).toEqual(['99999991']);
    const fetcher = fakeFetcher([
      metadataRoute(),
      dataRoute({ localFilers: JSON.stringify(rows) }),
    ]);
    const adapter = createWaPdcAdapter({ recordedFields: RECORDED });
    const filers = await collect(adapter.filers(context(fetcher)));
    expect(filers.map((filer) => filer.filerId)).toContain('99999991');
    expect(adapter.report().rowsDropped).toContainEqual({
      reason: 'local_office_uncovered',
      count: 2,
    });
  });

  it("PDC's jurisdiction spellings read as Washington's B-jurisdiction names", () => {
    const cases: readonly (readonly [string, string])[] = [
      ['CITY OF AUBURN *', 'CITY OF AUBURN'],
      ['TOWN OF TEKOA', 'TOWN OF TEKOA'],
      ['KING CO', 'KING COUNTY'],
      ['BELLEVUE SD 405', 'BELLEVUE SCHOOL DISTRICT'],
      ['BREMERTON SD 100-C', 'BREMERTON SCHOOL DISTRICT'],
      ['OAK HARBOR SD NO 201', 'OAK HARBOR SCHOOL DISTRICT'],
      ['SEATTLE SCHOOL DIST 001', 'SEATTLE SCHOOL DISTRICT'],
      ['LAKE WA SD 414', 'LAKE WASHINGTON SCHOOL DISTRICT'],
      ['MT VERNON SD 320', 'MOUNT VERNON SCHOOL DISTRICT'],
      ['BENTON FIRE PROT DIST 04', 'BENTON FIRE PROTECTION DISTRICT 4'],
      ['JEFFERSON HOSP DIST 2', 'JEFFERSON PUBLIC HOSPITAL DISTRICT 2'],
      ['KING CO HOSP DIST 1 VALLEY', 'KING COUNTY PUBLIC HOSPITAL DISTRICT 1'],
      ['METROPOLITAN PARK DIST TACOMA', 'TACOMA METROPOLITAN PARK DISTRICT'],
      ['ALDERWOOD WATER & WASTEWATER DIST', 'ALDERWOOD WATER AND WASTEWATER DISTRICT'],
      ['KING CO SUPERIOR COURT', 'KING COUNTY'],
      ['EVERETT MUNICIPAL COURT', 'EVERETT'],
      ['PORT OF ANACORTES', 'PORT OF ANACORTES'],
    ];
    for (const [filed, name] of cases) {
      expect(waJurisdictionName(filed), filed).toBe(name);
    }
    expect(waJurisdictionName(null)).toBeNull();
    expect(waJurisdictionName(' * ')).toBeNull();
    // Each resolves against the B-jurisdiction spelled as Washington's are.
    const named: JurisdictionName[] = [
      { source_key: 'census:fixture-11', name: 'Benton County Fire Protection District 4' },
      { source_key: 'census:fixture-12', name: 'King County Public Hospital District 1' },
      { source_key: 'census:fixture-13', name: 'Tacoma Metropolitan Park District' },
      { source_key: 'census:fixture-14', name: 'Port of Anacortes' },
      { source_key: 'census:fixture-15', name: 'Lake Washington School District' },
    ];
    for (const [filed, key] of [
      ['BENTON FIRE PROT DIST 04', 'census:fixture-11'],
      ['KING CO HOSP DIST 1 VALLEY', 'census:fixture-12'],
      ['METROPOLITAN PARK DIST TACOMA', 'census:fixture-13'],
      ['PORT OF ANACORTES', 'census:fixture-14'],
      ['LAKE WA SD 414', 'census:fixture-15'],
    ] as const) {
      expect(jurisdictionKeyOf(waJurisdictionName(filed), named), filed).toBe(key);
    }
  });

  it('a position names one seat or none', () => {
    const cases: readonly (readonly [string | null, string | null])[] = [
      ['CITY COUNCIL MEMBER, POSITION 1', 'POSITION 1'],
      ['City Council Member At-Large Position 2', 'POSITION 2'],
      ['School Director Position 3', 'POSITION 3'],
      ['At-Large Position B', 'POSITION B'],
      ['City Council Member District 1', 'DISTRICT 1'],
      ['City Council Member District 1, Position 1', null],
      ['City Council Member Ward 2, Position 1', null],
      ['City Council Member At-Large Position', null],
      ['City Council Member At-Large 2-Year', null],
      [null, null],
    ];
    for (const [position, seat] of cases) {
      expect(waPositionSeat(position), String(position)).toBe(seat);
    }
    expect(seatLabelKey(waPositionSeat('CITY COUNCIL MEMBER, POSITION 03'))).toBe('3');
  });

  it('the spending query reads the local campaigns too', async () => {
    const fetcher = fakeFetcher([metadataRoute(), dataRoute({})]);
    const adapter = createWaPdcAdapter({ recordedFields: RECORDED });
    await collect(adapter.spending(context(fetcher), window(['22884'])));
    const spending = fetcher.urls
      .map((url) => new URL(url))
      .find((url) => select(url) === SELECT_IE);
    expect(spending?.searchParams.get('$where')).toContain("'Local'");
    const ieTypes = new Set(
      fixtureRows('ie-offices.json').map((row) => row['candidate_office_type']),
    );
    expect(ieTypes.has('Local')).toBe(true);
  });
});

describe('the wa-pdc registry entry', () => {
  it("wa-pdc is the first entry of STATE_ADAPTERS and stateAdapterFor('WA') returns it", () => {
    expect(STATE_ADAPTERS[0]).toBe(waPdcEntry);
    expect(stateAdapterFor('WA')).toBe(waPdcEntry);
    expect(waPdcEntry.id).toBe('wa-pdc');
    expect(waPdcEntry.state).toBe('WA');
    expect(waPdcEntry.profile).toBe(waPdcProfile);
    expect(waPdcProfile.datasets).toEqual([
      'wa-pdc-contributions',
      'wa-pdc-ie',
      'wa-pdc-expenditures',
      'wa-pdc-summary',
    ]);
    expect(waPdcEntry.create(unclassifiedStateClassifier())).not.toBe(
      waPdcEntry.create(unclassifiedStateClassifier()),
    );
  });

  it('every column the adapter names is in the fields list data/sources.yaml records for its dataset', async () => {
    const sources = await loadSources();
    for (const [datasetId, sourceId] of [
      ['kv7h-kjye', 'wa-pdc-contributions'],
      ['67cp-h962', 'wa-pdc-ie'],
    ] as const) {
      const fields = sources.find((entry) => entry.id === sourceId)?.fields ?? null;
      expect(fields).not.toBeNull();
      const recorded = new Set(fields ?? []);
      expect(WA_PDC_COLUMNS[datasetId].length).toBeGreaterThan(0);
      expect(WA_PDC_COLUMNS[datasetId].filter((column) => !recorded.has(column))).toEqual([]);
    }
  });

  it("every committed fixture under __fixtures__/wa that is not named zz- has a sidecar holding only url, fetchedAt, sha256, contentType and, together or not at all, originalSha256 and transformations; each full-row fixture's sidecar holds an originalSha256 of 64 lower-case hex characters different from its sha256 and a transformations entry beginning `redacted: `", async () => {
    const names = readdirSync(FIXTURE_DIR).sort();
    expect(names.filter((name) => name.startsWith('zz-'))).toEqual([]);
    const sidecars = names.filter((name) => name.endsWith('.meta.json'));
    const files = names.filter((name) => !name.endsWith('.meta.json'));
    expect(sidecars).toHaveLength(22);
    expect(files).toHaveLength(22);
    const redactedCopies = new Set([
      'contributions-full.json',
      'ie-full.json',
      'expenditures.json',
      'expenditures-full.json',
      'local-filers.json',
    ]);
    const allowed = new Set([
      'url',
      'fetchedAt',
      'sha256',
      'contentType',
      'originalSha256',
      'transformations',
    ]);
    for (const name of files) {
      const path = waFixturePath(name);
      const raw = JSON.parse(readFileSync(waFixturePath(`${name}.meta.json`), 'utf8')) as Record<
        string,
        unknown
      >;
      expect(Object.keys(raw).filter((key) => !allowed.has(key))).toEqual([]);
      expect(SidecarSchema.safeParse(raw).success).toBe(true);
      const { meta } = await readSavedSample(path);
      expect(meta.originalSha256 === undefined).toBe(meta.transformations === undefined);
      const redacted = (meta.transformations ?? []).filter((entry) =>
        entry.startsWith('redacted: '),
      );
      if (redactedCopies.has(name)) {
        expect(meta.originalSha256).toMatch(/^[0-9a-f]{64}$/);
        expect(meta.originalSha256).not.toBe(meta.sha256);
        expect(redacted).toHaveLength(1);
      } else {
        expect(redacted).toEqual([]);
      }
    }
  });
});

// ---------------------------------------------------------------------------------------------
// Expenditures and the campaign summaries' expenditure totals (PIPE-money-state step 4b)

/** The committees of the saved expenditure sample, ascending. */
const EXPENDITURE_COMMITTEES = ['26387', '31714', '31793'];

/** True for a saved row the adapter keeps: itemised, and not a total of small expenditures. */
function itemisedRow(row: Row): boolean {
  return (
    row.itemized_or_non_itemized === 'Itemized' &&
    row.origin !== 'A/LE50' &&
    !WA_NOT_ITEMISED_LABEL.test(typeof row.recipient_name === 'string' ? row.recipient_name : '')
  );
}

/** The filed cents of the saved itemised rows of one committee, summed from the file itself. */
function savedItemisedCents(committee: string): number {
  return fixtureRows('expenditures.json')
    .filter((row) => row.committee_id === committee && itemisedRow(row))
    .reduce((sum, row) => sum + parseCents(str(row, 'amount')), 0);
}

function summaryWith(change: (row: Row) => Row): string {
  return JSON.stringify(fixtureRows('summary.json').map(change));
}

async function readExpenditures(
  files: { expenditures?: string; summary?: string; lastModified?: string } = {},
): Promise<{
  rows: StateExpenditureRow[];
  totals: StateExpenditureTotal[];
  fetcher: FakeFetcher;
  adapter: ReturnType<typeof createWaPdcAdapter>;
}> {
  const fetcher = fakeFetcher([metadataRoute(), dataRoute(files)]);
  const adapter = createWaPdcAdapter({ recordedFields: RECORDED });
  const ctx = context(fetcher);
  const rows = await collect(adapter.expenditures(ctx, window(EXPENDITURE_COMMITTEES)));
  const totals = await collect(adapter.expenditureTotals(ctx, window(EXPENDITURE_COMMITTEES)));
  return { rows, totals, fetcher, adapter };
}

function buildLines(rows: StateExpenditureRow[], totals: StateExpenditureTotal[]) {
  return buildStateSpendingLines({
    scope: 'WA',
    profile: waPdcProfile,
    stateSiteUrl: waScope().state_site_url,
    reads: [{ window: window(EXPENDITURE_COMMITTEES), rows, totals }],
    purposeMap: NO_PURPOSE_MAP,
    now: NOW.toISOString(),
  });
}

describe('the wa-pdc expenditures', () => {
  it('the expenditure query selects no recipient address column; the name and ZIP code go to the run’s count only', async () => {
    const { rows, fetcher } = await readExpenditures();
    const urls = fetcher.urls.map((url) => new URL(url));
    expect(urls.filter((url) => url.pathname.startsWith('/api/views/')).map((u) => u.href)).toEqual(
      [WA_PDC_METADATA('tijg-9zyp'), WA_PDC_METADATA('3h9x-7bvm')],
    );
    const data = urls.filter((url) => url.pathname.startsWith('/resource/'));
    expect(data.map((url) => `${url.origin}${url.pathname}`)).toEqual([
      WA_PDC_EXPENDITURES,
      WA_PDC_SUMMARY,
    ]);
    const [expenditures, summary] = data;
    expect(select(expenditures ?? new URL(WA_PDC_EXPENDITURES))).toBe(SELECT_EXPENDITURES);
    expect(EXPENDITURE_SELECT.join(',')).toBe(SELECT_EXPENDITURES);
    expect(select(summary ?? new URL(WA_PDC_SUMMARY))).toBe(SELECT_SUMMARY);
    expect(SUMMARY_SELECT.join(',')).toBe(SELECT_SUMMARY);
    for (const url of data) {
      const list = select(url) ?? '';
      expect(list).not.toMatch(/address|city|state|location|phone|email|payee|creditor|\*/);
      // The only recipient columns are the name and ZIP code of the in-memory payee count.
      expect(list.split(',').filter((column) => column.startsWith('recipient_'))).toEqual(
        url.pathname.includes('tijg-9zyp') ? ['recipient_name', 'recipient_zip'] : [],
      );
    }
    expect(expenditures?.searchParams.get('$where')).toBe(
      "election_year=2024 AND committee_id in('26387','31714','31793')",
    );
    expect(summary?.searchParams.get('$where')).toBe(
      "election_year=2024 AND filer_type='CA' AND committee_id in(26387,31714,31793)",
    );
    // The state files no payee entity type: no row carries one and the profile names none.
    expect(rows.every((row) => row.payeeEntityCode === null)).toBe(true);
    expect(waPdcProfile.payeeEntityClasses).toBeUndefined();
  });

  it('a full saved row loses its address, city, state, location, payee and creditor at parse', () => {
    const full = fixtureRows('expenditures-full.json');
    expect(full.some((row) => typeof row.recipient_address === 'string')).toBe(true);
    const { expenditures } = parseExpenditurePage(full);
    expect(expenditures.length).toBeGreaterThan(0);
    const out = JSON.stringify(expenditures);
    expect(out).not.toMatch(STREET_ADDRESS);
    expect(out).not.toContain('123 Fixture St');
    expect(out).not.toContain('Testville');
    for (const row of expenditures) {
      expect(Object.keys(row).sort()).toEqual([
        'amountCents',
        'date',
        'filerId',
        'payeeEntityCode',
        'payeeName',
        'payeeZip',
        'purposeCode',
        'purposeText',
        'reportId',
      ]);
    }
    // A body built here with a real-looking address in every recipient column drops all of it.
    const body = [
      {
        ...full[0],
        recipient_address: '742 Evergreen Terrace',
        recipient_city: 'Olympia',
        recipient_state: 'WA',
        payee: 'Fixture Person',
        creditor: 'Fixture Person',
      },
    ];
    const parsed = JSON.stringify(parseExpenditurePage(body).expenditures);
    expect(parsed).not.toMatch(STREET_ADDRESS);
    expect(parsed).not.toContain('Olympia');
  });

  it('PDC codes map to purposes and an unknown code is not_categorised', () => {
    const filed = fixtureRows('expenditure-codes.json')
      .map((row) => (typeof row.code === 'string' ? row.code.trim() : null))
      .filter((code): code is string => code !== null);
    expect(filed.length).toBeGreaterThan(30);
    // Every code the capture holds is listed, by code only.
    expect(filed.filter((code) => !(code in WA_PURPOSE_CLASSES))).toEqual([]);
    for (const purpose of Object.values(WA_PURPOSE_CLASSES)) {
      expect(SPENDING_PURPOSES).toContain(purpose);
    }
    const decide = (purposeCode: string | null, lookup = NO_PURPOSE_MAP) =>
      statePurposeOf({ purposeCode, purposeText: 'Fixture' }, waPdcProfile.purposeClasses, lookup);
    expect(decide('Digital advertising')).toEqual({
      purpose: 'advertising',
      basis: 'filed_code',
      unknownCode: false,
    });
    expect(decide('Wages, salaries, benefits, payroll taxes').purpose).toBe('administrative');
    expect(decide('Contribution Refunds').purpose).toBe('refunds');
    expect(decide('Transfer to surplus funds account').purpose).toBe('transfers');
    // A code that fits no one category places nothing, so the reviewed map may still place it.
    expect(decide('Other')).toEqual({
      purpose: 'not_categorised',
      basis: 'none',
      unknownCode: false,
    });
    expect(decide('Other', () => 'events')).toEqual({
      purpose: 'events',
      basis: 'purpose_map',
      unknownCode: false,
    });
    // A code the PDC does not file is unknown and counted; no code at all is not.
    expect(decide('Fixture code')).toEqual({
      purpose: 'not_categorised',
      basis: 'none',
      unknownCode: true,
    });
    expect(decide(null)).toEqual({ purpose: 'not_categorised', basis: 'none', unknownCode: false });
    // A code filed with a trailing space is read without it.
    const spaced = fixtureRows('expenditures.json').find((row) => row.code === 'Other advertising');
    const parsed = parseExpenditurePage([{ ...spaced, code: 'Other advertising ' }]).expenditures;
    expect(parsed[0]?.purposeCode).toBe('Other advertising');
    expect(decide(parsed[0]?.purposeCode ?? null).purpose).toBe('advertising');
  });

  it('itemised rows are kept as filed; small-expense totals, non-itemised and repeated rows are counted, not kept', async () => {
    const saved = fixtureRows('expenditures.json');
    const { rows, adapter } = await readExpenditures();
    expect(rows).toHaveLength(saved.filter(itemisedRow).length);
    expect(rows.length).toBeLessThan(saved.length);
    expect(adapter.report().rowsDropped).toContainEqual({
      reason: 'expenditure_not_itemised',
      count: saved.length - rows.length,
    });
    // A small-expenses total flagged Itemized under A/GT50 is still no itemised expenditure.
    expect(
      saved.some((row) => row.itemized_or_non_itemized === 'Itemized' && !itemisedRow(row)),
    ).toBe(true);
    // The negative correction is kept with its sign, the in-kind row with its code.
    expect(rows.some((row) => row.amountCents < 0)).toBe(true);
    expect(rows.some((row) => row.purposeCode === 'Inkind contribution')).toBe(true);
    for (const row of rows) {
      expect(row.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(Number.isSafeInteger(row.amountCents)).toBe(true);
      expect(waPdcProfile.reportUrl(row.reportId, row.filerId)).toBe(waPdcReportUrl(row.reportId));
    }
    // Each row (origin and id) once, across pages.
    const seen = new Set<string>();
    const first = parseExpenditurePage(saved, seen);
    const again = parseExpenditurePage(saved, seen);
    expect(first.expenditures).toHaveLength(rows.length);
    expect(again.expenditures).toEqual([]);
    expect(again.dropped['expenditure_repeated']).toBe(rows.length);
    expect(WA_NOT_ITEMISED_LABEL.test('EXPENSES OF $50 OR LESS')).toBe(true);
    expect(WA_NOT_ITEMISED_LABEL.test('Expenses of $200.00 or less')).toBe(true);
    expect(WA_NOT_ITEMISED_LABEL.test('EXPENSES OF THE FIXTURE CAMPAIGN')).toBe(false);
  });

  it('a malformed page is dropped row by row; an unreadable date or amount withholds the filer’s second source', () => {
    const base = fixtureRows('expenditures.json').find((row) => itemisedRow(row));
    if (base === undefined) throw new Error('no itemised row');
    const malformed = parseExpenditurePage([
      null,
      'not a row',
      {},
      { ...base, committee_id: "1') OR (1=1" },
      { ...base, report_number: 'R-1' },
      { ...base, id: null },
    ]);
    expect(malformed.expenditures).toEqual([]);
    expect(malformed.dropped).toEqual({ row_invalid: 6 });

    const filer = str(base, 'committee_id');
    const unreadable = parseExpenditurePage([
      { ...base, id: 'FIXTURE-901', amount: '12.345' },
      { ...base, id: 'FIXTURE-902', expenditure_date: '2024-02-30T00:00:00.000' },
    ]);
    expect(unreadable.dropped).toEqual({ expenditure_unreadable: 2 });
    expect(
      unreadable.expenditures.map((row) => [row.date === '', Number.isNaN(row.amountCents)]),
    ).toEqual([
      [false, true],
      [true, false],
    ]);
    const rows = parseExpenditurePage(fixtureRows('expenditures.json')).expenditures;
    const totals = parseSummaryRows(fixtureRows('summary.json')).totals;
    const clean = buildLines(rows, totals);
    expect(
      clean.lines
        .filter((line) => line.state_filer_id === filer)
        .every((line) => line.second_source_cents !== null),
    ).toBe(true);
    const withheld = buildLines([...rows, ...unreadable.expenditures], totals);
    const lines = withheld.lines.filter((line) => line.state_filer_id === filer);
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.every((line) => line.totals_agreement === 'no_second_source')).toBe(true);
    expect(withheld.report.rows.unreadable).toBe(2);
  });

  it('summary totals give agreement', async () => {
    const scope = waScope();
    const { rows, totals } = await readExpenditures();
    const saved = fixtureRows('summary.json');
    expect(totals).toEqual(
      [...saved]
        .sort((a, b) => (str(a, 'committee_id') < str(b, 'committee_id') ? -1 : 1))
        .map((row) => ({
          filerId: str(row, 'committee_id'),
          reportId: `${WA_PDC_SUMMARY_PREFIX}${str(row, 'id')}`,
          periodTo: str(row, 'updated_at').slice(0, 10),
          totalCents: parseCents(str(row, 'expenditures_amount')),
        })),
    );
    const out = buildLines(rows, totals);
    expect(out.lines.length).toBeGreaterThan(0);
    for (const line of out.lines) {
      expect(BMoneySpendingLineSchema.safeParse(line).success).toBe(true);
      const committee = line.state_filer_id ?? '';
      const summary = totals.find((total) => total.filerId === committee);
      // The cut sample itemises far less than the summary: itemised below it agrees, and the
      // difference is the part not itemised.
      expect(line.filer_itemised_cents).toBe(savedItemisedCents(committee));
      expect(line.second_source_cents).toBe(summary?.totalCents);
      expect(line.totals_agreement).toBe('agrees');
      // A summary covers the whole campaign and is no report: it links to the state's site.
      expect(line.second_source_url).toBe(scope.state_site_url);
      expect(line.source_url).toMatch(
        /^https:\/\/my\.pdc\.wa\.gov\/public\/registrations\/campaign-finance-report\/\d+$/,
      );
      expect(hostAllowed(line.source_url, scope.official_hosts)).toBe(true);
    }
    expect(waPdcProfile.reportUrl(`${WA_PDC_SUMMARY_PREFIX}ca-2024-1`, '31714')).toBeNull();
    expect(out.queue).toEqual([]);
    // No payee is named: the state files no entity type, so every payee is an individual.
    expect(out.payees).toEqual([]);
    expect(JSON.stringify(out)).not.toContain('Fixture Person');

    // A summary below the itemised payments by more than 0.1% is a conflict, stored and queued.
    const low = await readExpenditures({
      summary: summaryWith((row) =>
        row.committee_id === '31714' ? { ...row, expenditures_amount: '1.00' } : row,
      ),
    });
    const conflict = buildLines(low.rows, low.totals);
    const of31714 = conflict.lines.filter((line) => line.state_filer_id === '31714');
    expect(of31714.length).toBeGreaterThan(0);
    expect(of31714.every((line) => line.totals_agreement === 'conflict')).toBe(true);
    expect(of31714.every((line) => line.second_source_cents === 100)).toBe(true);
    expect(conflict.queue.map((item) => [item.filerId, item.secondSourceCents])).toEqual([
      ['31714', 100],
    ]);
    expect(
      conflict.lines
        .filter((line) => line.state_filer_id !== '31714')
        .every((line) => line.totals_agreement === 'agrees'),
    ).toBe(true);

    // A summary equal to the itemised payments agrees.
    const exact = await readExpenditures({
      summary: summaryWith((row) =>
        row.committee_id === '31714'
          ? { ...row, expenditures_amount: (savedItemisedCents('31714') / 100).toFixed(2) }
          : row,
      ),
    });
    expect(
      buildLines(exact.rows, exact.totals)
        .lines.filter((line) => line.state_filer_id === '31714')
        .every((line) => line.totals_agreement === 'agrees'),
    ).toBe(true);

    // A mixed or paper filer's summary is no total: no second source, never zero.
    const mixed = await readExpenditures({
      summary: summaryWith((row) =>
        row.committee_id === '26387' ? { ...row, filing_type: 'Mixed' } : row,
      ),
    });
    expect(mixed.totals.map((total) => total.filerId)).toEqual(['31714', '31793']);
    expect(mixed.adapter.report().rowsDropped).toContainEqual({
      reason: 'summary_not_electronic',
      count: 1,
    });
    const lines26387 = buildLines(mixed.rows, mixed.totals).lines.filter(
      (line) => line.state_filer_id === '26387',
    );
    expect(lines26387.length).toBeGreaterThan(0);
    for (const line of lines26387) {
      expect(line.totals_agreement).toBe('no_second_source');
      expect(line.second_source_cents).toBeNull();
      expect(line.second_source_url).toBeNull();
    }
  });

  it('a campaign summary with no total, two rows or an unreadable value gives no total', () => {
    const [a, b, c] = fixtureRows('summary.json');
    if (a === undefined || b === undefined || c === undefined) throw new Error('three summaries');
    const parsed = parseSummaryRows([
      { ...a, expenditures_amount: null },
      { ...b, filing_type: 'Paper' },
      { ...c, filing_type: null },
      { ...a, id: 'ca-2024-fixture-1', committee_id: '90001' },
      { ...a, id: 'ca-2024-fixture-2', committee_id: '90001' },
      { ...a, committee_id: '90002', expenditures_amount: '12.345' },
      { ...a, committee_id: '90003', updated_at: 'not a date' },
      { ...a, committee_id: 'x' },
    ]);
    expect(parsed.dropped).toEqual({
      summary_total_missing: 1,
      summary_not_electronic: 2,
      summary_ambiguous: 2,
      summary_unreadable: 2,
      row_invalid: 1,
    });
    expect(parsed.totals.map((total) => total.filerId)).toEqual(['90002', '90003']);
    expect(Number.isNaN(parsed.totals[0]?.totalCents)).toBe(true);
    expect(parsed.totals[1]?.periodTo).toBe('');
  });

  it('the expenditure datasets are field-checked before their first query, and only then', async () => {
    // Reading filers never asks for the expenditure datasets' metadata.
    const fetcher = fakeFetcher([metadataRoute(), dataRoute({})]);
    await collect(createWaPdcAdapter({ recordedFields: RECORDED }).filers(context(fetcher)));
    expect(fetcher.urls.some((url) => url.includes('tijg-9zyp') || url.includes('3h9x-7bvm'))).toBe(
      false,
    );

    const noZip = metadataColumns('metadata-expenditures.json').filter(
      (column) => column !== 'recipient_zip',
    );
    const failing = fakeFetcher([metadataRoute({ expenditures: noZip }), dataRoute({})]);
    await expect(
      collect(
        createWaPdcAdapter({ recordedFields: RECORDED }).expenditures(
          context(failing),
          window(EXPENDITURE_COMMITTEES),
        ),
      ),
    ).rejects.toMatchObject({ datasetId: 'tijg-9zyp', column: 'recipient_zip' });
    expect(failing.urls.every((url) => new URL(url).pathname.startsWith('/api/views/'))).toBe(true);

    const unlisted = createWaPdcAdapter({
      recordedFields: async () => ({
        ...(await RECORDED()),
        'wa-pdc-summary': metadataColumns('metadata-summary.json').filter(
          (column) => column !== 'expenditures_amount',
        ),
      }),
    });
    await expect(
      collect(
        unlisted.expenditureTotals(
          context(fakeFetcher([metadataRoute(), dataRoute({})])),
          window(EXPENDITURE_COMMITTEES),
        ),
      ),
    ).rejects.toMatchObject({ datasetId: '3h9x-7bvm', column: 'expenditures_amount' });

    // Entries not yet in the register are checked against the metadata and noted.
    const unrecorded = createWaPdcAdapter({
      recordedFields: () =>
        Promise.resolve({
          'wa-pdc-contributions': metadataColumns('metadata-contributions.json'),
          'wa-pdc-ie': metadataColumns('metadata-ie.json'),
        }),
    });
    const rows = await collect(
      unrecorded.expenditures(
        context(fakeFetcher([metadataRoute(), dataRoute({})])),
        window(EXPENDITURE_COMMITTEES),
      ),
    );
    expect(rows.length).toBeGreaterThan(0);
    expect(unrecorded.report().rowsDropped).toContainEqual({
      reason: 'fields_unrecorded',
      count: 2,
    });
  });

  it('a window whose rule is not latest_campaign, or a committee id that is not 1 to 12 digits, never reaches a data query', async () => {
    const fetcher = fakeFetcher([metadataRoute(), dataRoute({})]);
    const adapter = createWaPdcAdapter({ recordedFields: RECORDED });
    for (const rule of ['two_year_dated', 'election_cycle_by_chamber'] as const) {
      await expect(
        collect(adapter.expenditures(context(fetcher), window(EXPENDITURE_COMMITTEES, rule))),
      ).rejects.toMatchObject({ reason: 'window_rule_unsupported' });
      await expect(
        collect(adapter.expenditureTotals(context(fetcher), window(EXPENDITURE_COMMITTEES, rule))),
      ).rejects.toMatchObject({ reason: 'window_rule_unsupported' });
    }
    expect(fetcher.urls).toEqual([]);
    await expect(
      collect(adapter.expenditures(context(fetcher), window(["1') OR (1=1"]))),
    ).rejects.toMatchObject({ reason: 'filer_id_invalid' });
    await expect(
      collect(adapter.expenditureTotals(context(fetcher), window(['1) OR (1=1']))),
    ).rejects.toMatchObject({ reason: 'filer_id_invalid' });
    expect(fetcher.urls.some((url) => url.includes('/resource/'))).toBe(false);
  });

  it('the report names the expenditure datasets once they are read, with their editions', async () => {
    const { adapter, fetcher } = await readExpenditures({
      lastModified: 'Tue, 10 Dec 2026 08:00:00 GMT',
    });
    expect(adapter.report().datasets).toEqual({
      'wa-pdc-contributions': {
        edition: TODAY,
        downloaded_on: TODAY,
        source_url: WA_PDC_CONTRIBUTIONS,
      },
      'wa-pdc-expenditures': {
        edition: '2026-12-10',
        downloaded_on: TODAY,
        source_url: WA_PDC_EXPENDITURES,
      },
      'wa-pdc-summary': { edition: '2026-12-10', downloaded_on: TODAY, source_url: WA_PDC_SUMMARY },
    });
    expect(adapter.report().requests).toBe(fetcher.urls.length);
    expect(fetcher.fetchCalls + fetcher.downloadCalls).toBe(0);
  });
});

describe('wa-pdc canonical positions and non-PII local winner summary queries', () => {
  it('canonicalizes abbreviated, zero-padded, role-numbered and bare numeric positions', () => {
    const cases: readonly (readonly [string | null, string | null])[] = [
      ['Pos. 1', 'POSITION 1'],
      ['Pos 01', 'POSITION 1'],
      ['CITY COUNCIL MEMBER, POSITION 03', 'POSITION 3'],
      ['1', 'POSITION 1'],
      ['04', 'POSITION 4'],
      ['0', null],
      ['Fire Commissioner 2', 'POSITION 2'],
      ['School Director 5', 'POSITION 5'],
      ['Commissioner Dist. 02', 'DISTRICT 2'],
      ['Sub-District 03', 'DISTRICT 3'],
      ['Council Member Seat 4', 'SEAT 4'],
    ];
    for (const [raw, expected] of cases) {
      expect(waPositionSeat(raw), String(raw)).toBe(expected);
    }
  });

  it('queries local campaign summary rows since the 6-year floor with zero contact columns', async () => {
    expect(waPdcSummaryMinYear('2026-12-26')).toBe(2020);
    expect(waPdcSummaryMinYear('2027-01-05')).toBe(2021);

    const url = new URL(waPdcSummaryLocalCandidatesUrl('2026-12-26', 0, 10_000));
    expect(`${url.origin}${url.pathname}`).toBe(WA_PDC_SUMMARY);
    const selectCols = (url.searchParams.get('$select') ?? '').split(',');
    expect(selectCols).toEqual([...WA_PDC_SUMMARY_WINNER_SELECT]);
    expect(url.searchParams.get('$where')).toBe(
      "filer_type='CA' AND jurisdiction_type='Local' AND election_year >= 2020",
    );
    for (const contactCol of WA_PDC_SUMMARY_CONTACT_COLUMNS) {
      expect(selectCols).not.toContain(contactCol);
    }
    expect(selectCols.join(',')).not.toMatch(/address|email|phone|treasurer|zip/iu);

    const sources = await loadSources();
    const recorded = new Set(sources.find((s) => s.id === 'wa-pdc-summary')?.fields ?? []);
    expect(WA_PDC_SUMMARY_WINNER_SELECT.filter((col) => !recorded.has(col))).toEqual([]);
  });

  it('drops every contact column at parse and filters general-election winners cleanly', () => {
    const raw = [
      {
        id: 'ca-2021-900001',
        person_id: 55001,
        filer_name: 'ALDERMAN MORGAN E (Morgan Alderman)',
        office: 'FIRE COMMISSIONER',
        jurisdiction: 'SAMPLE FIRE PROT DIST 01',
        jurisdiction_code: 4100,
        jurisdiction_type: 'Local',
        position: '1',
        election_year: 2021,
        election_date: '2021-11-02T00:00:00.000',
        general_election_status: 'Won General',
        candidate_committee_status: 'Candidate declared',
        url: { url: 'https://my.pdc.wa.gov/public/registrations/registration?registration_id=1' },
        updated_at: '2022-01-10T00:00:00.000',
        committee_address: '456 Private Home Ln',
        committee_city: 'Fixtureville',
        committee_county: 'Sample',
        committee_state: 'WA',
        committee_zip: '98002',
        committee_email: 'private@example.test',
        candidate_email: 'candidate@example.test',
        candidate_committee_phone: '555-0199',
        treasurer_name: 'Private Treasurer',
        treasurer_address: '789 Secret Ct',
        treasurer_city: 'Fixtureville',
        treasurer_state: 'WA',
        treasurer_zip: '98002',
        treasurer_phone: '555-0188',
      },
    ];
    const parsed = parseWaPdcSummaryLocalCandidates(raw);
    expect(parsed).toHaveLength(1);
    const serialized = JSON.stringify(parsed);
    expect(looksPersonal(serialized)).toBe(false);
    for (const forbidden of [
      '456 Private Home Ln',
      '789 Secret Ct',
      'private@example.test',
      'candidate@example.test',
      '555-0199',
      '555-0188',
      'Private Treasurer',
      '98002',
    ]) {
      expect(serialized).not.toContain(forbidden);
    }
    expect(parsed?.[0]).toEqual({
      id: 'ca-2021-900001',
      personId: '55001',
      filerName: 'ALDERMAN MORGAN E (Morgan Alderman)',
      office: 'FIRE COMMISSIONER',
      jurisdiction: 'SAMPLE FIRE PROT DIST 01',
      jurisdictionCode: '4100',
      jurisdictionType: 'Local',
      position: '1',
      electionYear: 2021,
      electionDate: '2021-11-02',
      generalElectionStatus: 'Won General',
      committeeStatus: 'Candidate declared',
      url: 'https://my.pdc.wa.gov/public/registrations/registration?registration_id=1',
      updatedAt: '2022-01-10',
    });

    expect(waPdcSummaryWinnerStatus('Won General', 'Candidate declared')).toBe(true);
    expect(waPdcSummaryWinnerStatus('Won Unopposed', 'Candidate discontinued campaign')).toBe(true);
    expect(waPdcSummaryWinnerStatus('Won General', 'Candidate withdrew')).toBe(false);
    expect(waPdcSummaryWinnerStatus('Lost General', 'Candidate declared')).toBe(false);
    expect(waPdcSummaryWinnerStatus(null, 'Candidate declared')).toBe(false);
  });
});
