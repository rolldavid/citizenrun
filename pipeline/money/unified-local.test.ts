import { looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { RunContext } from '../lib/runner.ts';
import { repoRoot } from '../lib/paths.ts';
import { STATE_ADAPTERS } from './state/adapters.ts';
import { proposeLinks } from './state/join.ts';
import type { StatePerson } from './state/inputs.ts';
import { loadLocalOfficeTypes } from './state/local.ts';
import { unclassifiedStateClassifier } from './state/rows-individuals.ts';
import type {
  AdapterReport,
  StateAdapterEntry,
  StateAdapterProfile,
  StateFiler,
  StateScopeEntry,
  StateWindow,
} from './state/types.ts';
import {
  UNIFIED_LOCAL_SPECS,
  UNIFIED_LOCAL_STATES,
  filerHoldsContactData,
  loadLocalOfficeAliases,
  localJurisdictionName,
  localOfficeAliases,
  officeTextKey,
  placeLocalFiler,
  reconcileLocalFilers,
  splitTrailingSeat,
  unifiedLocalAdapters,
  unifiedLocalOfficeOf,
  unifiedLocalScopeEntry,
  unifiedLocalStatus,
  withUnifiedLocal,
} from './unified-local.ts';
import type { LocalFilerSource, UnifiedLocalSpec } from './unified-local.ts';

const ROOT = repoRoot();
const ALIASES = loadLocalOfficeAliases(ROOT);
const CTX = {} as unknown as RunContext;

function specOf(state: string): UnifiedLocalSpec {
  const spec = UNIFIED_LOCAL_SPECS.find((candidate) => candidate.state === state);
  if (spec === undefined) {
    throw new Error(`no spec for ${state}`);
  }
  return spec;
}

const MA = specOf('MA');
const LA = specOf('LA');
const VA = specOf('VA');

async function collect<T>(iterable: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of iterable) {
    out.push(item);
  }
  return out;
}

async function* listOf<T>(items: readonly T[]): AsyncIterable<T> {
  for (const item of items) {
    yield await Promise.resolve(item);
  }
}

// ---------------------------------------------------------------------------------------------
// Office texts

describe('the local office types', () => {
  it('match a filed office text by the type names and aliases of the local levels only', () => {
    expect(ALIASES.byText.get(officeTextKey('Sheriff'))).toBe('sheriff');
    expect(ALIASES.byText.get(officeTextKey("Commonwealth's Attorney"))).toBe('district-attorney');
    expect(ALIASES.byText.get(officeTextKey('BOARD OF SUPERVISORS'))).toBe('county-commission');
    expect(ALIASES.byText.get(officeTextKey('Register of Deeds'))).toBe('county-row-other');
    expect(ALIASES.byText.get(officeTextKey('Mayor'))).toBe('mayor');
    // A state or federal office is never a local one.
    expect(ALIASES.byText.get(officeTextKey('Governor'))).toBeUndefined();
    expect(ALIASES.byText.get(officeTextKey('State Senator'))).toBeUndefined();
  });

  it('leave out a text two local types share, and every type of another level', () => {
    const index = localOfficeAliases([
      { id: 'zz-a', level: 'county', name: 'Fixture Clerk', aliases: ['shared clerk'] },
      { id: 'zz-b', level: 'local', name: 'Fixture Recorder', aliases: ['Shared Clerk'] },
      { id: 'zz-c', level: 'state', name: 'Fixture Governor', aliases: [] },
    ]);
    expect(index.byText.get('fixture clerk')).toBe('zz-a');
    expect(index.byText.get('fixture recorder')).toBe('zz-b');
    expect(index.byText.has('shared clerk')).toBe(false);
    expect(index.byText.has('fixture governor')).toBe(false);
    expect(index.levelOf.has('zz-c')).toBe(false);
  });

  it("every type a state's spelling names is a local office type of the repository", () => {
    const local = loadLocalOfficeTypes(ROOT);
    for (const spec of UNIFIED_LOCAL_SPECS) {
      for (const type of Object.values(spec.offices)) {
        if (type !== null) {
          expect(local.has(type)).toBe(true);
        }
      }
    }
  });
});

