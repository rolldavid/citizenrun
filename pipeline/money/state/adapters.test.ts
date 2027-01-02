// The state funding registry (PIPE-money-state "Order") against the repository's data files: the
// five pilots, then every later state adapter by state code, then the local scopes' entries by
// scope code, their datasets' register entries,
// their profiles against the scope entries of data/funding/scopes.yaml, and the refusals before
// any request. This is the one test that reads the repository's scope entries; the adapters' own
// tests use a fixture scope.
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hostAllowed } from '@citizenrun/shared/record';
import { afterEach, describe, expect, it } from 'vitest';
import { isReadSource, loadFundingFiles, loadSources } from '../../lib/data-files.ts';
import type { DataBucket } from '../../lib/bucket.ts';
import type { FetchRequest, Fetcher } from '../../lib/fetch/types.ts';
import { repoRoot } from '../../lib/paths.ts';
import { createRunContext } from '../../lib/runner.ts';
import type { RunContext } from '../../lib/runner.ts';
import { arSosEntry } from '../../sources/states/ar-sos.ts';
import { azSosEntry } from '../../sources/states/az-sos.ts';
import { caCalaccessEntry } from '../../sources/states/ca-calaccess.ts';
import { caLaethicsEntry } from '../../sources/states/ca-laethics.ts';
import { caSfethicsEntry } from '../../sources/states/ca-sfethics.ts';
import { coTracerEntry } from '../../sources/states/co-tracer.ts';
import { ctSeecEntry } from '../../sources/states/ct-seec.ts';
import { dcOcfEntry } from '../../sources/states/dc-ocf.ts';
import { gaEthicsEntry } from '../../sources/states/ga-ethics.ts';
import { hiCscEntry } from '../../sources/states/hi-csc.ts';
import { iaEcdbEntry } from '../../sources/states/ia-ecdb.ts';
import { idSosEntry } from '../../sources/states/id-sos.ts';
import { ksSosEntry } from '../../sources/states/ks-sos.ts';
import { kyKrefEntry } from '../../sources/states/ky-kref.ts';
import { laEthicsEntry, laReportUrl } from '../../sources/states/la-ethics.ts';
import { maOcpfEntry } from '../../sources/states/ma-ocpf.ts';
import { mdSbeEntry } from '../../sources/states/md-sbe.ts';
import { miBoeEntry } from '../../sources/states/mi-boe.ts';
import { mnCfbEntry } from '../../sources/states/mn-cfb.ts';
import { ncFilerPageUrl, ncSbeCfEntry } from '../../sources/states/nc-sbe-cf.ts';
import { ndSosEntry } from '../../sources/states/nd-sos.ts';
import { njElecEntry } from '../../sources/states/nj-elec.ts';
import { nyBoeEntry } from '../../sources/states/ny-boe.ts';
import { nyNyccfbEntry } from '../../sources/states/ny-nyccfb.ts';
import { paDosEntry } from '../../sources/states/pa-dos.ts';
import { scEthicsEntry } from '../../sources/states/sc-ethics.ts';
import { txTecEntry } from '../../sources/states/tx-tec.ts';
import { utLtgovEntry } from '../../sources/states/ut-ltgov.ts';
import { vaElectEntry, vaReportUrl } from '../../sources/states/va-elect.ts';
import { vtSosEntry } from '../../sources/states/vt-sos.ts';
import { waPdcEntry } from '../../sources/states/wa-pdc.ts';
import { wiEthicsEntry } from '../../sources/states/wi-ethics.ts';
import { wvSosEntry } from '../../sources/states/wv-sos.ts';
import { wySosEntry } from '../../sources/states/wy-sos.ts';
import { austinCfEntry, dallasCfEntry } from '../city-portals.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { BUILD_ENV } from '../build-testing.ts';
import { fakeAdapterData, fakeRepo, makeFakeEntry } from './__fixtures__/fake/zz-fake-adapter.ts';
import {
  BadStateAdapterIdError,
  DuplicateStateAdapterError,
  STATE_ADAPTERS,
  adapterScope,
  assertAdapterRegistry,
  stateAdapterFor,
} from './adapters.ts';
import { runMoneyStateDraft } from './draft.ts';
import { loadStateDonorTable } from './inputs.ts';
import type { StatePerson } from './inputs.ts';
import { LOCAL_SCOPE_PATTERN } from './local.ts';
import { donorIndex } from './rows.ts';
import { reviewedStates, runMoneyState } from './run.ts';
import { buildStatePersonCycles, stateScopeRow } from './scope.ts';
import { STATE_ADAPTER_ID_PATTERN } from './types.ts';
import type { StateAdapterEntry, StateScopeEntry, StateWindowRule } from './types.ts';

// The registered scopes with no entry in data/funding/scopes.yaml, ascending; [] when none.
const STATES_AWAITING_SCOPE_ENTRY: readonly string[] = [];

