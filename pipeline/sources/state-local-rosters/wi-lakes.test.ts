import { describe, expect, it, vi } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import { disambiguateDistrictByCounty } from './district-service-crosswalk.ts';
import {
  SOURCE_IDS,
  WI_LAKE_DISTRICTS,
  applyInternalOfficerVote,
  assignRankedStaggerTerms,
  checkCrescentMeetingDateContradiction,
  classifyWiLakeElectorate,
  crosswalkWiLakeDistricts,
  evaluateAgendaElectionMention,
  loadWiLakeDistrictTargets,
  normalizeWiLakeTermEnd,
  parseLakeOnalaskaVacancy,
  parseRockKoshkonongPacket,
  parseTainterRightColumnRoster,
  parseTugLakeMember,
  parseUwLakesIndexCards,
  parseWiDorSpecialDistrictLines,
  parseWiLakeBoardHtml,
  readWiLakeDistricts,
  reconcileBearLakeBoard,
  reconcileNepcoBoard,
  resolveWiLakeBoardSize,
  resolveWiLakeSchedule,
} from './wi-lakes.ts';

describe('wi-lakes (CR-07 + CR-16)', () => {
  it('exports required SOURCE_IDS and DirectorySource metadata', () => {
    expect(SOURCE_IDS).toEqual(['wi-lake-districts']);
    expect(WI_LAKE_DISTRICTS.key).toBe('wi-lake-districts');
    expect(WI_LAKE_DISTRICTS.state).toBe('WI');
  });

  it('enforces landowner-only hold guard (CR-33/DN-87) and excludes delegates before emitting rows', () => {
    const mixed = classifyWiLakeElectorate({
      governanceText: 'Public inland lake district governed under Wis. Stat. 33.28(2)(c)',
    });
    expect(mixed.electorate).toBe('mixed_elector_and_owner');
    expect(mixed.emitActiveRow).toBe(true);

    const landownerOnly = classifyWiLakeElectorate({
      governanceText: 'Commissioners elected only by property owners and landowners',
    });
    expect(landownerOnly.electorate).toBe('held_landowner_only');
    expect(landownerOnly.emitActiveRow).toBe(false);

    const delegate = classifyWiLakeElectorate({
      roleText: 'County Board Appointee',
      governanceText: 'Wis. Stat. 33.28(2)(c)',
    });
    expect(delegate.electorate).toBe('excluded_delegate');
    expect(delegate.emitActiveRow).toBe(false);

    const unknown = classifyWiLakeElectorate({
      governanceText: 'Lake Owners Association undated contact list',
    });
    expect(unknown.electorate).toBe('method_unknown');
    expect(unknown.emitActiveRow).toBe(false);

    // Landowner-only board HTML MUST emit ZERO active DirectoryRows.
    const heldHtml = `<html><body><table>
      <tr><td>Chair</td><td>Alice Rivera</td><td>2028</td></tr>
      <tr><td>Treasurer</td><td>Devon Carter</td><td>2027</td></tr>
    </table></body></html>`;
    const parsedHeld = parseWiLakeBoardHtml(
      heldHtml,
      {
        taxCode: 'D0999',
        name: 'Private Landowner Lake District',
        counties: ['Vilas'],
        url: 'https://example.test/board',
        governanceText: 'Elected solely by property owners',
      },
      '2026-12-30',
    );
    expect(parsedHeld.electorate.electorate).toBe('held_landowner_only');
    expect(parsedHeld.rows).toEqual([]);
  });

  it('applies scoped 5-seat bylaw overrides, never assumes 3 or 5 automatically, and keeps bare years exact', () => {
    expect(resolveWiLakeBoardSize({ districtName: 'Trego Lake District' }).electedSeats).toBe(5);
    expect(
      resolveWiLakeBoardSize({ districtName: 'Whitewater-Rice Lakes District' }).electedSeats,
    ).toBe(5);
    expect(resolveWiLakeBoardSize({ districtName: 'Pretty Lake PRD' })).toMatchObject({
      electedSeats: 5,
      requiresCanonicalLocationMatch: true,
    });
    expect(
      resolveWiLakeBoardSize({ districtName: 'Lake Ripley Management District' }),
    ).toMatchObject({
      electedSeats: 5,
      requiresCanonicalLocationMatch: true,
    });
    expect(
      resolveWiLakeBoardSize({ districtName: 'Unnamed Lake District' }).electedSeats,
    ).toBeNull();
    expect(
      resolveWiLakeBoardSize({
        districtName: 'Anderson Inland Lake District',
        bylawOrEvidenceText: 'Three elected commissioners and two appointed delegates',
      }).electedSeats,
    ).toBe(3);

    // Bare year is NEVER inferred as December 31.
    expect(normalizeWiLakeTermEnd('2027')).toBe('2027');
    expect(normalizeWiLakeTermEnd('September 2027')).toBe('2027-09');
    expect(normalizeWiLakeTermEnd('2027-09-05')).toBe('2027-09-05');
  });

  it('reconciles Bear Lake without promoting unapproved draft alone and excludes delegates and nominator', () => {
    const boardPage = [
      { name: 'Alice Rivera', role: 'Chair', termEnd: 'September 2026' },
      { name: 'Devon Carter', role: 'Treasurer', termEnd: '2027' },
      { name: 'Jordan Patel', role: 'Secretary', termEnd: '2028' },
      { name: 'Morgan Ellis', role: 'Town Board Delegate', termEnd: null, isDelegate: true },
      { name: 'Taylor Brooks', role: 'County Board Appointee', termEnd: null, isDelegate: true },
    ];

    // Draft alone MUST NOT promote successor.
    const draftOnly = reconcileBearLakeBoard({
      boardPage,
      annualDraft: {
        isApproved: false,
        nomineeName: 'Casey Quinn',
        nominatorName: 'Skyler Monroe',
        proposedTermEnd: '2029',
        nextAnnualDate: '2027-09-04',
      },
    });
    expect(draftOnly.draftPromoted).toBe(false);
    expect(draftOnly.confirmedHolders.map((h) => h.name)).toEqual([
      'Alice Rivera',
      'Devon Carter',
      'Jordan Patel',
    ]);
    expect(draftOnly.excludedDelegates).toEqual(['Morgan Ellis', 'Taylor Brooks']);
    expect(draftOnly.excludedNominators).toEqual(['Skyler Monroe']);

    // Approved Sept 5 org minutes confirm successor alongside 2 incumbents.
    const confirmed = reconcileBearLakeBoard({
      boardPage,
      annualDraft: {
        isApproved: false,
        nomineeName: 'Casey Quinn',
        nominatorName: 'Skyler Monroe',
        proposedTermEnd: '2029',
      },
      approvedOrgMinutes: {
        isApproved: true,
        meetingDate: '2026-09-05',
        confirmedMembers: [
          { name: 'Casey Quinn', role: 'Chair', termEnd: '2029' },
          { name: 'Devon Carter', role: 'Treasurer', termEnd: '2027' },
          { name: 'Jordan Patel', role: 'Secretary', termEnd: '2028' },
          { name: 'Morgan Ellis', role: 'Town Board Appointee', termEnd: null },
          { name: 'Taylor Brooks', role: 'County Board Delegate', termEnd: null },
        ],
      },
    });
    expect(confirmed.draftPromoted).toBe(true);
    expect(confirmed.confirmedHolders.map((h) => [h.name, h.termEnd])).toEqual([
      ['Casey Quinn', '2029'],
      ['Devon Carter', '2027'],
      ['Jordan Patel', '2028'],
    ]);
    expect(confirmed.nextAnnualDateTentative).toBe(true);
  });

  it('assigns ranked stagger terms for Pine Lake (17/8/5 -> 3/2/1 yr) and excludes Pine Lake Waushara', () => {
    const staggered = assignRankedStaggerTerms(
      [
        { name: 'Alice Rivera', votes: 17 },
        { name: 'Devon Carter', votes: 8 },
        { name: 'Jordan Patel', votes: 5 },
      ],
      2026,
    );
    expect(staggered.map((s) => [s.name, s.termYears, s.termEnd])).toEqual([
      ['Alice Rivera', 3, '2029'],
      ['Devon Carter', 2, '2028'],
      ['Jordan Patel', 1, '2027'],
    ]);

    const disamb = disambiguateDistrictByCounty(
      { name: 'Pine Lake District', state: 'WI', counties: ['Forest'], municipalities: ['Hiles'] },
      [
        {
          id: 'pine-forest',
          name: 'Pine Lake Protection and Rehabilitation District',
          state: 'WI',
          counties: ['Forest'],
          municipalities: ['Town of Hiles'],
        },
        {
          id: 'pine-waushara',
          name: 'Pine Lake Protection and Rehabilitation District',
          state: 'WI',
          counties: ['Waushara'],
          municipalities: ['Town of Springwater'],
        },
      ],
    );
    expect(disamb.kind).toBe('matched');
    if (disamb.kind === 'matched') {
      expect(disamb.candidate.id).toBe('pine-forest');
    }
  });

  it('guards Rock Koshkonong financial audit mismatch and splits 2025 minutes from 2026 agenda', () => {
    const auditMismatch = parseRockKoshkonongPacket({
      linkLabel: '2026 Candidate List',
      documentText:
        'Transactional Audit 2 - Independent Auditor Financial Audit Report and Balance Sheet',
    });
    expect(auditMismatch.kind).toBe('document_type_mismatch');

    const packet = parseRockKoshkonongPacket({
      linkLabel: 'Annual Meeting 2026 Packet',
      documentText: [
        '2026 Annual Meeting Agenda',
        'Call to order and budget presentation.',
        '2025 Annual Meeting Minutes',
        'Candidate: Alice Rivera',
        'Candidate: Devon Carter',
        'Candidate: Jordan Patel',
        'Floor Nominee: Morgan Ellis',
      ].join('\n'),
    });
    expect(packet.kind).toBe('ok');
    if (packet.kind === 'ok') {
      expect(packet.year2026Names).toEqual([]);
      expect(packet.year2025MinutesNames).toEqual([
        'Alice Rivera',
        'Devon Carter',
        'Jordan Patel',
        'Morgan Ellis',
      ]);
    }
  });

  it('preserves Lake Onalaska dated vacancy while stripping parenthetical former holder', () => {
    const vac = parseLakeOnalaskaVacancy('Secretary: Vacant (Taylor Brooks)', '2026-09-16');
    expect(vac).toEqual({
      vacant: true,
      holder: null,
      role: 'Secretary',
      asOf: '2026-09-16',
      strippedFormerHolder: 'Taylor Brooks',
    });

    const html = `<html><body><table>
      <tr><td>Chair</td><td>Alice Rivera</td><td>2028</td></tr>
      <tr><td>Secretary</td><td>Vacant (Taylor Brooks)</td><td></td></tr>
    </table></body></html>`;
    const parsed = parseWiLakeBoardHtml(
      html,
      {
        taxCode: 'D0510',
        name: 'Lake Onalaska PRD',
        counties: ['La Crosse'],
        url: 'https://www.lakeonalaska.org/about_us.html',
        governanceText: 'Wis. Stat. 33.28(2)(c) public inland lake district',
        asOf: '2026-09-16',
      },
      '2026-12-30',
    );
    expect(parsed.rows).toHaveLength(2);
    const vacRow = parsed.rows.find((r) => r.vacant === true);
    expect(vacRow?.holder).toBeNull();
    expect(vacRow?.asOf).toBe('2026-09-16');
    expect(parsed.rows.some((r) => r.holder?.full === 'Taylor Brooks')).toBe(false);
  });

  it('reconciles NEPCO temporary appointments separately from delegates and rejects vacancy requests as filings', () => {
    const res = reconcileNepcoBoard({
      entries: [
        { name: 'Alice Rivera', role: 'Chair', termEnd: '2028' },
        {
          name: 'Devon Carter',
          role: 'Treasurer',
          temporaryAppointmentToElectedSeat: true,
          termEnd: '2027',
        },
        { name: 'Jordan Patel', role: 'Wood County Appointee', isAppointedDelegate: true },
        { name: 'Morgan Ellis', role: 'Town of Saratoga Appointee', isAppointedDelegate: true },
      ],
      noticeText:
        "Help shape what's next for NEPCO Lake: three open board seats and opportunities to serve",
      octoberAccountReplacement: 'Devon Carter',
      novemberOpeningsReplacement: 'Casey Quinn',
    });
    expect(res.electedHolders).toHaveLength(2);
    expect(res.electedHolders[1]).toMatchObject({
      name: 'Devon Carter',
      selection: 'appointed',
      appointedToElectedSeat: true,
    });
    expect(res.excludedDelegates).toEqual(['Jordan Patel', 'Morgan Ellis']);
    expect(res.noticeClassification).toBe('vacancy_recruitment_notice');
    expect(res.isCandidateFiling).toBe(false);
    expect(res.replacementConflictHold).toBe(true);
  });

  it('enforces Beaver Dam and Horseshoe county conflict guards and district-specific schedules', () => {
    const beaverDamCheck = disambiguateDistrictByCounty(
      { name: 'Beaver Dam Lake District', state: 'WI', counties: ['Dodge'] },
      [
        {
          id: 'census:217593',
          taxCode: 'D0014',
          name: 'Beaver Dam Lake District',
          state: 'WI',
          counties: ['Barron'],
        },
      ],
    );
    expect(beaverDamCheck.kind).toBe('county_conflict');

    const horseshoeCheck = disambiguateDistrictByCounty(
      { name: 'Horseshoe Lake District', state: 'WI', counties: ['Polk', 'Barron'] },
      [
        {
          id: 'census:249691',
          name: 'Horseshoe Lake District',
          state: 'WI',
          counties: ['Manitowoc'],
        },
      ],
    );
    expect(horseshoeCheck.kind).toBe('county_conflict');

    expect(resolveWiLakeSchedule('Lake Ripley')).toMatchObject({
      nominationLeadDays: 45,
      specificFilingCutoff: 'before 2027-07-07',
      scheduled2027Meeting: '2027-08-21',
    });
    expect(resolveWiLakeSchedule('Whitewater-Rice')).toMatchObject({
      nominationLeadDays: 35,
      noticeLeadDays: 30,
    });
    expect(resolveWiLakeSchedule('Pretty Lake')).toMatchObject({
      nominationLeadDays: 45,
      noticeLeadDays: 14,
    });
    expect(resolveWiLakeSchedule('Horseshoe')).toMatchObject({
      specificFilingCutoff: '2026-08-13T16:00',
    });
    // Default schedule NEVER broadcasts a statewide 45-day filing rule.
    expect(resolveWiLakeSchedule('Generic WI Lake District')).toMatchObject({
      annualWindowStart: '05-22',
      annualWindowEnd: '09-08',
      nominationLeadDays: null,
      scope: 'uw_extension_default',
    });
  });

  it('parses WI DOR LGSDIST303WI (LR only, leading zeros, multi-county continuations) and UW index cards', () => {
    const dor = parseWiDorSpecialDistrictLines([
      'LGSDIST303WI  WISCONSIN DEPARTMENT OF REVENUE',
      'D0014 LR BEAVER DAM LAKE DISTRICT | Barron | Town of Cumberland',
      'D0544 LR ROCK KOSHKONONG LAKE | Dane | Town of Albion',
      'PROTECTION AND REHABILITATION DISTRICT',
      'PAGE 15',
      'Jefferson | Town of Koshkonong',
      'Rock | Town of Fulton',
      'D0624 LR TUG LAKE DISTRICT | Lincoln | Town of Rock Falls',
      'D0639 LR BERRY LAKE COMMUNITY DISTRICT | Menominee | Town of Menominee',
      'Oconto | Town of Underhill',
      'D0641 LR MOOSE LAKE DISTRICT | Waukesha | Town of Merton',
      'D0201 LR ANTIGO LAKE DISTRICT | Langlade | City of Antigo',
      'D0701 TS EXAMPLE TOWN SANITARY DISTRICT | Dane | Town of Burke',
      'D0801 MS EXAMPLE METRO SEWERAGE DISTRICT | Milwaukee | City of Milwaukee',
    ]);

    expect(dor.lakeDistricts.map((d) => d.taxCode)).toEqual([
      'D0014',
      'D0544',
      'D0624',
      'D0639',
      'D0641',
      'D0201',
    ]);
    expect(dor.townSanitaryDistricts).toHaveLength(1);
    expect(dor.metroSewerageDistricts).toHaveLength(1);

    const rk = dor.lakeDistricts.find((d) => d.taxCode === 'D0544');
    expect(rk?.name).toBe('ROCK KOSHKONONG LAKE PROTECTION AND REHABILITATION DISTRICT');
    expect(rk?.counties).toEqual(['Dane', 'Jefferson', 'Rock']);
    expect(rk?.municipalities).toHaveLength(3);

    const berry = dor.lakeDistricts.find((d) => d.taxCode === 'D0639');
    expect(berry?.counties).toEqual(['Menominee', 'Oconto']);

    const uw = parseUwLakesIndexCards(`
      <div class="lake-card">
        <h3>Tug Lake District</h3>
        <span class="county">Lincoln County</span>
        <span class="wbic">Waterbody ID: 1556400</span>
        <a href="https://www.tuglake.com/about">Website</a>
      </div>
      <div class="lake-card">
        <h3>Social Only Lake District</h3>
        <span class="county">Polk County</span>
        <span class="wbic">WBIC: 2634500</span>
        <a href="https://www.facebook.com/socialonlylake">Facebook</a>
      </div>
    `);
    expect(uw).toHaveLength(2);
    expect(uw[0]).toMatchObject({
      waterbodyId: '1556400',
      website: 'https://www.tuglake.com/about',
      suppressedSocialUrl: false,
      isPermanentSeatId: false,
    });
    expect(uw[1]).toMatchObject({
      website: null,
      suppressedSocialUrl: true,
    });

    const xwalk = crosswalkWiLakeDistricts({
      dorRows: dor.lakeDistricts,
      uwCards: uw,
      snapshotUnits: [
        {
          slug: 'rock-koshkonong-lake-district-commissioners',
          unitKey: 'census:551234',
          name: 'Rock Koshkonong Lake District',
          counties: ['Jefferson'],
        },
        {
          slug: 'nepco-lake-district-commissioners',
          unitKey: 'census:559999',
          name: 'NEPCO Lake District',
          counties: ['Wood'],
        },
      ],
      pendingOrdinanceCodes: new Set(['D0641']),
      governanceNotesByTaxCode: {
        D0201: 'City of Antigo alderpersons serve as the commissioners of the district.',
      },
    });

    expect(xwalk.matched_1to1.map((m) => m.taxCode)).toEqual(['D0544']);
    expect(xwalk.other_template.map((m) => m.taxCode)).toEqual(['D0201']);
    const moose = xwalk.unmatched_queue.find((q) => q.taxCode === 'D0641');
    expect(moose).toMatchObject({
      inferredSeats: 0,
      requiresFirstElectorMeeting: true,
      canCountSeats: false,
    });
    // Taxation alone NEVER multiplies unmatched rows by 3.
    expect(xwalk.unmatched_queue.length).toBeGreaterThan(0);
    expect(new Set(xwalk.unmatched_queue.map((q) => q.inferredSeats))).toEqual(new Set([0]));
    // NEPCO absent from DOR CANNOT close its office.
    expect(xwalk.unlinkedSnapshot).toEqual([
      expect.objectContaining({
        slug: 'nepco-lake-district-commissioners',
        canCloseOffice: false,
      }),
    ]);
  });

  it('handles Wave 2 body regressions: Tug, Callahan & Mud, Crescent/Squash, Berry, White Potato, and Tainter', () => {
    // Tug Lake (D0624): Apr 1 planned departure != seat end; deputy excluded.
    const tugMember = parseTugLakeMember({
      name: 'Alice Rivera',
      role: 'Treasurer',
      termEnd: '2028',
      plannedDepartureDate: '2027-04-01',
    });
    expect(tugMember).toMatchObject({
      termEnd: '2028',
      plannedDepartureDate: '2027-04-01',
      excludedDeputy: false,
    });
    const tugDeputy = parseTugLakeMember({
      name: 'Devon Carter',
      role: 'Deputy Treasurer',
      termEnd: '2028',
    });
    expect(tugDeputy?.excludedDeputy).toBe(true);

    // Callahan & Mud (D0640): ranked stagger 3/2/1 + unnamed renewal leaves 3rd end open.
    const callahan = assignRankedStaggerTerms(
      [
        { name: 'Alice Rivera', votes: 21 },
        { name: 'Devon Carter', votes: 15 },
        { name: 'Jordan Patel', votes: 9 },
      ],
      2025,
      { leaveUnnamedRenewalOpen: true, openRankIndex: 2 },
    );
    expect(callahan.map((c) => c.termEnd)).toEqual(['2028', '2027', null]);

    // Crescent (D0625): Sep 5 vs "Saturday Sep 6, 2026" (actually Sunday) -> held.
    const crescentDate = checkCrescentMeetingDateContradiction({
      agendaDate: '2026-09-05',
      letterDate: '2026-09-06',
      letterClaimedWeekday: 'Saturday',
      nextConfirmedDate: '2027-09-04',
    });
    expect(crescentDate.dateContradiction).toBe(true);
    expect(crescentDate.actualLetterWeekday).toBe('Sunday');
    expect(crescentDate.heldMeetingDate).toBeNull();

    // Squash (D0615) kept separate from Crescent (D0625) despite shared town hall.
    const dorPair = parseWiDorSpecialDistrictLines([
      'D0615 LR SQUASH LAKE DISTRICT | Oneida | Town of Crescent',
      'D0625 LR CRESCENT LAKE DISTRICT | Oneida | Town of Crescent',
    ]);
    expect(dorPair.lakeDistricts.map((d) => [d.taxCode, d.name])).toEqual([
      ['D0615', 'SQUASH LAKE DISTRICT'],
      ['D0625', 'CRESCENT LAKE DISTRICT'],
    ]);

    // Berry (D0639): internal officer vote does NOT create a new public term.
    const berryVote = applyInternalOfficerVote({
      memberName: 'Morgan Ellis',
      existingTermEnd: '2027',
      newOfficerRole: 'Chair',
      officerVoteDate: '2026-08-22',
    });
    expect(berryVote.termEnd).toBe('2027');
    expect(berryVote.internalOfficerVoteChangesTerm).toBe(false);

    // White Potato (D0636): agenda name near election heading != election.
    const wp = evaluateAgendaElectionMention({
      agendaHeading: 'Annual Meeting Notice - Election of Commissioner',
      nearbyName: 'Taylor Brooks',
    });
    expect(wp.agendaNameProvesElection).toBe(false);
    expect(wp.agendaNameProvesNomination).toBe(false);

    // Tainter (D0631): right-side column parsing without project-title interleaving.
    const tainterMembers = parseTainterRightColumnRoster([
      { x: 40, y: 700, str: '2026 Aquatic Plant Harvesting Project', width: 180 },
      { x: 380, y: 700, str: 'Board of Commissioners', width: 120 },
      { x: 40, y: 680, str: 'Watershed Runoff Grant Update', width: 170 },
      { x: 380, y: 680, str: 'Alice Rivera, Chair', width: 110 },
      { x: 40, y: 660, str: 'Dam Maintenance Schedule', width: 150 },
      { x: 380, y: 660, str: 'Devon Carter, Treasurer', width: 120 },
      { x: 380, y: 640, str: 'Jordan Patel, County Representative', width: 140 },
    ]);
    expect(tainterMembers).toEqual([
      { name: 'Alice Rivera', role: 'Chair' },
      { name: 'Devon Carter', role: 'Treasurer' },
    ]);
  });

  it('loads verified WI lake district targets and fails instead of returning ok on empty targets', async () => {
    const targets = loadWiLakeDistrictTargets();
    expect(targets.length).toBeGreaterThanOrEqual(17);
    expect(targets.every((t) => t.url.startsWith('https://'))).toBe(true);

    const warn = vi.fn();
    const ctx = {
      today: '2026-12-30',
      log: { info: vi.fn(), warn, error: vi.fn() },
    } as unknown as RunContext;
    const res = await readWiLakeDistricts(ctx);
    expect(res).toEqual({ kind: 'failed', directory: WI_LAKE_DISTRICTS.key });
    expect(warn).toHaveBeenCalledWith('roster.empty_targets', {
      directory: WI_LAKE_DISTRICTS.key,
      state: 'WI',
    });
  });
});