describe('splitTrailingSeat', () => {
  it('takes a trailing district, ward, position or at-large seat off a filed text', () => {
    expect(splitTrailingSeat('Fixtureville, District 4')).toEqual({
      name: 'Fixtureville',
      seat: 'District 4',
    });
    expect(splitTrailingSeat('Fixtureville Ward 2')).toEqual({
      name: 'Fixtureville',
      seat: 'Ward 2',
    });
    expect(splitTrailingSeat('City Council - At-Large')).toEqual({
      name: 'City Council',
      seat: 'At-Large',
    });
    expect(splitTrailingSeat('School Board Position No. 3')).toEqual({
      name: 'School Board',
      seat: 'Position No. 3',
    });
  });

  it('leaves a text with no seat, or nothing before its seat, whole', () => {
    expect(splitTrailingSeat('  Fixture   County ')).toEqual({
      name: 'Fixture County',
      seat: null,
    });
    expect(splitTrailingSeat('District 4')).toEqual({ name: 'District 4', seat: null });
  });
});

describe('localJurisdictionName', () => {
  it("names a county-level office's bare place with the state's county word", () => {
    expect(localJurisdictionName('Fixturesex', 'county', 'County')).toBe('Fixturesex County');
    expect(localJurisdictionName('Fixtureans', 'county', 'Parish')).toBe('Fixtureans Parish');
  });

  it('keeps a name that says its kind of place, and every city-level name', () => {
    expect(localJurisdictionName('Fixtureton City', 'county', 'County')).toBe('Fixtureton City');
    expect(localJurisdictionName('Fixturesex County', 'county', 'County')).toBe(
      'Fixturesex County',
    );
    expect(localJurisdictionName('Fixtureville', 'local', 'County')).toBe('Fixtureville');
    expect(localJurisdictionName('  ', 'local', 'County')).toBeNull();
    expect(localJurisdictionName(null, 'county', 'County')).toBeNull();
  });
});

describe('unifiedLocalOfficeOf', () => {
  const ma = unifiedLocalOfficeOf(MA, ALIASES);
  const la = unifiedLocalOfficeOf(LA, ALIASES);
  const va = unifiedLocalOfficeOf(VA, ALIASES);

  it("reads the state's own filed spellings before the aliases", () => {
    expect(ma('Mayoral', 'Fixtureville')).toEqual({
      officeTypeId: 'mayor',
      jurisdictionName: 'Fixtureville',
      district: null,
    });
    expect(ma('City Councilor', 'Fixtureville, District 4')).toEqual({
      officeTypeId: 'city-council',
      jurisdictionName: 'Fixtureville',
      district: 'District 4',
    });
    expect(ma('Treasurer', 'Fixturesex')).toEqual({
      officeTypeId: 'county-treasurer',
      jurisdictionName: 'Fixturesex County',
      district: null,
    });
    expect(ma('Superior Court - Civil', 'Fixturesex')?.officeTypeId).toBe('county-row-other');
  });

  it('names no office for a spelling the state files as none, or a state office', () => {
    expect(ma('N/A', 'Fixtureville')).toBeNull();
    expect(ma('House', '18th Fixturesex')).toBeNull();
    expect(ma('Senate', '2nd Fixturesex')).toBeNull();
    expect(ma('Statewide', 'Governor')).toBeNull();
    expect(ma(null, 'Fixtureville')).toBeNull();
    expect(ma('  ', 'Fixtureville')).toBeNull();
  });

  it('names no office without a jurisdiction', () => {
    expect(ma('Sheriff', null)).toBeNull();
    expect(ma('Sheriff', ' ')).toBeNull();
  });

  it("places a county office in the state's county or parish", () => {
    expect(ma('Sheriff', 'Fixturesex')?.jurisdictionName).toBe('Fixturesex County');
    expect(la('Sheriff', 'Fixtureans')?.jurisdictionName).toBe('Fixtureans Parish');
    // An independent city's officer stays in the city.
    expect(va("Commonwealth's Attorney", 'Fixtureton City')).toEqual({
      officeTypeId: 'district-attorney',
      jurisdictionName: 'Fixtureton City',
      district: null,
    });
  });

  it('reads the seat an office text ends with', () => {
    expect(va('Board of Supervisors - District 3', 'Fixturefax')).toEqual({
      officeTypeId: 'county-commission',
      jurisdictionName: 'Fixturefax County',
      district: 'District 3',
    });
    expect(va('City Council Ward 3', 'Fixtureton City')).toEqual({
      officeTypeId: 'city-council',
      jurisdictionName: 'Fixtureton City',
      district: 'Ward 3',
    });
  });
});