// The states/scopes with a data/funding/scopes.yaml entry and no registered itemised adapter, ascending.
const STATES_AWAITING_ADAPTER: readonly string[] = [
  'CA-OAK',
  'CO-AUR',
  'FL',
  'IL',
  'ME',
  'MN-MSP',
  'MT',
  'NE',
  'NM',
  'NM-ABQ',
  'OK-LOCAL',
  'PR',
  'SD',
  'TN',
];

/**
 * The campaign finance entries of states that have no adapter, each recorded `adapter: none` with
 * its reason, so that no run reads them: a challenge (AK), the pages the pipeline's browser cannot
 * use (D-1059: CT, GA, ID; MD, OR, WV), a search with no list (MT) and a table with no file (TN).
 */
const NOT_READ_ENTRIES: Readonly<Record<string, { state: string; reason: string }>> = {
  'ak-apoc-cf': { state: 'AK', reason: 'blocked' },
  'mt-copp-cf': { state: 'MT', reason: 'no_list' },
  'or-sos-cf': { state: 'OR', reason: 'not_reachable' },
  'tn-ref-cf': { state: 'TN', reason: 'rendered_table' },
};

// The registered state scopes whose profile has statewideOfficeOf while their scopes.yaml entry
// does not say `statewide: true`, ascending; [] when none. Until the entry says it, the run covers
// none of the statewide offices the profile places.
const STATES_AWAITING_STATEWIDE_KEY: readonly string[] = ['DC'];

const PILOTS = ['WA', 'TX', 'VA', 'NC', 'LA'] as const;
/** The later state adapters, in ascending order of state code. */
const LANE = [
  'AR',
  'AZ',
  'CA',
  'CO',
  'CT',
  'DC',
  'GA',
  'HI',
  'IA',
  'ID',
  'KS',
  'KY',
  'MA',
  'MD',
  'MI',
  'MN',
  'ND',
  'NJ',
  'NY',
  'PA',
  'SC',
  'UT',
  'VT',
  'WI',
  'WV',
  'WY',
] as const;
const REGISTERED = [...PILOTS, ...LANE] as const;
/** The local scopes with a registered adapter, in ascending order of scope code. */
const LOCAL = ['CA-LAC', 'CA-SF', 'NY-NYC', 'TX-AUS', 'TX-DAL'] as const;
/** Every registered scope: the states', then the local scopes'. */
const SCOPES = [...REGISTERED, ...LOCAL] as const;
type RegisteredScope = (typeof SCOPES)[number];

/**
 * Every other state and the District of Columbia: no registered adapter (a refused or unusable
 * source, an adapter not built, or a module awaiting a ruling).
 */
const NO_ADAPTER = [
  'AK',
  'AL',
  'DE',
  'FL',
  'IL',
  'IN',
  'ME',
  'MO',
  'MS',
  'MT',
  'NE',
  'NH',
  'NM',
  'NV',
  'OH',
  'OK',
  'OR',
  'RI',
  'SD',
  'TN',
] as const;

/** The window rule each adapter's contributions accept, by its scope. */
const RULE_OF: Readonly<Record<RegisteredScope, StateWindowRule>> = {
  WA: 'latest_campaign',
  TX: 'two_year_dated',
  VA: 'election_cycle_by_chamber',
  NC: 'two_year_dated',
  LA: 'election_cycle_by_chamber',
  AR: 'two_year_dated',
  AZ: 'two_year_dated',
  CA: 'two_year_dated',
  CO: 'two_year_dated',
  CT: 'two_year_dated',
  DC: 'latest_campaign',
  GA: 'two_year_dated',
  HI: 'two_year_dated',
  IA: 'two_year_dated',
  ID: 'two_year_dated',
  KS: 'two_year_dated',
  KY: 'two_year_dated',
  MA: 'two_year_dated',
  MD: 'two_year_dated',
  MI: 'two_year_dated',
  MN: 'two_year_dated',
  ND: 'two_year_dated',
  NJ: 'latest_campaign',
  NY: 'two_year_dated',
  PA: 'two_year_dated',
  SC: 'two_year_dated',
  UT: 'two_year_dated',
  VT: 'two_year_dated',
  WI: 'two_year_dated',
  WV: 'two_year_dated',
  WY: 'two_year_dated',
  'CA-LAC': 'latest_campaign',
  'CA-SF': 'two_year_dated',
  'NY-NYC': 'latest_campaign',
  'TX-AUS': 'two_year_dated',
  'TX-DAL': 'two_year_dated',
};

