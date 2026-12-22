// The fake state funding adapter the run's tests use: fixture filers, rows and report summaries of
// states ZZ, LA and ZX, the statewide campaigns of ZZ and ZX, and the local scope ZZ-TOWN's city
// campaigns, every person and organisation named `Fixture`, every host
// `fixture.example`. It reads no bucket and makes no request. Its id stays `wa-pdc`, which the run
// reports name; only the registry checks an id against its state.
import {
  copyFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import type { RunContext } from '../../../../lib/runner.ts';
import type {
  AdapterReport,
  Chamber,
  StateAdapterEntry,
  StateAdapterProfile,
  StateContributionRow,
  StateExpenditureRow,
  StateExpenditureTotal,
  StateFiler,
  StateMoneyAdapter,
  StateSpendingRow,
  StateSummaryRow,
  StateWindow,
  StateWindowRule,
} from '../../types.ts';

/** The fixture folder. */
export const FAKE_DIR = import.meta.dirname;

const FIXTURE_PREFIX = 'zz-';

function filesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? filesUnder(path) : [path];
  });
}

let materialised: string | null = null;

/**
 * The fixture repository root: `data/sources.yaml` and the `data/funding/` files of states ZZ, LA
 * and ZX. The committed copies under `repo/` carry the `zz-` prefix every hand-written fixture
 * carries, so the root is a temporary folder holding them under the names the loaders read; it is
 * made once per process and removed when the process ends.
 */
export function fakeRepo(): string {
  if (materialised !== null) {
    return materialised;
  }
  const root = mkdtempSync(join(tmpdir(), 'fake-state-repo-'));
  const source = join(FAKE_DIR, 'repo');
  for (const file of filesUnder(source)) {
    const rel = relative(source, file);
    const base = rel.slice(rel.lastIndexOf(sep) + 1);
    if (!base.startsWith(FIXTURE_PREFIX)) {
      continue;
    }
    const target = join(root, dirname(rel), base.slice(FIXTURE_PREFIX.length));
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(file, target);
  }
  process.once('exit', () => {
    rmSync(root, { recursive: true, force: true });
  });
  materialised = root;
  return root;
}

/** A fixture row; the classifier's two fields may be left out. */
export type FakeContributionRow = Omit<StateContributionRow, 'industryKey' | 'contributorsCapped'> &
  Partial<Pick<StateContributionRow, 'industryKey' | 'contributorsCapped'>>;

export type FakeAdapterData = {
  filers: StateFiler[];
  contributions: FakeContributionRow[];
  spending: StateSpendingRow[] | null;
  /**
   * The reports' own summaries, in the order the adapter yields them; absent or null: the adapter
   * has no `summaries`. ZZ's agree with its rows (one report filed twice, the later row the one
   * kept; one filer outside every window's filers); ZX's are 1% above its rows.
   */
  summaries?: StateSummaryRow[] | null;
  /**
   * The itemised expenditures, coded, uncoded, under an unknown code and negative (a correction
   * that brings its purpose group to zero, never below it); absent or null: the adapter has no
   * `expenditures`. Every payee is named `Fixture`.
   */
  expenditures?: StateExpenditureRow[] | null;
  /**
   * The reports' own expenditure totals; absent or null: no `expenditureTotals`. ZZ's are at or
   * above its itemised rows (they agree); ZX's are below them by more than 0.1% (a conflict).
   */
  expenditureTotals?: StateExpenditureTotal[] | null;
};

/** Fixture rows with the classifier's two fields filled where left out: none, and no count. */
export function asContributionRows(rows: readonly FakeContributionRow[]): StateContributionRow[] {
  return rows.map((row) => ({
    ...row,
    industryKey: row.industryKey ?? null,
    contributorsCapped: row.contributorsCapped ?? null,
  }));
}

/** `adapter/zz-<st>.json`: the fixture filers, contributions and spending of one state. */
export function fakeAdapterData(state: 'ZZ' | 'LA' | 'ZX'): FakeAdapterData {
  const file = `${FIXTURE_PREFIX}${state.toLowerCase()}.json`;
  return JSON.parse(readFileSync(join(FAKE_DIR, 'adapter', file), 'utf8')) as FakeAdapterData;
}

const CHAMBERS: Readonly<Record<string, Chamber>> = {
  'STATE REPRESENTATIVE': 'house',
  'STATE SENATOR': 'senate',
};

function fakeChamberOf(officeText: string | null): Chamber | null {
  return officeText === null ? null : (CHAMBERS[officeText.toUpperCase()] ?? null);
}

