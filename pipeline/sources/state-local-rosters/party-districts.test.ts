import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  NY_NJ_PARTY_DISTRICTS,
  SOURCE_IDS,
  parseAggregateCommitteeCount,
  parseChenangoDemsHtml,
  parseNewCastleTableHtml,
  parseNorthCastleMapLabels,
  parseOssiningDistrictLeadersHtml,
  parsePelhamCommitteeHtml,
  parseSaratogaDemsHtml,
  parseWarrenNjGopHtml,
  parseWayneGopTownHtml,
  partyDistrictGroupKey,
  readNyNjPartyDistricts,
  reconcilePartyDistrictTransitions,
} from './party-districts.ts';

describe('party-districts (CR-27)', () => {
  it('exports SOURCE_IDS and enforces exact representation group keys without conflating localities or inventing ED 1', () => {
    expect(SOURCE_IDS).toEqual(['ny-nj-party-districts']);
    expect(NY_NJ_PARTY_DISTRICTS.key).toBe('ny-nj-party-districts');

    const singleTown = partyDistrictGroupKey({
      state: 'NY',
      county: 'Chenango',
      party: 'democratic',
      municipality: 'Afton',
      electionDistrict: null,
      cycle: '2026',
    });
    expect(singleTown).toContain('|no-ed|');
    expect(singleTown).not.toContain('ed-1');

    const norwichCity = partyDistrictGroupKey({
      state: 'NY',
      county: 'Chenango',
      party: 'democratic',
      municipality: 'Norwich City',
      electionDistrict: 'Ward 1',
      cycle: '2026',
      representationTrack: 'city-ward',
    });
    const norwichTown = partyDistrictGroupKey({
      state: 'NY',
      county: 'Chenango',
      party: 'democratic',
      municipality: 'Norwich Town',
      electionDistrict: 'ED 1',
      cycle: '2026',
      representationTrack: 'town-ed',
    });
    expect(norwichCity).not.toBe(norwichTown);

    const newCastle = partyDistrictGroupKey({
      state: 'NY',
      county: 'Westchester',
      party: 'democratic',
      municipality: 'New Castle',
      electionDistrict: 'ED 1',
      cycle: '2026',
    });
    const northCastle = partyDistrictGroupKey({
      state: 'NY',
      county: 'Westchester',
      party: 'democratic',
      municipality: 'North Castle',
      electionDistrict: 'ED 1',
      cycle: '2026',
    });
    expect(newCastle).not.toBe(northCastle);

    const pelhamTown = partyDistrictGroupKey({
      state: 'NY',
      county: 'Westchester',
      party: 'democratic',
      municipality: 'Pelham',
      subLocality: null,
      electionDistrict: 'ED 1',
      cycle: '2026',
    });
    const pelhamVillage = partyDistrictGroupKey({
      state: 'NY',
      county: 'Westchester',
      party: 'democratic',
      municipality: 'Pelham',
      subLocality: 'Village of Pelham',
      electionDistrict: 'ED 1',
      cycle: '2026',
    });
    expect(pelhamTown).not.toBe(pelhamVillage);
  });

  it('parses Wayne NY GOP town pages: Macedon dual role without double count, Savannah no-active-committee, and single open token capacity unresolved', () => {
    const macedonHtml = `<html><body>
      <p>Members simultaneously serve on both the county and town Republican committees.</p>
      <h3>ED 1</h3>
      <p>Alice Rivera<br/>Devon Carter</p>
      <h3>ED 2</h3>
      <p>Vacant</p>
      <h3>Judicial Delegates</h3>
      <p>Jordan Patel</p>
    </body></html>`;

    const macedon = parseWayneGopTownHtml(macedonHtml, {
      state: 'NY',
      county: 'Wayne',
      party: 'republican',
      municipality: 'Macedon',
      cycle: '2026',
      sourceUrl: 'https://www.macedonrepublicans.org/',
      readOn: '2026-12-30',
    });

    expect(macedon.committeeStatus).toBe('active');
    expect(macedon.dualCountyTownRole).toBe(true);
    expect(macedon.namedCount).toBe(2);
    expect(macedon.explicitOpenCount).toBe(1);
    const openEd2 = macedon.entries.find((e) => e.electionDistrict === 'ED 2');
    expect(openEd2?.slotState).toBe('explicit_open');
    expect(openEd2?.remainingCapacityUnresolved).toBe(true);
    // Delegate excluded.
    expect(macedon.entries.map((e) => e.holder?.full)).not.toContain('Jordan Patel');

    const savannahHtml = `<html><body>
      <h1>Savannah Republican Committee</h1>
      <p>The Town of Savannah currently has no active committee.</p>
    </body></html>`;
    const savannah = parseWayneGopTownHtml(savannahHtml, {
      state: 'NY',
      county: 'Wayne',
      party: 'republican',
      municipality: 'Savannah',
      cycle: '2026',
      sourceUrl: 'https://www.waynecountynygop.org/town-committees/savannah',
      readOn: '2026-12-30',
    });
    expect(savannah.committeeStatus).toBe('no_active_committee');
    expect(savannah.entries).toHaveLength(0);
    expect(savannah.explicitOpenCount).toBe(0);
  });

  it('parses Chenango NY Dems: <br> split, numeric vacancy expansion, Norwich city wards vs town EDs, null ED for single-town rows, footer year ignored', () => {
    const html = `<html><body>
      <h2>County Representatives</h2>
      <p>
        Afton: Alice Rivera, Vacant<br/>
        Norwich City Ward 1: Devon Carter, Jordan Patel<br/>
        Norwich Town District 1: Vacant (2)<br/>
        Oxford District 2: Morgan Ellis, Taylor Brooks
      </p>
      <footer>© 2026 Chenango County Democratic Committee</footer>
    </body></html>`;

    const parsed = parseChenangoDemsHtml(html, {
      state: 'NY',
      county: 'Chenango',
      party: 'democratic',
      cycle: '2026',
      sourceUrl: 'https://chenangoconydems.com/about.html',
      readOn: '2026-12-30',
    });

    expect(parsed.namedCount).toBe(5);
    expect(parsed.explicitOpenCount).toBe(3);
    expect(parsed.footerYearIgnored).toBe(true);
    expect(parsed.rosterAsOf).toBeNull();

    const aftonEntries = parsed.entries.filter((e) => e.municipality === 'Afton');
    expect(aftonEntries).toHaveLength(2);
    expect(aftonEntries.every((e) => e.electionDistrict === null)).toBe(true);

    const norwichCity = parsed.entries.filter((e) => e.municipality === 'Norwich City');
    const norwichTown = parsed.entries.filter((e) => e.municipality === 'Norwich Town');
    expect(norwichCity).toHaveLength(2);
    expect(norwichCity[0]?.electionDistrict).toBe('Ward 1');
    expect(norwichTown).toHaveLength(2);
    expect(
      norwichTown.every((e) => e.slotState === 'explicit_open' && e.electionDistrict === 'ED 1'),
    ).toBe(true);
  });

  it('parses Westchester NY Dems across North Castle, New Castle, Ossining, and Pelham with all guards intact', () => {
    // 1. North Castle map labels + 5 explicit openings.
    const ncHtml = `<html><body>
      <p>There are currently 5 openings on the North Castle Democratic Committee.</p>
      <div aria-label="District 1: Alice Rivera; Devon Carter"></div>
      <div aria-label="District 2: Jordan Patel; Morgan Ellis"></div>
    </body></html>`;
    const nc = parseNorthCastleMapLabels(ncHtml, {
      state: 'NY',
      county: 'Westchester',
      party: 'democratic',
      municipality: 'North Castle',
      cycle: '2026',
      sourceUrl: 'https://northcastledems.com/committee',
      readOn: '2026-12-30',
    });
    expect(nc.namedCount).toBe(4);
    expect(nc.declaredOpenings).toBe(5);
    expect(nc.explicitOpenCount).toBe(5);

    // 2. New Castle table: leaders column ONLY (exclude polling location column!), missing 2nd slot = unknown_blank.
    const newCastleHtml = `<html><body>
      <table>
        <tr><th>District</th><th>District Leaders</th><th>Polling Location</th></tr>
        <tr><td>ED 1</td><td>Alice Rivera<br/>Devon Carter</td><td>Robert Bell School</td></tr>
        <tr><td>ED 2</td><td>Jordan Patel</td><td>Chappaqua Library</td></tr>
      </table>
    </body></html>`;
    const newCastle = parseNewCastleTableHtml(newCastleHtml, {
      state: 'NY',
      county: 'Westchester',
      party: 'democratic',
      municipality: 'New Castle',
      cycle: '2026',
      sourceUrl: 'https://newcastledems.com/election_districts.html',
      readOn: '2026-12-30',
    });
    expect(newCastle.namedCount).toBe(3);
    expect(newCastle.unknownBlankCount).toBe(1);
    expect(newCastle.entries.map((e) => e.holder?.full)).not.toContain('Robert Bell School');
    expect(newCastle.entries.map((e) => e.holder?.full)).not.toContain('Chappaqua Library');
    const missingSecond = newCastle.entries.find(
      (e) => e.electionDistrict === 'ED 2' && e.rowOrdinal === 2,
    );
    expect(missingSecond?.slotState).toBe('unknown_blank');

    // 3. Ossining strict 1..30 district range (rejects 2026 links) + blanks preserved as unknown_blank.
    const ossiningHtml = `<html><body>
      <table>
        <tr><th>District</th><th>Leader 1</th><th>Leader 2</th></tr>
        <tr><td>1</td><td>Taylor Brooks</td><td>&nbsp;</td></tr>
        <tr><td>30</td><td>Casey Quinn</td><td>Riley Morgan</td></tr>
        <tr><td>2026</td><td>General Election</td><td>Primary Info</td></tr>
      </table>
    </body></html>`;
    const ossining = parseOssiningDistrictLeadersHtml(ossiningHtml, {
      state: 'NY',
      county: 'Westchester',
      party: 'democratic',
      municipality: 'Ossining',
      cycle: '2026',
      sourceUrl: 'https://www.ossiningdems.org/district-leaders',
      readOn: '2026-12-30',
    });
    expect(ossining.namedCount).toBe(3);
    expect(ossining.unknownBlankCount).toBe(1);
    expect(ossining.rejectedOutOfRangeCount).toBe(1);
    expect(ossining.entries.some((e) => e.electionDistrict === 'ED 2026')).toBe(false);

    // 4. Pelham nested village headings separate + vacant officer title != vacant district seat.
    const pelhamHtml = `<html><body>
      <h2>Officers</h2>
      <p>Treasurer: Vacant</p>
      <h2>Village of Pelham</h2>
      <ul><li>ED 1: Avery Chen, Quinn Mercer</li></ul>
      <h2>Pelham Manor</h2>
      <ul><li>ED 5: Rowan Diaz, Skyler Bennett</li></ul>
    </body></html>`;
    const pelham = parsePelhamCommitteeHtml(pelhamHtml, {
      state: 'NY',
      county: 'Westchester',
      party: 'democratic',
      municipality: 'Pelham',
      cycle: '2026',
      sourceUrl: 'https://www.pelhamnydemocrats.org/committee',
      readOn: '2026-12-30',
    });
    expect(pelham.namedCount).toBe(4);
    expect(pelham.vacantOfficerTitles).toEqual(['Treasurer']);
    expect(pelham.entries.some((e) => e.slotState === 'explicit_open')).toBe(false);
    expect(pelham.entries.find((e) => e.electionDistrict === 'ED 1')?.subLocality).toBe(
      'Village of Pelham',
    );
    expect(pelham.entries.find((e) => e.electionDistrict === 'ED 5')?.subLocality).toBe(
      'Pelham Manor',
    );
  });

  it('holds Saratoga indexed-only snapshots pending direct fetch and stores Queens 28B aggregate without phantom seat IDs', () => {
    const saratogaHtml = `<html><body>
      <ul>
        <li>ED 1: Alice Rivera, Open</li>
        <li>ED 4: Devon Carter</li>
      </ul>
    </body></html>`;
    const held = parseSaratogaDemsHtml(saratogaHtml, {
      state: 'NY',
      county: 'Saratoga',
      party: 'democratic',
      municipality: 'Saratoga Springs',
      cycle: '2026',
      sourceUrl: 'https://www.saratogadems.org/our-party/committee-members/',
      readOn: '2026-12-30',
      directFetchFailed: true,
    });
    expect(held.publicationStatus).toBe('held_pending_direct_fetch');
    expect(held.rows).toHaveLength(0);
    expect(held.missingDistrictsTreatedAsVacancies).toBe(false);
    expect(held.namedCount).toBe(2);
    expect(held.explicitOpenCount).toBe(1);

    const queensAgg = parseAggregateCommitteeCount(
      'Queens AD 28B reports 26 occupied of 72 positions in 2026.',
      { committeeLabel: 'Queens 28B County Committee', cycle: '2026', asOf: '2026-12-30' },
    );
    expect(queensAgg).not.toBeNull();
    expect(queensAgg?.occupied).toBe(26);
    expect(queensAgg?.totalPositions).toBe(72);
    expect(queensAgg?.unoccupiedAggregate).toBe(46);
    expect(queensAgg?.phantomSeatIdsCreated).toBe(false);
    expect(queensAgg?.entries).toEqual([]);
  });

  it('parses Warren NJ GOP strictly for Allamuchy and Alpha without projecting to other towns and reconciles NY § 2-120 / § 9-200 transitions', () => {
    const warrenHtml = `<html><body>
      <h1>Warren County Municipalities</h1>
      <h2>Allamuchy</h2>
      <ul>
        <li>District 1: Alice Rivera, Devon Carter</li>
        <li>District 1: Alice Rivera</li>
      </ul>
      <h2>Alpha</h2>
      <ul>
        <li>District 1: Jordan Patel, Vacant</li>
        <li>Interest form: Morgan Ellis application</li>
      </ul>
    </body></html>`;
    const warren = parseWarrenNjGopHtml(warrenHtml, {
      state: 'NJ',
      county: 'Warren',
      party: 'republican',
      cycle: '2026',
      sourceUrl: 'https://www.warrencountygop.com/municipalities',
      readOn: '2026-12-30',
    });
    expect(warren.municipalitiesObserved).toEqual(['Allamuchy', 'Alpha']);
    expect(warren.namedCount).toBe(3); // Alice Rivera deduplicated, Morgan Ellis application excluded!
    expect(warren.explicitOpenCount).toBe(1);
    expect(warren.countyMunicipalEquivalenceHeld).toBe(true);
    expect(warren.doubleCountPrevented).toBe(true);
    expect(warren.statuteCitations).toEqual(['NJ P.L. 2021, c. 108', 'NJ P.L. 2023, c. 124']);

    // Transition joiner test across confirmed group + blank-holding conflict group.
    const confirmedKey = partyDistrictGroupKey({
      state: 'NY',
      county: 'Wayne',
      party: 'republican',
      municipality: 'Macedon',
      electionDistrict: 'ED 1',
      cycle: '2026',
    });
    const blankKey = partyDistrictGroupKey({
      state: 'NY',
      county: 'Westchester',
      party: 'democratic',
      municipality: 'New Castle',
      electionDistrict: 'ED 2',
      cycle: '2026',
    });

    const macedonRecs = parseWayneGopTownHtml('<h3>ED 1</h3><p>Alice Rivera<br/>Devon Carter</p>', {
      state: 'NY',
      county: 'Wayne',
      party: 'republican',
      municipality: 'Macedon',
      cycle: '2026',
      sourceUrl: 'https://www.macedonrepublicans.org/',
      readOn: '2026-12-30',
    }).entries;

    const ncRecs = parseNewCastleTableHtml(
      '<table><tr><th>District</th><th>District Leaders</th><th>Polling</th></tr><tr><td>ED 2</td><td>Jordan Patel</td><td>Town Hall</td></tr></table>',
      {
        state: 'NY',
        county: 'Westchester',
        party: 'democratic',
        municipality: 'New Castle',
        cycle: '2026',
        sourceUrl: 'https://newcastledems.com/election_districts.html',
        readOn: '2026-12-30',
      },
    ).entries;

    const reconciled = reconcilePartyDistrictTransitions({
      statementsOfPositions: [{ groupKey: confirmedKey, positionsCount: 2, filedOn: '2026-02-10' }],
      officialCompilations: [
        {
          groupKey: confirmedKey,
          candidateName: 'Alice Rivera',
          uncontested: true,
          determinationDate: '2026-07-01',
        },
        {
          groupKey: confirmedKey,
          candidateName: 'Devon Carter',
          uncontested: true,
          determinationDate: '2026-07-01',
        },
      ],
      organizationalRoster: [...macedonRecs, ...ncRecs],
    });

    expect(reconciled.civicPartyAffiliationAssigned).toBe(false);
    expect(reconciled.municipalOfficesCreated).toBe(0);
    expect(reconciled.groups.find((g) => g.groupKey === confirmedKey)?.status).toBe('confirmed');
    const blankGroup = reconciled.groups.find((g) => g.groupKey === blankKey);
    expect(blankGroup?.status).toBe('needs_official_confirmation');
    expect(blankGroup?.unknownBlank).toHaveLength(1);
    expect(blankGroup?.explicitOpen).toHaveLength(0);
  });

  it('runs live reader readNyNjPartyDistricts with state filter', async () => {
    const warrenHtml = `<html><body><h2>Allamuchy</h2><ul><li>District 1: Alice Rivera</li></ul></body></html>`;
    const mockCtx = {
      today: '2026-12-30',
      fetcher: {
        stream: async (
          req: { url: string },
          sink: (body: AsyncIterable<Uint8Array>) => Promise<'done' | 'abort'>,
        ) => {
          const payload = new TextEncoder().encode(warrenHtml);
          const chunks: AsyncIterable<Uint8Array> = {
            [Symbol.asyncIterator]() {
              let done = false;
              return {
                next: () => {
                  if (done) return Promise.resolve({ done: true, value: undefined });
                  done = true;
                  return Promise.resolve({ done: false, value: payload });
                },
              };
            },
          };
          await sink(chunks);
          return {
            kind: 'streamed' as const,
            status: 200,
            finalUrl: req.url,
            aborted: false,
            bytes: payload.byteLength,
            headers: new Headers(),
          };
        },
      },
    } as unknown as RunContext;

    const res = await readNyNjPartyDistricts(mockCtx, 'NJ');
    expect(res.kind).toBe('ok');
    if (res.kind === 'ok') {
      expect(res.rows).toHaveLength(1);
      expect(res.rows[0]?.holder?.full).toBe('Alice Rivera');
    }
  });
});