/** The lane adapters by state. */
const LANE_ENTRIES: readonly StateAdapterEntry[] = [
  arSosEntry,
  azSosEntry,
  caCalaccessEntry,
  coTracerEntry,
  ctSeecEntry,
  dcOcfEntry,
  gaEthicsEntry,
  hiCscEntry,
  iaEcdbEntry,
  idSosEntry,
  ksSosEntry,
  kyKrefEntry,
  maOcpfEntry,
  mdSbeEntry,
  miBoeEntry,
  mnCfbEntry,
  ndSosEntry,
  njElecEntry,
  nyBoeEntry,
  paDosEntry,
  scEthicsEntry,
  utLtgovEntry,
  vtSosEntry,
  wiEthicsEntry,
  wvSosEntry,
  wySosEntry,
];

/** The local scopes' entries by scope code. */
const LOCAL_ENTRIES: readonly StateAdapterEntry[] = [
  caLaethicsEntry,
  caSfethicsEntry,
  nyNyccfbEntry,
  austinCfEntry,
  dallasCfEntry,
];

/** The pilot entries, whose classes never map to unclassified. */
const PILOT_ENTRIES: readonly StateAdapterEntry[] = [
  waPdcEntry,
  txTecEntry,
  vaElectEntry,
  ncSbeCfEntry,
  laEthicsEntry,
];

const CATEGORIES = new Set(['organisation', 'party_caucus', 'individual', 'self', 'unclassified']);
/** A pilot adapter files a class for every row: none maps to unclassified until a later stage. */
const PILOT_CATEGORIES = new Set(['organisation', 'party_caucus', 'individual', 'self']);
const NOW = new Date('2026-12-14T12:00:00.000Z');

function scopeEntries(): Map<string, StateScopeEntry> {
  const entries = new Map<string, StateScopeEntry>();
  for (const scope of loadFundingFiles(repoRoot()).scopes) {
    if (scope.scope !== 'federal') {
      entries.set(scope.scope, scope);
    }
  }
  return entries;
}

/** A fetcher that records every call and answers none. */
function recordingFetcher(): Fetcher & { calls: FetchRequest[] } {
  const calls: FetchRequest[] = [];
  const refuse = (req: FetchRequest) => {
    calls.push(req);
    return Promise.reject(new Error('a refused state makes no request'));
  };
  return { calls, fetch: refuse, download: refuse, stream: refuse };
}