/** The default fixture profile; a `profile` argument of makeFakeEntry replaces any key it gives. */
export function fakeProfile(state: string): StateAdapterProfile {
  return {
    classes: { ORG: 'organisation', PTY: 'party_caucus', IND: 'individual', SELF: 'self' },
    tiers: ['chamber_district_family', 'chamber_full_name'],
    chamberOf: fakeChamberOf,
    termYears: null,
    duplicateRule: 'none',
    reportUrl: (reportId) => `https://fixture.example/report/${encodeURIComponent(reportId)}`,
    nameFormat: 'first_last',
    stateNameTokens: [`FIXTURE ${state}`],
    datasets: ['wa-pdc-contributions'],
    purposeClasses: {
      ADV: 'advertising',
      TRV: 'travel',
      PRT: 'materials',
      OTH: 'not_categorised',
    },
    payeeEntityClasses: { BUS: 'organisation', CMT: 'organisation', IND: 'individual' },
  };
}

const FAKE_DATASETS: AdapterReport['datasets'] = {
  'wa-pdc-contributions': {
    edition: 'fixture',
    downloaded_on: '2026-05-01',
    source_url: 'https://fixture.example/data',
  },
};

function inWindow(
  window: StateWindow,
  filer: StateFiler | undefined,
  filerId: string,
  date: string | null,
): boolean {
  if (!window.filerIds.includes(filerId)) {
    return false;
  }
  if (window.rule === 'latest_campaign') {
    return filer?.electionYear === window.cycle;
  }
  return date === null || (date >= window.from && date <= window.to);
}

/**
 * A fake adapter entry over fixture data: `contributions` yields the rows of the window's filers
 * dated in the window, or, for `latest_campaign`, the rows of the window's filers whose election
 * year is the window's cycle; `spending`, `expenditures` and `expenditureTotals` the same over
 * their rows, each absent when null;
 * `summaries` every summary row whose `periodTo` lies in the window's dates, whatever its filer
 * (so the run's own filer check is exercised), absent when the data has none.
 */
export function makeFakeEntry(
  state: string,
  data: FakeAdapterData,
  profile?: Partial<StateAdapterProfile>,
  scope?: string,
): StateAdapterEntry {
  const merged: StateAdapterProfile = { ...fakeProfile(state), ...profile };
  return {
    id: 'wa-pdc',
    state,
    ...(scope === undefined ? {} : { scope }),
    profile: merged,
    create() {
      const filers = new Map(data.filers.map((filer) => [filer.filerId, filer]));
      let rowsRead = 0;
      // An individual's total with a code counts as the rules' cents, one with none as none.
      const categoryCents = { rule: 0, model: 0, none: 0 };
      const adapter: StateMoneyAdapter & { report(): AdapterReport } = {
        id: 'wa-pdc',
        state,
        async *filers() {
          await Promise.resolve();
          yield* data.filers;
        },
        async *contributions(_ctx: RunContext, window: StateWindow) {
          await Promise.resolve();
          for (const row of data.contributions) {
            if (inWindow(window, filers.get(row.filerId), row.filerId, row.date)) {
              rowsRead += 1;
              const [full] = asContributionRows([row]);
              if (full !== undefined && merged.classes[full.contributorClass] === 'individual') {
                if (full.industryKey === null) categoryCents.none += full.amountCents;
                else categoryCents.rule += full.amountCents;
              }
              if (full !== undefined) yield full;
            }
          }
        },
        report: () => ({
          datasets: FAKE_DATASETS,
          rowsRead,
          requests: 0,
          duplicatesRemoved: 0,
          rowsDropped: [],
          categoryCents: { ...categoryCents },
        }),
      };
      const summaries = data.summaries ?? null;
      if (summaries !== null) {
        adapter.summaries = async function* (_ctx: RunContext, window: StateWindow) {
          await Promise.resolve();
          for (const row of summaries) {
            if (row.periodTo >= window.from && row.periodTo <= window.to) {
              yield row;
            }
          }
        };
      }
      const expenditures = data.expenditures ?? null;
      if (expenditures !== null) {
        adapter.expenditures = async function* (_ctx: RunContext, window: StateWindow) {
          await Promise.resolve();
          for (const row of expenditures) {
            if (inWindow(window, filers.get(row.filerId), row.filerId, row.date)) {
              yield row;
            }
          }
        };
      }
      const expenditureTotals = data.expenditureTotals ?? null;
      if (expenditureTotals !== null) {
        adapter.expenditureTotals = async function* (_ctx: RunContext, window: StateWindow) {
          await Promise.resolve();
          for (const row of expenditureTotals) {
            if (inWindow(window, filers.get(row.filerId), row.filerId, row.periodTo)) {
              yield row;
            }
          }
        };
      }
      const spending = data.spending;
      if (spending !== null) {
        adapter.spending = async function* (_ctx: RunContext, window: StateWindow) {
          await Promise.resolve();
          for (const row of spending) {
            if (inWindow(window, filers.get(row.filerId), row.filerId, row.date)) {
              yield row;
            }
          }
        };
      }
      return adapter;
    },
  };
}

