import { describe, expect, it, vi } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  LIBRARY_DISTRICT_BOARDS,
  SOURCE_IDS,
  classifyLibraryGovernance,
  computeLibraryPetitionThreshold,
  loadLibraryDistrictTargets,
  parseLibraryDistrictBoardHtml,
  parseLibraryElectionNotice,
  readLibraryDistrictBoards,
} from './library-districts.ts';

describe('library-districts (CR-25)', () => {
  it('exports SOURCE_IDS and classifies governance FIRST without inferring elected from template/tax', () => {
    expect(SOURCE_IDS).toEqual(['library-district-boards']);
    expect(LIBRARY_DISTRICT_BOARDS.key).toBe('library-district-boards');

    expect(
      classifyLibraryGovernance({
        governanceText: 'Public library district election with trustees elected by the voters',
      }),
    ).toMatchObject({ governance: 'elected_district', emitActiveRows: true });

    expect(
      classifyLibraryGovernance({
        governanceText: 'Board of trustees appointed by the mayor and city council',
      }),
    ).toMatchObject({ governance: 'appointed_board', emitActiveRows: false });

    expect(
      classifyLibraryGovernance({
        governanceText: 'School district public library governed under school-linked board',
      }),
    ).toMatchObject({ governance: 'school_linked', emitActiveRows: false });

    expect(
      classifyLibraryGovernance({
        governanceText: 'Contractual library service agreement with neighboring city library',
      }),
    ).toMatchObject({ governance: 'contractual_service', emitActiveRows: false });

    expect(
      classifyLibraryGovernance({
        governanceText: 'Property tax levy code 52 static roster template',
      }),
    ).toMatchObject({ governance: 'method_unknown', emitActiveRows: false });
  });

  it('stops strictly at the next board heading (Orland Hills before Tinley Park) and strips chrome/mailto', () => {
    const html = `
      <html>
        <body>
          <nav><a href="/home">Home</a></nav>
          <main>
            <h2>Orland Hills Public Library District Board of Trustees</h2>
            <ul>
              <li>Alice Rivera - President <a href="mailto:board@example.test">board@example.test</a></li>
              <li>Devon Carter - Vice President</li>
              <li>Jordan Patel - Treasurer</li>
              <li>Morgan Ellis - Secretary</li>
              <li>Taylor Brooks - Trustee</li>
              <li>Casey Quinn - Trustee</li>
              <li>Skyler Monroe - Trustee</li>
            </ul>
            <h2>Tinley Park Public Library Board of Trustees</h2>
            <ul>
              <li>Robin Parker - President</li>
              <li>Alex Mercer - Vice President</li>
            </ul>
          </main>
          <footer>Village of Orland Hills</footer>
          <script>const x = 1;</script>
        </body>
      </html>
    `;

    const parsed = parseLibraryDistrictBoardHtml(
      html,
      {
        state: 'IL',
        unitName: 'Orland Hills Public Library District',
        county: 'Cook',
        url: 'https://orlandhills.org/government/commissions-and-committees-mainmenu-33',
        governanceText: 'Elected public library district board of trustees',
        sectionHeading: 'Orland Hills Public Library District',
      },
      '2026-12-30',
    );

    expect(parsed.members).toHaveLength(7);
    expect(parsed.members.some((m) => m.name === 'Robin Parker' || m.name === 'Alex Mercer')).toBe(
      false,
    );
    expect(JSON.stringify(parsed)).not.toContain('example.test');
    expect(parsed.rows).toHaveLength(7);
  });

  it('applies host-library override binding (Golden Prairie hosted on Bloomington site)', () => {
    const html = `
      <html>
        <body>
          <main>
            <h1>Golden Prairie Public Library District Board</h1>
            <ul>
              <li>Alice Rivera, President, Term expires 2027</li>
              <li>Devon Carter, Vice President, Term expires 2029</li>
              <li>Jordan Patel, Treasurer, Term expires 2027</li>
              <li>Morgan Ellis, Secretary, Term expires 2029</li>
              <li>Taylor Brooks, Trustee, Term expires 2031</li>
              <li>Casey Quinn, Trustee, Term expires 2027</li>
              <li>Skyler Monroe, Trustee, Term expires 2031</li>
            </ul>
          </main>
        </body>
      </html>
    `;

    const parsed = parseLibraryDistrictBoardHtml(
      html,
      {
        state: 'IL',
        unitName: 'Bloomington Public Library',
        county: 'McLean',
        url: 'https://www.bloomingtonlibrary.org/gppld-board',
        governanceText: 'Elected public library district trustees',
        hostLibraryOverride: {
          hostName: 'Bloomington Public Library',
          targetUnitName: 'Golden Prairie Public Library District',
        },
        explicitBodySize: 7,
      },
      '2026-12-30',
    );

    expect(parsed.boundUnitName).toBe('Golden Prairie Public Library District');
    expect(parsed.rows).toHaveLength(7);
    expect(parsed.rows.every((r) => r.unit.name === 'Golden Prairie Public Library District')).toBe(
      true,
    );
  });

  it('excludes nonvoting treasurers (Stevens Memorial) and deduplicates officers within same board (Atwood-Hammond & Northern Onondaga)', () => {
    // Stevens Memorial + Atwood-Hammond deduplication
    const stevensHtml = `
      <html><body><main>
        <h2>Board of Trustees</h2>
        <ul>
          <li>Alice Rivera - President</li>
          <li>Devon Carter - Treasurer</li>
          <li>Devon Carter - Trustee</li>
          <li>Jordan Patel - Trustee</li>
          <li>Morgan Ellis - Trustee</li>
          <li>Taylor Brooks - Trustee</li>
          <li>Casey Quinn - Trustee</li>
          <li>Skyler Monroe - Non-voting Treasurer</li>
          <li>Robin Parker - Library Director</li>
        </ul>
      </main></body></html>
    `;
    const parsedStevens = parseLibraryDistrictBoardHtml(
      stevensHtml,
      {
        state: 'IL',
        unitName: 'Atwood-Hammond Public Library District',
        county: 'Piatt',
        url: 'https://example.test/trustees',
        governanceText: 'Elected public library district board of trustees',
      },
      '2026-12-30',
    );
    expect(parsedStevens.members).toHaveLength(6);
    expect(parsedStevens.excludedNonvotingCount).toBe(2);
    expect(parsedStevens.deduplicatedCount).toBe(1);

    // Northern Onondaga: 12 trustees across Brewerton (4), Cicero (4), North Syracuse (4),
    // 3 officers repeated + 1 external treasurer excluded.
    const noplHtml = `
      <html><body><main>
        <h1>Meet the Board</h1>
        <h3>Officers</h3>
        <ul>
          <li>Alice Rivera - President</li>
          <li>Devon Carter - Vice President</li>
          <li>Jordan Patel - Secretary</li>
          <li>External Person - External Treasurer</li>
        </ul>
        <h3>Brewerton</h3>
        <ul>
          <li>Alice Rivera - Trustee</li>
          <li>Morgan Ellis - Trustee</li>
          <li>Taylor Brooks - Trustee</li>
          <li>Casey Quinn - Trustee</li>
        </ul>
        <h3>Cicero</h3>
        <ul>
          <li>Devon Carter - Trustee</li>
          <li>Skyler Monroe - Trustee</li>
          <li>Robin Parker - Trustee</li>
          <li>Alex Mercer - Trustee</li>
        </ul>
        <h3>North Syracuse</h3>
        <ul>
          <li>Jordan Patel - Trustee</li>
          <li>Drew Harper - Trustee</li>
          <li>Jamie Reed - Trustee</li>
          <li>Avery Lane - Trustee</li>
        </ul>
      </main></body></html>
    `;
    const nopl = parseLibraryDistrictBoardHtml(
      noplHtml,
      {
        state: 'NY',
        unitName: 'Northern Onondaga Public Library',
        county: 'Onondaga',
        url: 'https://www.nopl.org/about-nopl/meet-the-board/',
        governanceText: 'Elected public library district board of trustees',
        explicitBodySize: 12,
      },
      '2026-12-30',
    );
    expect(nopl.members).toHaveLength(12);
    expect(nopl.excludedNonvotingCount).toBe(1);
    expect(nopl.deduplicatedCount).toBe(3);
    expect(nopl.rows).toHaveLength(12);
  });

  it('preserves non-sequential positions (North Douglas), expiration months (Josephine), appointment-then-election history (Boundary), untitled cards (Hood River), and dated vacancies (Camp Point)', () => {
    // North Douglas: Position 1, 3, 5, 2, 4
    const ndHtml = `<html><body><main>
      <div class="trustee-card"><span class="name">Alice Rivera</span> Position 1</div>
      <div class="trustee-card"><span class="name">Devon Carter</span> Position 3</div>
      <div class="trustee-card"><span class="name">Jordan Patel</span> Position 5</div>
      <div class="trustee-card"><span class="name">Morgan Ellis</span> Position 2</div>
      <div class="trustee-card"><span class="name">Taylor Brooks</span> Position 4</div>
    </main></body></html>`;
    const nd = parseLibraryDistrictBoardHtml(
      ndHtml,
      {
        state: 'OR',
        unitName: 'North Douglas Library District',
        county: 'Douglas',
        url: 'https://www.ndld.org/board',
        governanceText: 'Elected public library district board of directors',
      },
      '2026-12-30',
    );
    expect(nd.members.map((m) => m.seat)).toEqual([
      'Position 1',
      'Position 3',
      'Position 5',
      'Position 2',
      'Position 4',
    ]);

    // Josephine expiration months + Boundary County history + Hood River untitled 5th card + Camp Point vacancy
    const mixedHtml = `<html><body><main>
      <div class="trustee-card"><span class="name">Alice Rivera</span><span class="role">President</span> Position 1 Term expires June 2027</div>
      <div class="trustee-card"><span class="name">Devon Carter</span><span class="role">Vice President</span> Position 2 Appointed 2022, Elected 2024, Term expires December 2028</div>
      <div class="trustee-card"><span class="name">Jordan Patel</span> Position 5 Term expires June 2029</div>
      <div class="trustee-card">Position 4: Vacant</div>
    </main></body></html>`;
    const mixed = parseLibraryDistrictBoardHtml(
      mixedHtml,
      {
        state: 'OR',
        unitName: 'Josephine Community Library District',
        county: 'Josephine',
        url: 'https://josephinelibrary.org/board',
        governanceText: 'Elected public library district board of directors',
        asOf: '2026-12-30',
      },
      '2026-12-30',
    );
    expect(mixed.members[0]?.termEnd).toBe('2027-06');
    expect(mixed.members[1]).toMatchObject({
      firstServiceDate: '2022',
      termStart: '2024',
      termEnd: '2028-12',
      appointmentThenElectionHistory: true,
    });
    // Untitled card does NOT invent an officer title.
    expect(mixed.members[2]?.role).toBeNull();
    // Explicit vacancy kept separate with check date.
    expect(mixed.vacancies).toHaveLength(1);
    expect(mixed.vacancies[0]).toMatchObject({
      seat: 'Position 4',
      asOf: '2026-12-30',
    });
    const vacRow = mixed.rows.find((r) => r.vacant === true);
    expect(vacRow?.holder).toBeNull();
    expect(vacRow?.seat).toBe('Position 4');
  });

  it('parses Golden Prairie 2027 election packet and Northern Onondaga budget/trustee vote notice separately', () => {
    const gp = parseLibraryElectionNotice({
      districtName: 'Golden Prairie Public Library District',
      text: "2027 Consolidated Election Packet: There are three full six-year terms and one partial four-year remainder on the April 6, 2027 election ballot. The secretary's designee receives nomination papers November 16-23, 2026. Terms start May 17, 2027.",
      lastElectionVotes: 1400,
    });
    expect(gp.electionDate).toBe('2027-04-06');
    expect(gp.filingWindowStart).toBe('2026-11-16');
    expect(gp.filingWindowEnd).toBe('2026-11-23');
    expect(gp.filingReceivingAuthority?.toLowerCase()).toContain('secretary');
    expect(gp.termStartDate).toBe('2027-05-17');
    expect(gp.slotGroups).toEqual([
      { count: 3, termYears: 6, isPartialRemainder: false },
      { count: 1, termYears: 4, isPartialRemainder: true },
    ]);
    expect(gp.petitionThreshold).toBe(28);
    expect(computeLibraryPetitionThreshold(5000)).toBe(50);

    const nopl = parseLibraryElectionNotice({
      districtName: 'Northern Onondaga Public Library',
      text: 'The 2027 library budget passed in the October 7, 2026 vote. There are 2 reported openings across Cicero and North Syracuse for 2027.',
    });
    expect(nopl.budgetYear).toBe(2027);
    expect(nopl.electionDate).toBe('2026-10-07');
    expect(nopl.reportedOpenings).toBe(2);
    expect(nopl.presentVacancies).toBe(0);
  });

  it('loads verified targets for ID, IL, NY, and OR and fails instead of returning ok on empty targets', async () => {
    for (const st of ['ID', 'IL', 'NY', 'OR'] as const) {
      const targets = loadLibraryDistrictTargets(st);
      expect(targets.length, st).toBeGreaterThan(0);
      expect(targets.every((t) => t.state === st && t.url.startsWith('https://'))).toBe(true);
    }

    const warn = vi.fn();
    const ctx = {
      today: '2026-12-30',
      log: { info: vi.fn(), warn, error: vi.fn() },
    } as unknown as RunContext;
    const res = await readLibraryDistrictBoards(ctx, 'IL');
    expect(res).toEqual({ kind: 'failed', directory: LIBRARY_DISTRICT_BOARDS.key });
    expect(warn).toHaveBeenCalledWith('roster.empty_targets', {
      directory: LIBRARY_DISTRICT_BOARDS.key,
      state: 'IL',
    });
  });
});