// ---------------------------------------------------------------------------------------------
// The wrapped adapter

const FIXTURE_PROFILE: StateAdapterProfile = {
  classes: { org: 'organisation' },
  tiers: ['chamber_full_name', 'full_name'],
  chamberOf: (officeText) =>
    officeText === 'House' ? 'house' : officeText === 'Senate' ? 'senate' : null,
  statewideOfficeOf: (officeText) => (officeText === 'Governor' ? 'governor' : null),
  termYears: null,
  duplicateRule: 'none',
  reportUrl: () => null,
  nameFormat: 'first_last',
  stateNameTokens: ['ZZ'],
  datasets: ['zz-fixture-cf'],
};

function filer(
  filerId: string,
  candidateName: string,
  officeText: string | null,
  district: string | null,
  extra: Partial<StateFiler> = {},
): StateFiler {
  return { filerId, officeText, district, candidateName, electionYear: 2024, ...extra };
}

const OWN_FILERS: readonly StateFiler[] = [
  filer('F1', 'Hal Fixturehouse', 'House', '7'),
  filer('F2', 'Gail Fixturegov', 'Governor', null),
  filer('F3', 'Fixture Committee', null, null),
  filer('F4', 'Mia Fixturemayor', 'Mayoral', 'Fixtureville, Ward 2'),
  filer('F5', 'Sam Fixturesheriff', 'Sheriff', 'Fixturesex'),
  filer('F6', 'Pat Fixturecall 202-555-0100', 'City Councilor', 'Fixtureville'),
  filer('F7', 'Ned Fixtureother', 'N/A', 'Fixtureville'),
];

type Calls = { windows: StateWindow[]; summaries: number };

function fixtureEntry(
  filers: readonly StateFiler[],
  options: { withSummaries?: boolean; dropped?: AdapterReport['rowsDropped'] } = {},
): { entry: StateAdapterEntry; calls: Calls } {
  const calls: Calls = { windows: [], summaries: 0 };
  const entry: StateAdapterEntry = {
    id: 'zz-fixture',
    state: 'ZZ',
    profile: FIXTURE_PROFILE,
    create: () => ({
      id: 'zz-fixture',
      state: 'ZZ',
      filers: () => listOf(filers),
      contributions: (_ctx, window) => {
        calls.windows.push(window);
        return listOf([
          {
            filerId: window.filerIds[0] ?? '',
            reportId: 'R1',
            date: '2024-02-01',
            amountCents: 1000,
            contributorClass: 'org',
            organisationName: 'Fixture Works',
            industryKey: null,
            contributorsCapped: null,
          },
        ]);
      },
      ...(options.withSummaries === true
        ? {
            summaries: () => {
              calls.summaries += 1;
              return listOf([]);
            },
          }
        : {}),
      report: () => ({
        datasets: {},
        rowsRead: 3,
        requests: 2,
        duplicatesRemoved: 0,
        rowsDropped: options.dropped ?? [{ reason: 'malformed_line', count: 1 }],
        categoryCents: { rule: 0, model: 0, none: 0 },
      }),
    }),
  };
  return { entry, calls };
}