/** The bucket with every method call recorded. */
function recordingBucket(inner: DataBucket): { bucket: DataBucket; calls: string[] } {
  const calls: string[] = [];
  const proxy = new Proxy(inner, {
    get(target, property, receiver) {
      const value: unknown = Reflect.get(target, property, receiver);
      if (typeof value !== 'function') {
        return value;
      }
      return (...args: unknown[]) => {
        calls.push(String(property));
        return (value as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  });
  return { bucket: proxy, calls };
}

function context(): {
  ctx: RunContext;
  fetcher: Fetcher & { calls: FetchRequest[] };
  bucketCalls: string[];
  lines: { raw: string; parsed: Record<string, unknown> }[];
} {
  const { log, lines } = captureLogger();
  const fetcher = recordingFetcher();
  const recorded = recordingBucket(createMemoryBucket());
  const ctx = createRunContext({
    env: { ...BUILD_ENV, PIPELINE_RUN_ID: 'fixture-state-registry' },
    now: NOW,
    bucket: recorded.bucket,
    fetcher,
    log,
  });
  return { ctx, fetcher, bucketCalls: recorded.calls, lines };
}

const temporary: string[] = [];

afterEach(() => {
  for (const dir of temporary.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('the state funding registry', () => {
  it('the registry holds wa-pdc, tx-tec, va-elect, nc-sbe-cf and la-ethics in that order, then every later adapter by state code, then the local scopes by scope code', () => {
    expect(STATE_ADAPTERS).toEqual([...PILOT_ENTRIES, ...LANE_ENTRIES, ...LOCAL_ENTRIES]);
    expect(STATE_ADAPTERS.map((entry) => entry.id)).toEqual([
      'wa-pdc',
      'tx-tec',
      'va-elect',
      'nc-sbe-cf',
      'la-ethics',
      'ar-sos',
      'az-sos',
      'ca-calaccess',
      'co-tracer',
      'ct-seec',
      'dc-ocf',
      'ga-ethics',
      'hi-csc',
      'ia-ecdb',
      'id-sos',
      'ks-sos',
      'ky-kref',
      'ma-ocpf',
      'md-sbe',
      'mi-boe',
      'mn-cfb',
      'nd-sos',
      'nj-elec',
      'ny-boe',
      'pa-dos',
      'sc-ethics',
      'ut-ltgov',
      'vt-sos',
      'wi-ethics',
      'wv-sos',
      'wy-sos',
      'ca-laethics',
      'ca-sfethics',
      'ny-nyccfb',
      'tx-austincf',
      'tx-dallascf',
    ]);
    expect(STATE_ADAPTERS.map((entry) => adapterScope(entry))).toEqual([...SCOPES]);
    expect(STATE_ADAPTERS.map((entry) => entry.state)).toEqual([
      ...REGISTERED,
      'CA',
      'CA',
      'NY',
      'TX',
      'TX',
    ]);
    const later = STATE_ADAPTERS.slice(PILOTS.length, REGISTERED.length).map(
      (entry) => entry.state,
    );
    expect(later).toEqual([...later].sort());
    const local = STATE_ADAPTERS.slice(REGISTERED.length).map((entry) => adapterScope(entry));
    expect(local).toEqual([...local].sort());
    for (const scope of local) {
      expect(scope, scope).toMatch(LOCAL_SCOPE_PATTERN);
    }
    for (const scope of REGISTERED) {
      expect(scope, scope).not.toMatch(LOCAL_SCOPE_PATTERN);
    }
  });

  it('one entry per scope: a state and a local scope of it are two entries, two entries of one scope fail at load', () => {
    const scopes = STATE_ADAPTERS.map((entry) => adapterScope(entry));
    expect(new Set(scopes).size).toBe(scopes.length);
    expect(stateAdapterFor('CA')).toBe(caCalaccessEntry);
    expect(stateAdapterFor('CA-LAC')).toBe(caLaethicsEntry);
    expect(stateAdapterFor('CA-SF')).toBe(caSfethicsEntry);
    expect(stateAdapterFor('CO')).toBe(coTracerEntry);
    expect(stateAdapterFor('NY')).toBe(nyBoeEntry);
    expect(stateAdapterFor('NY-NYC')).toBe(nyNyccfbEntry);
    expect(stateAdapterFor('TX')).toBe(txTecEntry);
    expect(stateAdapterFor('TX-AUS')).toBe(austinCfEntry);
    expect(stateAdapterFor('TX-DAL')).toBe(dallasCfEntry);
    expect(stateAdapterFor('MI')).toBe(miBoeEntry);
    expect(stateAdapterFor('SC')).toBe(scEthicsEntry);
    expect(stateAdapterFor('DC')).toBe(dcOcfEntry);
    for (const entry of LOCAL_ENTRIES) {
      const second: StateAdapterEntry = { ...entry, id: `${entry.id}-second` };
      expect(() => {
        assertAdapterRegistry([...STATE_ADAPTERS, second]);
      }, entry.id).toThrow(DuplicateStateAdapterError);
      expect(() => {
        assertAdapterRegistry([...STATE_ADAPTERS, second]);
      }, entry.id).toThrow(/^duplicate_state_adapter: [A-Z]{2}-[A-Z0-9]+$/);
    }
    expect(() => {
      assertAdapterRegistry([...STATE_ADAPTERS, { ...dcOcfEntry, id: 'dc-second' }]);
    }).toThrow(DuplicateStateAdapterError);
    // A local scope of another state, or a local entry whose id is not its own state's, fails.
    expect(() => {
      assertAdapterRegistry([
        ...STATE_ADAPTERS,
        { ...caLaethicsEntry, id: 'ca-other', scope: 'NY-OTHER' },
      ]);
    }).toThrow(BadStateAdapterIdError);
    expect(() => {
      assertAdapterRegistry([...STATE_ADAPTERS, { ...nyNyccfbEntry, id: 'ca-nyccfb' }]);
    }).toThrow(BadStateAdapterIdError);
    expect(() => {
      assertAdapterRegistry([
        ...STATE_ADAPTERS,
        { ...caSfethicsEntry, id: 'ca-lower', scope: 'CA-sf' },
      ]);
    }).toThrow(BadStateAdapterIdError);
  });

  it("each local entry's scope has a local key listing its jurisdictions", () => {
    const entries = scopeEntries();
    for (const entry of LOCAL_ENTRIES) {
      const scope = entries.get(adapterScope(entry));
      if (scope === undefined) {
        // A local scope awaiting its entry is refused before any request (no_scope_entry).
        expect(STATES_AWAITING_SCOPE_ENTRY, entry.id).toContain(adapterScope(entry));
        continue;
      }
      const jurisdictions = scope.local?.jurisdictions;
      expect(Array.isArray(jurisdictions), entry.id).toBe(true);
      if (!Array.isArray(jurisdictions)) continue;
      expect(jurisdictions.length, entry.id).toBeGreaterThan(0);
      expect(new Set(jurisdictions).size, entry.id).toBe(jurisdictions.length);
      for (const key of jurisdictions) {
        expect(key, entry.id).toMatch(/^[a-z]+:\S+$/);
        expect(key, entry.id).not.toBe(`state:${entry.state}`);
      }
      // A local scope covers only the offices of the jurisdictions it lists.
      expect(scope.statewide === true, entry.id).toBe(false);
    }
    // The District's state scope lists the city whose commissioners it covers; Hawaii, Iowa,
    // Kentucky, Massachusetts, Maryland, New Jersey, South Carolina and Washington cover every
    // jurisdiction of their states.
    expect(entries.get('DC')?.local?.jurisdictions).toEqual(['census:124214']);
    for (const allLocalState of ['HI', 'IA', 'KY', 'MA', 'MD', 'NJ', 'SC', 'WA']) {
      expect(entries.get(allLocalState)?.local?.jurisdictions, allLocalState).toBe('all');
    }
    // Only these scopes have a local key.
    const withLocal = [...entries.values()]
      .filter((scope) => scope.local !== undefined)
      .map((scope) => scope.scope)
      .sort();
    expect(withLocal).toEqual([
      'CA-LAC',
      'CA-OAK',
      'CA-SF',
      'CO-AUR',
      'DC',
      'HI',
      'IA',
      'KY',
      'MA',
      'MD',
      'MN-MSP',
      'NJ',
      'NM-ABQ',
      'NY-NYC',
      'OK-LOCAL',
      'SC',
      'TX-AUS',
      'TX-DAL',
      'WA',
    ]);
  });

  it('a state with no adapter whose campaign finance source was not usable has its entry recorded adapter none with the reason, and no scope entry', async () => {
    const sources = await loadSources();
    const scopes = scopeEntries();
    for (const [id, expected] of Object.entries(NOT_READ_ENTRIES)) {
      const entry = sources.find((source) => source.id === id);
      expect(entry, id).toBeDefined();
      expect(entry?.state, id).toBe(expected.state);
      expect(entry?.kind, id).toBe('adapter');
      expect(entry?.adapter, id).toBe('none');
      expect(entry?.reason, id).toBe(expected.reason);
      expect(isReadSource(entry ?? { forbidden: false }), id).toBe(false);
      expect(entry?.cadence, id).toBeUndefined();
      expect(entry?.schedule, id).toBeUndefined();
      expect(
        entry?.notes?.startsWith(expected.reason === 'blocked' ? 'refused on ' : 'No adapter'),
        id,
      ).toBe(true);
      expect(stateAdapterFor(expected.state), id).toBeNull();
      expect(scopes.has(expected.state), id).toBe(STATES_AWAITING_ADAPTER.includes(expected.state));
      expect(NO_ADAPTER, id).toContain(expected.state);
    }
  });

  it('a state whose source was refused has no adapter', () => {
    for (const state of ['FL', 'IL', 'IN', 'OH']) {
      expect(stateAdapterFor(state), state).toBeNull();
    }
    // No NetFile agency of California passed its terms and robots check, so none is registered.
    expect(STATE_ADAPTERS.filter((entry) => /^CA-NF/.test(adapterScope(entry)))).toEqual([]);
  });

  it('every state with no usable source, no built adapter or a module awaiting a ruling has no adapter, and with the registered states they are the 50 states and the District of Columbia', () => {
    for (const state of NO_ADAPTER) {
      expect(stateAdapterFor(state), state).toBeNull();
    }
    const all = [...REGISTERED, ...NO_ADAPTER];
    expect(new Set(all).size).toBe(all.length);
    expect(all.length).toBe(51);
    expect([...NO_ADAPTER]).toEqual([...NO_ADAPTER].sort());
    for (const state of all) {
      expect(state, state).toMatch(/^[A-Z]{2}$/);
    }
  });

  it('statewide is true exactly for registered states whose profile has statewideOfficeOf', () => {
    const entries = scopeEntries();
    const registered = new Set<string>(STATE_ADAPTERS.map((entry) => adapterScope(entry)));
    const awaiting: string[] = [];
    for (const entry of STATE_ADAPTERS.filter((candidate) => !LOCAL_ENTRIES.includes(candidate))) {
      const scope = entries.get(entry.state);
      if (scope === undefined) {
        expect(STATES_AWAITING_SCOPE_ENTRY, entry.state).toContain(entry.state);
        continue;
      }
      const placesStatewide = entry.profile.statewideOfficeOf !== undefined;
      if (placesStatewide && scope.statewide !== true) {
        awaiting.push(entry.state);
        continue;
      }
      expect(scope.statewide === true, entry.state).toBe(placesStatewide);
    }
    expect(awaiting.sort()).toEqual([...STATES_AWAITING_STATEWIDE_KEY]);
    const withoutAdapter = [...entries.values()]
      .filter((scope) => !registered.has(scope.scope))
      .map((scope) => scope.scope)
      .sort();
    expect(withoutAdapter).toEqual([...STATES_AWAITING_ADAPTER]);
    for (const state of STATES_AWAITING_ADAPTER) {
      expect(stateAdapterFor(state), state).toBeNull();
    }
  });

  it('statewideTermYears is set exactly on the election_cycle_by_chamber profiles that list statewide filers', () => {
    for (const entry of STATE_ADAPTERS) {
      const scope = adapterScope(entry) as RegisteredScope; // SCOPES lists every registered scope, as the first case proves
      const needed =
        RULE_OF[scope] === 'election_cycle_by_chamber' &&
        entry.profile.statewideOfficeOf !== undefined;
      const years = entry.profile.statewideTermYears ?? null;
      expect(years !== null, entry.id).toBe(needed);
      if (years !== null) {
        expect(Number.isInteger(years) && years > 0, entry.id).toBe(true);
      }
    }
    expect(vaElectEntry.profile.statewideTermYears).toBe(4);
    expect(laEthicsEntry.profile.statewideTermYears).toBe(4);
  });

  it('stateAdapterFor returns each entry by its scope and null for a scope with no adapter', () => {
    for (const entry of STATE_ADAPTERS) {
      expect(stateAdapterFor(adapterScope(entry))).toBe(entry);
    }
    expect(stateAdapterFor('ZZ')).toBeNull();
    expect(stateAdapterFor('OH')).toBeNull();
    expect(stateAdapterFor('ZZ-TOWN')).toBeNull();
    expect(stateAdapterFor('CA-NFOAK')).toBeNull();
  });

  it('an adapter id that does not match its state fails at load', () => {
    const withId = (state: string, id: string): StateAdapterEntry => ({
      ...makeFakeEntry(state, fakeAdapterData('ZZ')),
      id,
    });
    // The registry the module asserted at load holds only well-formed ids of their own states.
    for (const entry of STATE_ADAPTERS) {
      expect(STATE_ADAPTER_ID_PATTERN.test(entry.id), entry.id).toBe(true);
      expect(entry.id.slice(0, 2), entry.id).toBe(entry.state.toLowerCase());
    }
    expect(() => {
      assertAdapterRegistry([...STATE_ADAPTERS, withId('OH', 'oh-sos')]);
    }).not.toThrow();
    for (const [state, id] of [
      ['OH', 'ny-boe'],
      ['OH', 'oh'],
      ['OH', 'OH-SOS'],
      ['OH', 'oh_sos'],
      ['OH', 'oh-sos-'],
      ['IN', 'in--sos'],
    ] as const) {
      const run = () => {
        assertAdapterRegistry([...STATE_ADAPTERS, withId(state, id)]);
      };
      expect(run, id).toThrow(BadStateAdapterIdError);
      expect(run, id).toThrow(/^bad_adapter_id: /);
    }
    expect(() => {
      assertAdapterRegistry([...STATE_ADAPTERS, withId('WA', 'wa-second')]);
    }).toThrow(DuplicateStateAdapterError);
    expect(() => {
      assertAdapterRegistry([...STATE_ADAPTERS, withId('PA', 'pa-second')]);
    }).toThrow(DuplicateStateAdapterError);
  });

  it("each profile's datasets have a data/sources.yaml entry, none link_only; an entry without `forbidden` has terms_url, terms_read_on and attribution; an entry with `forbidden: true` is accepted only when its notes begin `refused on `", async () => {
    const sources = await loadSources();
    for (const entry of STATE_ADAPTERS) {
      expect(entry.profile.datasets.length, entry.id).toBeGreaterThan(0);
      for (const id of entry.profile.datasets) {
        const source = sources.find((candidate) => candidate.id === id);
        expect(source, `${entry.id}: ${id}`).toBeDefined();
        if (source === undefined) continue;
        expect(source.link_only, `${entry.id}: ${id} link_only`).toBeUndefined();
        if (source.forbidden) {
          expect(source.notes ?? '', `${entry.id}: ${id} notes`).toMatch(/^refused on /);
        } else {
          expect(source.terms_url, `${entry.id}: ${id} terms_url`).not.toBeNull();
          expect(source.terms_read_on, `${entry.id}: ${id} terms_read_on`).not.toBeNull();
          expect(source.attribution, `${entry.id}: ${id} attribution`).not.toBeNull();
        }
      }
    }
  });

  it('the registered states without a scopes.yaml entry are exactly STATES_AWAITING_SCOPE_ENTRY', () => {
    const entries = scopeEntries();
    const without = STATE_ADAPTERS.map((entry) => adapterScope(entry))
      .filter((scope) => !entries.has(scope))
      .sort();
    expect(without).toEqual([...STATES_AWAITING_SCOPE_ENTRY]);
    expect([...STATES_AWAITING_SCOPE_ENTRY]).toEqual([...STATES_AWAITING_SCOPE_ENTRY].sort());
  });

  it("each registered state with an entry: its profile has termYears exactly when the entry's window_rule is election_cycle_by_chamber, and the window_rule is the one its adapter accepts", () => {
    const entries = scopeEntries();
    for (const entry of STATE_ADAPTERS) {
      const state = adapterScope(entry) as RegisteredScope; // SCOPES lists every registered scope, as the first case proves
      const expected = RULE_OF[state];
      expect(entry.profile.termYears !== null, state).toBe(
        expected === 'election_cycle_by_chamber',
      );
      const scope = entries.get(state);
      if (scope === undefined) {
        expect(STATES_AWAITING_SCOPE_ENTRY, state).toContain(state);
        continue;
      }
      expect(scope.window_rule, state).toBe(expected);
      expect(entry.profile.termYears !== null, state).toBe(
        scope.window_rule === 'election_cycle_by_chamber',
      );
    }
    expect(vaElectEntry.profile.termYears).not.toBeNull();
    expect(laEthicsEntry.profile.termYears).not.toBeNull();
    expect(txTecEntry.profile.termYears).toBeNull();
    expect(ncSbeCfEntry.profile.termYears).toBeNull();
    expect(waPdcEntry.profile.termYears).toBeNull();
    for (const entry of [...LANE_ENTRIES, ...LOCAL_ENTRIES]) {
      expect(entry.profile.termYears, entry.id).toBeNull();
    }
  });

  it('only la-ethics has the tier name_office_district_unique, and it has no other tier', () => {
    expect(laEthicsEntry.profile.tiers).toEqual(['name_office_district_unique']);
    for (const entry of STATE_ADAPTERS.filter((candidate) => candidate !== laEthicsEntry)) {
      expect(entry.profile.tiers.length, entry.id).toBeGreaterThan(0);
      expect(entry.profile.tiers, entry.id).not.toContain('name_office_district_unique');
    }
  });

  it("report links are on a host of their scope's official_hosts", () => {
    const entries = scopeEntries();
    expect(txTecEntry.profile.reportUrl('1', '00000001')).toBeNull();
    expect(txTecEntry.profile.reportUrl('101059177', '00069367')).toBeNull();
    const tx = entries.get('TX');
    if (tx !== undefined) {
      expect(hostAllowed(tx.state_site_url, tx.official_hosts)).toBe(true);
    }
    const samples: readonly [string, string | null][] = [
      ['VA', vaReportUrl('1')],
      ['NC', ncFilerPageUrl('STA-FIXT01-C-001', 1)],
      ['LA', laReportUrl('1')],
    ];
    for (const [state, link] of samples) {
      expect(link, state).not.toBeNull();
      const scope = entries.get(state);
      if (scope === undefined) {
        expect(STATES_AWAITING_SCOPE_ENTRY, state).toContain(state);
        continue;
      }
      expect(hostAllowed(link ?? '', scope.official_hosts), state).toBe(true);
    }
  });

  it("each lane and local adapter's report link, or its scope's state_site_url when it gives none, is on a host of the scope's official_hosts", () => {
    const entries = scopeEntries();
    for (const entry of [...LANE_ENTRIES, ...LOCAL_ENTRIES]) {
      const link = entry.profile.reportUrl('1', '1');
      const scope = entries.get(adapterScope(entry));
      if (scope === undefined) {
        expect(STATES_AWAITING_SCOPE_ENTRY, entry.id).toContain(adapterScope(entry));
        continue;
      }
      expect(scope.state_site_url, entry.state).toMatch(/^https:\/\//);
      expect(hostAllowed(scope.state_site_url, scope.official_hosts), entry.state).toBe(true);
      if (link !== null) {
        expect(hostAllowed(link, scope.official_hosts), entry.state).toBe(true);
      }
    }
  });

  it('the LA entry says totals are as filed and no other state entry does', () => {
    const entries = scopeEntries();
    for (const state of ['TX', 'VA', 'NC', ...LANE, ...LOCAL]) {
      const scope = entries.get(state);
      if (scope !== undefined) {
        expect(scope.totals_as_filed, state).toBe(false);
      }
    }
    const la = entries.get('LA');
    if (la === undefined) {
      expect(STATES_AWAITING_SCOPE_ENTRY).toContain('LA');
      return;
    }
    expect(la.totals_as_filed).toBe(true);
    const person: StatePerson = {
      personKey: 'openstates:fixture-1',
      role: 'officeholder',
      name: 'Fixture Person',
      firstName: 'Fixture',
      lastName: 'Person',
      officeKey: 'la-house-district-1',
      chamber: 'house',
      district: 1,
      raceKey: null,
      electionKey: null,
      electionYear: null,
    };
    const { personCycles } = buildStatePersonCycles({
      state: 'LA',
      rule: la.window_rule,
      persons: [person],
      links: [
        {
          personKey: person.personKey,
          filerId: 'FIXTURE-1',
          cycle: 2023,
          method: 'name_match',
          reviewedOn: null,
          committeeName: 'Fixture Committee',
        },
      ],
      termYears: laEthicsEntry.profile.termYears,
      totalsOf: () => ({
        totalCents: 100_000,
        organisationCents: 60_000,
        partyCaucusCents: 0,
        individualCents: 40_000,
        unclassifiedCents: 0,
        firstDate: '2023-02-01',
        lastDate: '2023-06-01',
        rows: 3,
      }),
      partyClassFiled: false,
      now: NOW.toISOString(),
    });
    expect(personCycles.length).toBeGreaterThan(0);
    const row = stateScopeRow({
      state: 'LA',
      entry: la,
      personCycles: personCycles.slice(0, 1),
      periods: new Map(),
      now: NOW.toISOString(),
    });
    expect(row?.totals_as_filed).toBe(true);
  });

  it('every class of every profile maps to organisation, party_caucus, individual, self or unclassified, and no pilot class to unclassified', () => {
    for (const entry of STATE_ADAPTERS) {
      const categories = Object.values(entry.profile.classes);
      expect(categories.length, entry.id).toBeGreaterThan(0);
      const allowed = PILOT_ENTRIES.includes(entry) ? PILOT_CATEGORIES : CATEGORIES;
      for (const category of categories) {
        expect(allowed.has(category), `${entry.id}: ${category}`).toBe(true);
      }
    }
  });

  it('money-state refuses every unreviewed state and local scope before any request and passes donor_table for reviewed states', async () => {
    const reviewed = new Set(
      [...loadFundingFiles(repoRoot()).stateDonors.entries()]
        .filter(([, table]) => table.reviewed_on !== null)
        .map(([state]) => state),
    );
    const states = [
      ...new Set(['TX', 'VA', 'NC', 'LA', ...LANE, ...LOCAL, ...STATES_AWAITING_SCOPE_ENTRY]),
    ];
    for (const state of states) {
      const { ctx, fetcher, bucketCalls, lines } = context();
      const result = await runMoneyState(ctx, state, { repoRoot: repoRoot() });
      expect(fetcher.calls, state).toEqual([]);
      if (reviewed.has(state)) {
        expect(result.outcome, state).toBe('failed');
        expect(result.result?.checks, state).toContainEqual(
          expect.objectContaining({ name: 'donor_table', passed: true }),
        );
        continue;
      }
      const reason = STATES_AWAITING_SCOPE_ENTRY.includes(state)
        ? 'no_scope_entry'
        : 'no_reviewed_table';
      expect(result, state).toEqual({ outcome: 'refused', reason, result: null });
      expect(bucketCalls, state).toEqual([]);
      expect(
        lines.map((line) => line.parsed),
        state,
      ).toEqual([expect.objectContaining({ event: 'money_state.refused', state, reason })]);
    }
  }, 180_000);

  it('a registered adapter whose state has no scope entry is refused with no_scope_entry by the run and by the draft', async () => {
    const deps = { repoRoot: fakeRepo(), adapters: [txTecEntry] };
    expect(loadFundingFiles(deps.repoRoot).scopes.map((scope) => scope.scope)).not.toContain('TX');

    const run = context();
    expect(await runMoneyState(run.ctx, 'TX', deps)).toEqual({
      outcome: 'refused',
      reason: 'no_scope_entry',
      result: null,
    });
    expect(run.fetcher.calls).toEqual([]);

    const draft = context();
    const out = mkdtempSync(join(tmpdir(), 'state-draft-refused-'));
    temporary.push(out);
    const code = await runMoneyStateDraft(draft.ctx, 'TX', out, deps);
    expect(code).not.toBe(0);
    expect(draft.lines.map((line) => line.parsed)).toEqual([
      expect.objectContaining({
        event: 'money_state.refused',
        state: 'TX',
        reason: 'no_scope_entry',
      }),
    ]);
    expect(readdirSync(out)).toEqual([]);
    expect(draft.fetcher.calls).toEqual([]);
  });

  it('reviewedStates and precondition pass for all unblocked state and local scopes, and each unlocked donors.yaml builds a conflict-free donor index', async () => {
    const root = repoRoot();
    const reviewed = reviewedStates({ repoRoot: root, adapters: STATE_ADAPTERS });
    for (const scope of [
      'MI',
      'NC',
      'VT',
      'NY-NYC',
      'TX-DAL',
      'CO',
      'SC',
      'VA',
      'FL',
      'MT',
      'TN',
      'IL',
      'PR',
      'CA-OAK',
      'ME',
      'SD',
      'NE',
      'NM',
      'CO-AUR',
      'MN-MSP',
      'NM-ABQ',
      'OK-LOCAL',
    ]) {
      expect(reviewed, scope).toContain(scope);
      const table = loadStateDonorTable(root, scope);
      expect(table, scope).not.toBeNull();
      expect(table?.reviewedOn, scope).not.toBeNull();
      if (table !== null) {
        expect(() => donorIndex(table), scope).not.toThrow();
      }
      const { ctx, fetcher } = context();
      const result = await runMoneyState(ctx, scope, { repoRoot: root });
      expect(fetcher.calls, scope).toEqual([]);
      expect(result.outcome, scope).toBe('failed');
      expect(result.result?.checks, scope).toContainEqual(
        expect.objectContaining({ name: 'donor_table', passed: true }),
      );
    }
  }, 180_000);
});