/** The three fixture entries: ZZ and ZX on the default profile, LA matched by name, office and district. */
export function fakeEntries(): StateAdapterEntry[] {
  return [
    makeFakeEntry('ZZ', fakeAdapterData('ZZ')),
    makeFakeEntry('LA', fakeAdapterData('LA'), {
      tiers: ['name_office_district_unique'],
      termYears: { house: 4, senate: 4 },
      chamberOf: fakeChamberOf,
    }),
    makeFakeEntry('ZX', fakeAdapterData('ZX')),
  ];
}

// ---------------------------------------------------------------------------------------------
// Statewide offices

const STATEWIDE_OFFICES: Readonly<Record<string, string>> = {
  GOVERNOR: 'governor',
  'ATTORNEY GENERAL': 'attorney-general',
};

/** The fixture office texts of the statewide campaigns: GOVERNOR and ATTORNEY GENERAL. */
export function fakeStatewideOfficeOf(officeText: string | null): string | null {
  return officeText === null ? null : (STATEWIDE_OFFICES[officeText.toUpperCase()] ?? null);
}

/**
 * `adapter/zz-<st>.json` with the statewide campaigns of `adapter/zz-<st>-statewide.json` added:
 * ZZ's governor (linked by a reviewed entry of `fakeStatewideRepo`) and attorney general of the
 * same family name, ZX's governor.
 */
export function fakeStatewideData(state: 'ZZ' | 'ZX'): FakeAdapterData {
  const base = fakeAdapterData(state);
  const file = `${FIXTURE_PREFIX}${state.toLowerCase()}-statewide.json`;
  const extra = JSON.parse(
    readFileSync(join(FAKE_DIR, 'adapter', file), 'utf8'),
  ) as FakeAdapterData;
  const summaries = [...(base.summaries ?? []), ...(extra.summaries ?? [])];
  return {
    filers: [...base.filers, ...extra.filers],
    contributions: [...base.contributions, ...extra.contributions],
    spending:
      base.spending === null && extra.spending === null
        ? null
        : [...(base.spending ?? []), ...(extra.spending ?? [])],
    summaries: summaries.length === 0 ? null : summaries,
  };
}

/** A fake entry over the state's statewide data whose profile resolves the statewide office texts. */
export function fakeStatewideEntry(
  state: 'ZZ' | 'ZX',
  profile?: Partial<StateAdapterProfile>,
): StateAdapterEntry {
  return makeFakeEntry(state, fakeStatewideData(state), {
    statewideOfficeOf: fakeStatewideOfficeOf,
    ...profile,
  });
}

/** The reviewed link of ZZ's governor to the governor's campaign, cycle 2026. */
const STATEWIDE_LINKS = `- person: openstates:ocd-person/zz-fixture-0010
  scope: ZZ
  decision: link
  cycle: 2026
  fec_candidate_id: null
  fec_committee_id: null
  state_filer_id: ZZ-F-500
  link_kind: campaign
  decided_on: 2026-05-01
`;

/** `scopes.yaml` with `statewide: true` on each listed state's entry, and its window rule where given. */
function statewideScopes(
  text: string,
  states: Readonly<Record<string, StateWindowRule | null>>,
): string {
  const out: string[] = [];
  let current: string | null = null;
  for (const line of text.split('\n')) {
    const scope = /^- scope: (\S+)$/u.exec(line)?.[1];
    if (scope !== undefined) {
      current = scope;
      out.push(line);
      if (current in states) {
        out.push('  statewide: true');
      }
      continue;
    }
    const rule = current === null ? undefined : states[current];
    if (rule !== undefined && rule !== null && line.startsWith('  window_rule: ')) {
      out.push(`  window_rule: ${rule}`);
      continue;
    }
    out.push(line);
  }
  return out.join('\n');
}

/**
 * A copy of the fixture repository whose scope entries of `states` say `statewide: true` (with the
 * window rule given, or the entry's own for null) and whose links.yaml adds the reviewed link of
 * ZZ's governor. A new folder per call, removed when the process ends.
 */
export function fakeStatewideRepo(
  states: Readonly<Record<string, StateWindowRule | null>> = { ZZ: null },
): string {
  const root = mkdtempSync(join(tmpdir(), 'fake-statewide-repo-'));
  cpSync(fakeRepo(), root, { recursive: true });
  const funding = join(root, 'data', 'funding');
  const scopes = join(funding, 'scopes.yaml');
  writeFileSync(scopes, statewideScopes(readFileSync(scopes, 'utf8'), states));
  const links = join(funding, 'links.yaml');
  writeFileSync(links, `${readFileSync(links, 'utf8')}${STATEWIDE_LINKS}`);
  process.once('exit', () => {
    rmSync(root, { recursive: true, force: true });
  });
  return root;
}

