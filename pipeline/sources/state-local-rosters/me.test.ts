import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  LIMINGTON_BOARDS_URL,
  ME_SHARED_MUNICIPAL_REGIONAL_BOARDS,
  SOURCE_IDS,
  WEST_GARDINER_SCHOOL_URL,
  parseMeSharedMunicipalPageHtml,
  parsePublicFormWrappedBoardCards,
  readMeSharedMunicipalRegionalBoards,
  reconcileMeRegionalSchoolAllocations,
  reconcileSchoolBoardStaleDates,
} from './me.ts';
import { rowCarriesContact } from './types.ts';

function limingtonHtml(): string {
  return `<!doctype html><html><body>
    <h1>Town of Limington — Boards and Committees</h1>

    <h2>Select Board / Assessors</h2>
    <p>Three members are elected for staggered 3-year terms and also serve as Assessors.</p>
    <ul>
      <li>Alice Rivera (2027)</li>
      <li>Devon Carter (2028)</li>
      <li>Jordan Patel (2029)</li>
    </ul>

    <h2>Planning Board</h2>
    <p>All five regular planning members are elected for staggered three-year terms.</p>
    <ul>
      <li>Morgan Ellis — term ends 2027</li>
      <li>Taylor Brooks — term ends 2027</li>
      <li>Casey Quinn — term ends 2028</li>
      <li>Riley Morgan — term ends 2028</li>
      <li>Avery Chen (vacancy appointment through 2028)</li>
      <li>Alternate: Vacant</li>
    </ul>

    <h2>MSAD 6 Board of Directors</h2>
    <ul>
      <li>Quinn Mercer (2027)</li>
      <li>Rowan Diaz (2028)</li>
    </ul>

    <h2>Conservation Commission (Appointed Advisory Panel)</h2>
    <ul>
      <li>Skyler Bennett</li>
    </ul>

    <h2>Road Association (Landowner-Only)</h2>
    <ul>
      <li>Harper Lin</li>
    </ul>
  </body></html>`;
}