describe('withUnifiedLocal', () => {
  it("lists the adapter's state filers unchanged and its local campaigns placed", async () => {
    const { entry } = fixtureEntry(OWN_FILERS);
    const wrapped = withUnifiedLocal(entry, MA, ALIASES);
    const adapter = wrapped.create(unclassifiedStateClassifier());
    const listed = await collect(adapter.filers(CTX));
    expect(listed.map((f) => f.filerId)).toEqual(['F1', 'F2', 'F3', 'F4', 'F5', 'F7']);
    expect(listed[0]).toBe(OWN_FILERS[0]);
    expect(listed[1]).toBe(OWN_FILERS[1]);
    expect(listed[2]).toBe(OWN_FILERS[2]);
    // A campaign the state files under no covered office passes as the adapter listed it.
    expect(listed[5]).toBe(OWN_FILERS[6]);
    expect(listed[3]).toEqual({
      ...OWN_FILERS[3],
      district: 'Ward 2',
      jurisdictionText: 'Fixtureville',
    });
    expect(listed[4]).toEqual({ ...OWN_FILERS[4], district: null, jurisdictionText: 'Fixturesex' });
    expect(wrapped.profile.localOfficeOf?.('Mayoral', 'Fixtureville')?.officeTypeId).toBe('mayor');
    // The original entry is untouched.
    expect('localOfficeOf' in entry.profile).toBe(false);
  });

  it('drops a local campaign holding contact data and counts it with the adapter drops (D-084)', async () => {
    const { entry } = fixtureEntry(OWN_FILERS);
    const adapter = withUnifiedLocal(entry, MA, ALIASES).create(unclassifiedStateClassifier());
    const listed = await collect(adapter.filers(CTX));
    for (const listedFiler of listed) {
      expect(filerHoldsContactData(listedFiler)).toBe(false);
    }
    expect(adapter.report().rowsDropped).toEqual([
      { reason: 'local_filer_personal_data', count: 1 },
      { reason: 'malformed_line', count: 1 },
    ]);
    expect(adapter.report().requests).toBe(2);
  });

  it("merges a reader's local filers after the adapter's, once per filer id", async () => {
    const { entry } = fixtureEntry(OWN_FILERS.slice(0, 2));
    const source: LocalFilerSource = () =>
      listOf([
        filer('F1', 'Hal Fixturehouse', 'Sheriff', null, { jurisdictionText: 'Fixturesex' }),
        filer('L1', 'Rae Fixtureclerk', 'Register of Deeds', null, {
          jurisdictionText: 'Fixturesex',
        }),
        filer('L2', 'Lou Fixturepark', 'Fixture Park Steward', null, {
          jurisdictionText: 'Fixtureville',
        }),
        filer('L3', 'Kim Fixturemail', 'Sheriff', null, {
          jurisdictionText: 'Fixturesex',
          district: 'kim@example.test',
        }),
        filer('L4', 'Ada Fixtureboard', 'School Board', '12 Fixture St', {
          jurisdictionText: 'Fixtureville',
        }),
        filer('L1', 'Rae Fixtureclerk', 'Register of Deeds', null, {
          jurisdictionText: 'Fixturesex',
        }),
      ]);
    const spec: UnifiedLocalSpec = { ...VA, adapterListsLocal: false };
    const adapter = withUnifiedLocal(entry, spec, ALIASES, source).create(
      unclassifiedStateClassifier(),
    );
    const listed = await collect(adapter.filers(CTX));
    expect(listed.map((f) => f.filerId)).toEqual(['F1', 'F2', 'L1']);
    expect(listed[2]?.officeText).toBe('Register of Deeds');
    expect(adapter.report().rowsDropped).toEqual([
      { reason: 'local_filer_listed_twice', count: 2 },
      { reason: 'local_filer_personal_data', count: 2 },
      { reason: 'local_filer_uncovered', count: 1 },
      { reason: 'malformed_line', count: 1 },
    ]);
  });

  it("leaves every read but the filer list to the adapter, and offers only the adapter's own", async () => {
    const { entry, calls } = fixtureEntry(OWN_FILERS, { withSummaries: true });
    const adapter = withUnifiedLocal(entry, MA, ALIASES).create(unclassifiedStateClassifier());
    const window: StateWindow = {
      rule: 'two_year_dated',
      cycle: 2024,
      from: '2023-01-01',
      to: '2024-12-31',
      chamber: null,
      filerIds: ['F4', 'F5'],
    };
    const rows = await collect(adapter.contributions(CTX, window));
    expect(rows.map((row) => row.filerId)).toEqual(['F4']);
    expect(calls.windows).toEqual([window]);
    expect('summaries' in adapter).toBe(true);
    await collect(adapter.summaries?.(CTX, window) ?? listOf([]));
    expect(calls.summaries).toBe(1);
    expect('spending' in adapter).toBe(false);
    expect('expenditures' in adapter).toBe(false);
    expect('expenditureTotals' in adapter).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------
// Reconciliation

const FIXTUREVILLE = 'tiger:place:9912345';
const FIXTURESEX = 'tiger:county:99001';
const JURISDICTIONS = [
  { source_key: FIXTUREVILLE, name: 'City of Fixtureville', kind: 'city' },
  { source_key: FIXTURESEX, name: 'Fixturesex County', kind: 'county' },
  // A city and a county of one name: a city office naming it bare resolves to neither.
  { source_key: 'tiger:place:9900007', name: 'City of Fixturebay', kind: 'city' },
  { source_key: 'tiger:county:99007', name: 'Fixturebay County', kind: 'county' },
];

function localPerson(
  key: string,
  first: string,
  last: string,
  officeTypeId: string,
  jurisdictionKey: string,
  localDistrict: string | null = null,
): StatePerson {
  return {
    personKey: key,
    role: 'officeholder',
    name: `${first} ${last}`,
    firstName: first,
    lastName: last,
    officeKey: `zz-${officeTypeId}`,
    chamber: null,
    officeTypeId,
    district: null,
    raceKey: null,
    electionKey: null,
    electionYear: null,
    jurisdictionKey,
    localDistrict,
  };
}

describe('local filer reconciliation', () => {
  it('links a placed local campaign to the holder of its office, jurisdiction and seat', async () => {
    const { entry } = fixtureEntry(OWN_FILERS);
    const wrapped = withUnifiedLocal(entry, MA, ALIASES);
    const filers = await collect(wrapped.create(unclassifiedStateClassifier()).filers(CTX));
    const sheriff = localPerson(
      'roster:zz-sheriff:sam',
      'Sam',
      'Fixturesheriff',
      'sheriff',
      FIXTURESEX,
    );
    const mayor = localPerson('roster:zz-mayor:mia', 'Mia', 'Fixturemayor', 'mayor', FIXTUREVILLE);
    // The same name holding the city's council seat is not the mayor's campaign.
    const council = localPerson(
      'roster:zz-council:mia',
      'Mia',
      'Fixturemayor',
      'city-council',
      FIXTUREVILLE,
    );
    const propose = (persons: readonly StatePerson[]) =>
      proposeLinks({
        persons,
        filers,
        profile: wrapped.profile,
        rule: 'two_year_dated',
        pairs: new Set(),
        today: '2026-03-01',
        jurisdictions: JURISDICTIONS,
      });
    const { proposals, noFiler } = propose([sheriff, mayor]);
    expect(
      proposals
        .filter((p) => p.outcome === 'proposed')
        .map((p) => [p.personKey, p.filerId, p.tier])
        .sort(),
    ).toEqual([
      [mayor.personKey, 'F4', 'jurisdiction_office_full_name'],
      [sheriff.personKey, 'F5', 'jurisdiction_office_full_name'],
    ]);
    expect(noFiler).toEqual([]);
    expect(propose([council]).proposals.filter((p) => p.outcome === 'proposed')).toEqual([]);
  });

  it('counts the filers by how the run reads them', () => {
    const profile = { ...FIXTURE_PROFILE, localOfficeOf: unifiedLocalOfficeOf(MA, ALIASES) };
    const filers = [
      filer('F1', 'Hal Fixturehouse', 'House', '7'),
      filer('F2', 'Gail Fixturegov', 'Governor', null),
      filer('F3', 'Fixture Committee', null, null),
      placeLocalFiler(filer('F4', 'Mia Fixturemayor', 'Mayoral', 'Fixtureville'), 'district'),
      placeLocalFiler(filer('F5', 'Sam Fixturesheriff', 'Sheriff', 'Fixturesex'), 'district'),
      placeLocalFiler(filer('F6', 'Al Fixturebay', 'Mayoral', 'Fixturebay'), 'district'),
      placeLocalFiler(filer('F7', 'Bo Fixtureelse', 'Mayoral', 'Elsewhere'), 'district'),
    ];
    expect(reconcileLocalFilers({ filers, profile, jurisdictions: JURISDICTIONS })).toEqual({
      legislature: 1,
      statewide: 1,
      localPlaced: 2,
      localUnplaced: 1,
      localAmbiguous: 1,
      other: 1,
      localByOfficeType: { mayor: 3, sheriff: 1 },
    });
  });

  it('places nothing without localOfficeOf', () => {
    const filers = [
      placeLocalFiler(filer('F4', 'Mia Fixturemayor', 'Mayoral', 'Fixtureville'), 'district'),
    ];
    expect(
      reconcileLocalFilers({ filers, profile: FIXTURE_PROFILE, jurisdictions: JURISDICTIONS }),
    ).toMatchObject({ localPlaced: 0, other: 1 });
  });
});

// ---------------------------------------------------------------------------------------------
// The registry and the scope entries

describe('the registry with the layer', () => {
  it('reports each state of the layer over the registered adapters', () => {
    const status = Object.fromEntries(
      unifiedLocalStatus(STATE_ADAPTERS).map((row) => [row.state, row.status]),
    );
    expect(Object.keys(status)).toEqual([...UNIFIED_LOCAL_STATES]);
    expect(status).toMatchObject({ CA: 'deferred', TX: 'deferred' });
    for (const state of ['MA', 'MN', 'NC', 'NY', 'VA', 'LA']) {
      const entry = STATE_ADAPTERS.find(
        (candidate) => candidate.state === state && candidate.scope === undefined,
      );
      expect(status[state]).toBe(entry === undefined ? 'no_adapter' : 'adapter_lists_no_local');
    }
    for (const state of ['FL', 'CO', 'OR']) {
      const registered = STATE_ADAPTERS.some((candidate) => candidate.state === state);
      expect(status[state]).toBe(registered ? 'adapter_lists_no_local' : 'no_adapter');
    }
  });

  it('changes no entry while no adapter or reader lists local campaigns', () => {
    const adapters = unifiedLocalAdapters(STATE_ADAPTERS, ALIASES);
    expect(adapters).toHaveLength(STATE_ADAPTERS.length);
    adapters.forEach((entry, i) => {
      expect(entry).toBe(STATE_ADAPTERS[i]);
    });
  });

  it("wraps only the state given a reader, and never a local scope's entry or a deferred state", () => {
    const source: LocalFilerSource = () => listOf([]);
    const sources = { MA: source, CA: source, TX: source };
    const adapters = unifiedLocalAdapters(STATE_ADAPTERS, ALIASES, { sources });
    const changed = adapters.filter((entry, i) => entry !== STATE_ADAPTERS[i]);
    const maRegistered = STATE_ADAPTERS.some((e) => e.state === 'MA' && e.scope === undefined);
    expect(changed.map((entry) => entry.id)).toEqual(maRegistered ? ['ma-ocpf'] : []);
    for (const entry of changed) {
      expect('localOfficeOf' in entry.profile).toBe(true);
    }
  });

  it('wraps a state whose adapter lists its local campaigns itself', () => {
    const { entry } = fixtureEntry(OWN_FILERS);
    const zz = { ...entry, state: 'MA' };
    const listsLocal = UNIFIED_LOCAL_SPECS.map((spec) =>
      spec.state === 'MA' ? { ...spec, adapterListsLocal: true } : spec,
    );
    const [wrapped] = unifiedLocalAdapters([zz], ALIASES, { specs: listsLocal });
    expect(wrapped).not.toBe(zz);
    expect(wrapped !== undefined && 'localOfficeOf' in wrapped.profile).toBe(true);
    expect(unifiedLocalAdapters([zz], ALIASES)[0]).toBe(zz);
  });

  it('a state scope entry covers the local offices of every jurisdiction, unless it lists its own', () => {
    const base: StateScopeEntry = {
      scope: 'MA',
      topic_lines_live: false,
      window_rule: 'two_year_dated',
      topics_matched_on: null,
      official_hosts: ['www.fixture.test'],
      totals_as_filed: false,
      state_site_url: 'https://www.fixture.test/',
      statewide: true,
    };
    expect(unifiedLocalScopeEntry(base)).toEqual({ ...base, local: { jurisdictions: 'all' } });
    const listed: StateScopeEntry = { ...base, local: { jurisdictions: ['census:1'] } };
    expect(unifiedLocalScopeEntry(listed)).toBe(listed);
  });
});

describe('personal data (D-084)', () => {
  it('reads an address, a phone or an email in any filer text as contact data', () => {
    expect(filerHoldsContactData(filer('X', 'Fixture Name', 'Sheriff', null))).toBe(false);
    expect(filerHoldsContactData(filer('X', 'Fixture Name', 'Sheriff', '12 Fixture St'))).toBe(
      true,
    );
    expect(
      filerHoldsContactData(
        filer('X', 'Fixture Name', 'Sheriff', null, { jurisdictionText: 'x@example.test' }),
      ),
    ).toBe(true);
    expect(filerHoldsContactData(filer('X', 'Fixture 202-555-0100', 'Sheriff', null))).toBe(true);
    expect(looksPersonal('Fixturesex County')).toBe(false);
  });
});