// ---------------------------------------------------------------------------------------------
// The local scope ZZ-TOWN

/** The fixture local scope: the city of Fixtureville's own system in state ZZ. */
export const FAKE_LOCAL_SCOPE = 'ZZ-TOWN';

const LOCAL_OFFICES: Readonly<Record<string, string>> = {
  MAYOR: 'mayor',
  'CITY COUNCIL': 'city-council',
  'COUNTY COMMISSIONER': 'county-commission',
};

/**
 * The fixture local office texts: MAYOR, CITY COUNCIL and COUNTY COMMISSIONER, each with the
 * filed jurisdiction name as given; null with no jurisdiction text. No office text names a seat.
 */
export function fakeLocalOfficeOf(
  officeText: string | null,
  jurisdictionText: string | null,
): { officeTypeId: string; jurisdictionName: string; district: string | null } | null {
  const officeTypeId = officeText === null ? undefined : LOCAL_OFFICES[officeText.toUpperCase()];
  return officeTypeId === undefined || jurisdictionText === null
    ? null
    : { officeTypeId, jurisdictionName: jurisdictionText, district: null };
}

/**
 * `local/adapter/zz-zz-town.json`: Fixtureville's mayor and two council campaigns of one family
 * name, districts 1 and 2, and a county commissioner's campaign outside the scope's jurisdiction.
 */
export function fakeLocalData(): FakeAdapterData {
  return JSON.parse(
    readFileSync(join(FAKE_DIR, 'local', 'adapter', `${FIXTURE_PREFIX}zz-town.json`), 'utf8'),
  ) as FakeAdapterData;
}

/** ZZ-TOWN's entry: state ZZ, scope ZZ-TOWN, no legislative office text, the local tiers. */
export function fakeLocalEntry(profile?: Partial<StateAdapterProfile>): StateAdapterEntry {
  return makeFakeEntry(
    'ZZ',
    fakeLocalData(),
    {
      chamberOf: () => null,
      tiers: ['jurisdiction_office_full_name', 'full_name'],
      localOfficeOf: fakeLocalOfficeOf,
      stateNameTokens: ['FIXTUREVILLE'],
      ...profile,
    },
    FAKE_LOCAL_SCOPE,
  );
}

/** ZZ-TOWN's scopes.yaml entry: Fixtureville's offices only. */
const LOCAL_SCOPE_ENTRY = `- scope: ZZ-TOWN
  topic_lines_live: false
  window_rule: latest_campaign
  topics_matched_on: null
  official_hosts: [fixture.example]
  totals_as_filed: false
  state_site_url: https://fixture.example/town-search
  local:
    jurisdictions: [tiger:place:9912345]
`;

/** The reviewed links of Fixtureville's mayor and its district 1 council member, cycle 2025. */
const LOCAL_LINKS = `- person: roster:zz-fixtureville-mayor:fixture-0101
  scope: ZZ-TOWN
  decision: link
  cycle: 2025
  fec_candidate_id: null
  fec_committee_id: null
  state_filer_id: TOWN-F-1
  link_kind: campaign
  decided_on: 2026-05-01
- person: roster:zz-fixtureville-council:fixture-0102
  scope: ZZ-TOWN
  decision: link
  cycle: 2025
  fec_candidate_id: null
  fec_committee_id: null
  state_filer_id: TOWN-F-2
  link_kind: campaign
  decided_on: 2026-05-01
`;

/**
 * A copy of the fixture repository with the local scope ZZ-TOWN: its scopes.yaml entry, its
 * reviewed donor table, the reviewed links of two of its officials and `data/office-types.yaml`'s
 * levels. A new folder per call, removed when the process ends.
 */
export function fakeLocalRepo(): string {
  const root = mkdtempSync(join(tmpdir(), 'fake-local-repo-'));
  cpSync(fakeRepo(), root, { recursive: true });
  const source = join(FAKE_DIR, 'local', 'repo');
  for (const file of filesUnder(source)) {
    const rel = relative(source, file);
    const base = rel.slice(rel.lastIndexOf(sep) + 1);
    if (!base.startsWith(FIXTURE_PREFIX)) {
      continue;
    }
    const target = join(root, dirname(rel), base.slice(FIXTURE_PREFIX.length));
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(file, target);
  }
  const funding = join(root, 'data', 'funding');
  const scopes = join(funding, 'scopes.yaml');
  writeFileSync(scopes, `${readFileSync(scopes, 'utf8')}${LOCAL_SCOPE_ENTRY}`);
  const links = join(funding, 'links.yaml');
  writeFileSync(links, `${readFileSync(links, 'utf8')}${LOCAL_LINKS}`);
  process.once('exit', () => {
    rmSync(root, { recursive: true, force: true });
  });
  return root;
}