describe('me shared municipal & regional boards (CR-29)', () => {
  it('exports SOURCE_IDS and DirectorySource metadata', () => {
    expect(SOURCE_IDS).toEqual(['me-shared-municipal-regional-boards']);
    expect(ME_SHARED_MUNICIPAL_REGIONAL_BOARDS.key).toBe('me-shared-municipal-regional-boards');
  });

  it('reads all elected Limington sections under separate authority keys, holds vacant alternate, prevents Select/Assessor duplication, routes MSAD 6 regionally, and excludes appointed/landowner panels', () => {
    const parsed = parseMeSharedMunicipalPageHtml(limingtonHtml(), {
      townName: 'Limington',
      townAuthorityKey: 'census:105928',
      county: 'York',
      sourceUrl: LIMINGTON_BOARDS_URL,
      readOn: '2026-12-30',
    });

    // Planning Board: 5 regular staggered 3-yr seats (2 ending 2027, 3 ending 2028, 1 vacancy appointment).
    const planning = parsed.members.filter(
      (m) => m.authorityKey === 'census:105928|planning-board',
    );
    expect(planning).toHaveLength(5);
    expect(planning.filter((m) => m.termEnd === '2027')).toHaveLength(2);
    expect(planning.filter((m) => m.termEnd === '2028')).toHaveLength(3);
    expect(planning.find((m) => m.holder.full === 'Avery Chen')?.vacancyAppointment).toBe(true);

    // Explicit vacant alternate held separately with ZERO automatic alternate placement.
    expect(parsed.heldAlternates).toHaveLength(1);
    expect(parsed.heldAlternates[0]?.vacant).toBe(true);
    expect(parsed.heldAlternates[0]?.autoPlaced).toBe(false);

    // Combined Select Board / Assessors: 3 members (NOT duplicated as 6 seats).
    const selectBoard = parsed.members.filter(
      (m) => m.authorityKey === 'census:105928|select-board',
    );
    expect(selectBoard).toHaveLength(3);
    expect(selectBoard.every((m) => m.combinedRoles.includes('Assessors'))).toBe(true);

    // MSAD 6 representatives routed to regional school key, NOT census:105928.
    const msad6 = parsed.members.filter((m) => m.authorityKey === 'regional:msad-6|school-board');
    expect(msad6).toHaveLength(2);
    expect(msad6.every((m) => m.authorityScope === 'regional_school')).toBe(true);
    expect(msad6.every((m) => m.representedMunicipality === 'Limington')).toBe(true);

    // Appointed advisory panel and landowner-only body excluded.
    expect(parsed.excludedAppointedSections).toContain(
      'Conservation Commission (Appointed Advisory Panel)',
    );
    expect(parsed.excludedLandownerSections).toContain('Road Association (Landowner-Only)');
    expect(parsed.members.map((m) => m.holder.full)).not.toContain('Skyler Bennett');
    expect(parsed.members.map((m) => m.holder.full)).not.toContain('Harper Lin');
    expect(parsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
  });

  it('reconciles MSAD 11 Gardiner vs West Gardiner, RSU 74 / New Portland North Anson hold + contact-address guard, and RSU 40 vs Warren cross-check', () => {
    // 1. MSAD 11: detects duplicate Gardiner key conflict vs West Gardiner 3 three-year seats & Randolph 4-town list.
    const msad11 = reconcileMeRegionalSchoolAllocations({
      regionalDistrict: 'MSAD 11',
      allocations: [
        {
          regionalDistrict: 'MSAD 11',
          municipalityName: 'Gardiner',
          municipalityKey: 'census:179722',
          seats: 5,
          termYears: 3,
          sourceUrl: 'https://www.msad11.org/',
        },
        {
          regionalDistrict: 'MSAD 11',
          municipalityName: 'West Gardiner',
          municipalityKey: 'census:179723',
          seats: 3,
          termYears: 3,
          sourceUrl: WEST_GARDINER_SCHOOL_URL,
        },
        {
          regionalDistrict: 'MSAD 11',
          municipalityName: 'Randolph',
          municipalityKey: 'census:179724',
          seats: 2,
          termYears: 3,
          sourceUrl: 'https://randolphmaine.org/',
        },
      ],
      independentMemberMunicipalities: ['Gardiner', 'West Gardiner', 'Pittston', 'Randolph'],
      knownMunicipalityKeys: {
        Gardiner: 'census:179722',
        'West Gardiner': 'census:179723',
        Randolph: 'census:179724',
        Pittston: 'census:179725',
      },
    });
    expect(msad11.distinctMunicipalAllocations.map((a) => a.municipalityName)).toEqual([
      'Gardiner',
      'West Gardiner',
      'Randolph',
    ]);
    // Pittston missing from allocations -> flags weight recomputation before allocation change.
    expect(msad11.recomputeWeightsRequired).toBe(true);

    // 2. RSU 74 / New Portland: holds North Anson unresolved, ignores contact address for missing label.
    const rsu74 = reconcileMeRegionalSchoolAllocations({
      regionalDistrict: 'RSU 74',
      allocations: [],
      knownMunicipalityKeys: {
        'New Portland': 'census:200101',
        Anson: 'census:200102',
        Embden: 'census:200103',
        Solon: 'census:200104',
      },
      regionalBoardMembers: [
        {
          regionalDistrict: 'RSU 74',
          memberName: 'Alice Rivera',
          labeledMunicipality: 'New Portland',
          termEnd: '2027',
        },
        {
          regionalDistrict: 'RSU 74',
          memberName: 'Devon Carter',
          labeledMunicipality: 'North Anson',
          termEnd: '2028',
        },
        {
          regionalDistrict: 'RSU 74',
          memberName: 'Jordan Patel',
          labeledMunicipality: null,
          contactAddressTown: 'New Portland',
          termEnd: '2027',
        },
      ],
    });
    expect(rsu74.contactAddressNeverProvesRepresentation).toBe(true);
    expect(rsu74.placedMembers).toHaveLength(1);
    expect(rsu74.unresolvedLocalityHolds).toHaveLength(2);
    expect(rsu74.unresolvedLocalityHolds.find((h) => h.memberName === 'Devon Carter')?.reason).toBe(
      'unresolved_locality',
    );
    expect(rsu74.unresolvedLocalityHolds.find((h) => h.memberName === 'Jordan Patel')?.reason).toBe(
      'missing_municipality_label_contact_ignored',
    );

    // 3. RSU 40 vs Warren 4-seat municipal roster (3 exact matches).
    const rsu40 = reconcileMeRegionalSchoolAllocations({
      regionalDistrict: 'RSU 40',
      allocations: [],
      knownMunicipalityKeys: { Warren: 'census:200201', Waldoboro: 'census:200202' },
      regionalBoardMembers: [
        {
          regionalDistrict: 'RSU 40',
          memberName: 'Morgan Ellis',
          labeledMunicipality: 'Warren',
          termEnd: '2027',
        },
        {
          regionalDistrict: 'RSU 40',
          memberName: 'Taylor Brooks',
          labeledMunicipality: 'Warren',
          termEnd: '2028',
        },
        {
          regionalDistrict: 'RSU 40',
          memberName: 'Casey Quinn',
          labeledMunicipality: 'Warren',
          termEnd: '2029',
        },
        {
          regionalDistrict: 'RSU 40',
          memberName: 'Riley Morgan',
          labeledMunicipality: 'Waldoboro',
          termEnd: '2027',
        },
      ],
      municipalCrossCheck: {
        municipalityName: 'Warren',
        municipalityKey: 'census:200201',
        expectedSeats: 4,
        memberNames: ['Morgan Ellis', 'Taylor Brooks', 'Casey Quinn', 'Avery Chen'],
      },
    });
    expect(rsu40.crossCheck?.exactMatches).toHaveLength(3);
    expect(rsu40.crossCheck?.unmatchedMunicipalNames).toEqual(['Avery Chen']);
  });

  it('enforces North Babylon, Albany, Greenburgh stale-date guards and Valley Park form-wrapped board card guards', () => {
    const guarded = reconcileSchoolBoardStaleDates({
      today: '2026-12-30',
      calendar: {
        electionYear: 2027,
        petitionsAvailableDate: '2027-03-05',
        budgetVoteDate: '2027-05-18',
        printedCandidateDeadline: '2026-04-20',
        printedPropositionDeadline: '2027-04-19',
        trusteeTermStart: '2027-07-01',
        trusteeTermEnd: '2030-06-30',
      },
      members: [
        // Albany guard: July oath bulletin extends member whose profile still prints June 2026.
        {
          memberName: 'Alice Rivera',
          profileTermEnd: '2026-06-30',
          profileAsOf: '2026-01-15',
          oathBulletinDate: '2026-07-08',
          oathBulletinExtendedEnd: '2027-06-30',
          currentlySittingOfficer: true,
        },
        // Greenburgh guard: future July 2027 term start held separately from sitting officer evidence.
        {
          memberName: 'Devon Carter',
          profileTermEnd: '2027-06-30',
          profileAsOf: '2026-12-01',
          portalFutureTermStart: '2027-07-01',
          currentlySittingOfficer: true,
        },
      ],
    });

    // North Babylon: candidate deadline reopened for clerk confirmation; proposition deadline NEVER promoted!
    expect(guarded.calendar?.candidateDeadlineStatus).toBe('reopened_for_clerk_confirmation');
    expect(guarded.calendar?.candidateDeadline).toBeNull();
    expect(guarded.calendar?.stalePrintedCandidateDeadline).toBe('2026-04-20');
    expect(guarded.calendar?.propositionDeadline).toBe('2027-04-19');
    expect(guarded.calendar?.propositionPromotedToCandidate).toBe(false);

    // Albany extension verified.
    const albany = guarded.members.find((m) => m.memberName === 'Alice Rivera');
    expect(albany?.effectiveTermEnd).toBe('2027-06-30');
    expect(albany?.termEndSource).toBe('oath_bulletin');
    expect(albany?.staleProfileTermEndSuperseded).toBe('2026-06-30');

    // Greenburgh future start held separately while preserving current officer evidence.
    const greenburgh = guarded.members.find((m) => m.memberName === 'Devon Carter');
    expect(greenburgh?.currentOfficerPreserved).toBe(true);
    expect(greenburgh?.heldFutureTermStart).toBe('2027-07-01');

    // Valley Park guard: unwrap <form>, ignore hidden inputs/login, exclude Recording Secretary, keep Board Secretary, dedupe repeated card names.
    const valleyParkHtml = `<html><body>
      <form id="aspnetForm" method="post" action="/board">
        <input type="hidden" name="__VIEWSTATE" value="opaque" />
        <div class="login"><input type="text" name="user" /><button>Sign In</button></div>
        <div class="board-card">
          <h3>Jordan Patel</h3>
          <div class="role">Board Secretary</div>
          <p><strong>Jordan Patel</strong> — Term ends 2028</p>
        </div>
        <div class="board-card">
          <h3>Morgan Ellis</h3>
          <div class="role">Recording Secretary</div>
          <p>Staff clerk supporting board minutes</p>
        </div>
        <div class="board-card">
          <h3>Taylor Brooks</h3>
          <div class="role">Board President</div>
          <p>Term ends 2027</p>
        </div>
      </form>
    </body></html>`;

    const vp = parsePublicFormWrappedBoardCards(valleyParkHtml, {
      state: 'MO',
      districtName: 'Valley Park School District',
      sourceUrl: 'https://www.vp.k12.mo.us/board',
      readOn: '2026-12-30',
    });
    expect(vp.formInputsIgnored).toBe(true);
    expect(vp.formSubmitted).toBe(false);
    expect(vp.excludedStaffRoles).toEqual(['Recording Secretary']);
    expect(vp.cards.map((c) => [c.holder.full, c.role, c.termEnd])).toEqual([
      ['Jordan Patel', 'Board Secretary', '2028'],
      ['Taylor Brooks', 'Board President', '2027'],
    ]);
    expect(vp.cards[0]?.duplicateCardMentionsRemoved).toBe(1);
  });

  it('executes live reader readMeSharedMunicipalRegionalBoards via transient streaming', async () => {
    const html = limingtonHtml();
    const mockCtx = {
      today: '2026-12-30',
      fetcher: {
        stream: async (
          req: { url: string },
          sink: (body: AsyncIterable<Uint8Array>) => Promise<'done' | 'abort'>,
        ) => {
          const payload = new TextEncoder().encode(html);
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

    const res = await readMeSharedMunicipalRegionalBoards(mockCtx);
    expect(res.kind).toBe('ok');
    if (res.kind === 'ok') {
      // 3 Select/Assessors + 5 Planning Board + 2 MSAD 6 = 10 rows.
      expect(res.rows).toHaveLength(10);
      expect(res.counts.documents).toBe(1);
    }
  });
});
