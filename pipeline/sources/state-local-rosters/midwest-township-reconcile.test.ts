import { describe, expect, it } from 'vitest';
import {
  MN_BENTON_URL,
  evaluateMnBentonElectionResults,
  ksTownshipWriteInAffidavitRequired,
  parseInWayneCumulativeTownships,
  parseKsRileyTownshipResults,
  parseMnBentonTownshipsPdf,
  reconcileBentonResultsWithDirectory,
  type BentonDirectoryPosition,
  type BentonResultCandidateRow,
} from './mn-county-townships-batch2.ts';
import { rowCarriesContact } from './types.ts';
import type { PdfItem } from './va.ts';

function item(x: number, y: number, str: string): PdfItem {
  return { x, y, str, width: str.length * 5 };
}

describe('CR-98: Benton MN, Riley KS, and Wayne IN township vote/term/appointment reconciliation', () => {
  it('repairs Benton County PDF parser for split SAUK RAPIDS / TOWNSHIP headings, (Chair) suffix, term years, Appointed holds, and Deputy exclusion', () => {
    const page6: PdfItem[] = [
      item(78, 450, 'ST. GEORGE TOWNSHIP:'),
      item(218, 450, 'SUPERVISOR'),
      item(286, 450, 'ALEX MERCER (Chair)'),
      item(620, 450, '2029'),
      // Split two-line heading at bottom of page 6!
      item(78, 165, 'SAUK RAPIDS'),
      item(218, 165, 'SUPERVISOR'),
      item(286, 165, 'JORDAN VALE'),
      item(620, 165, '2027'),
      item(78, 151, 'TOWNSHIP:'),
    ];
    const page7: PdfItem[] = [
      item(78, 654, 'SAUK RAPIDS'),
      item(218, 654, 'SUPERVISOR'),
      item(286, 654, 'TAYLOR BROOKS'),
      item(620, 654, '2028'),
      item(78, 640, 'TOWNSHIP:'),
      item(218, 545, 'CLERK'),
      item(286, 545, 'MORGAN ELLIS'),
      item(620, 545, '2028'),
      item(218, 500, 'DEPUTY CLERK'),
      item(286, 500, 'STAFF DEPUTY'),
      item(78, 368, 'WATAB TOWNSHIP:'),
      item(218, 368, 'SUPERVISOR'),
      item(286, 368, 'CASEY BENNETT'),
      item(620, 368, '2029'),
      item(218, 218, 'CLERK'),
      item(286, 218, 'RILEY HAYES'),
      item(620, 218, 'Appointed'),
      item(218, 163, 'TREASURER'),
      item(286, 163, 'QUINN FOSTER'),
      item(620, 163, 'Appointed'),
    ];

    const read = parseMnBentonTownshipsPdf([page6, page7], {
      sourceUrl: MN_BENTON_URL,
      readOn: '2026-12-30',
    });
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    // Deputy Clerk excluded; Sauk Rapids rows bound to Sauk Rapids (NOT St. George!); Watab Clerk/Treasurer marked appointed!
    expect(read.rows.some((r) => r.holder?.full === 'Staff Deputy')).toBe(false);
    const saukRows = read.rows.filter((r) => r.unit.name === 'Sauk Rapids');
    expect(saukRows).toHaveLength(3);
    expect(saukRows.map((r) => [r.officeTitle, r.holder?.full, r.termEnd])).toEqual([
      ['Clerk', 'Morgan Ellis', '2028'],
      ['Supervisor', 'Jordan Vale', '2027'],
      ['Supervisor', 'Taylor Brooks', '2028'],
    ]);
    const stGeorgeChair = read.rows.find((r) => r.unit.name === 'St. George');
    expect(stGeorgeChair).toMatchObject({
      holder: { full: 'Alex Mercer' },
      role: 'Chair',
      termEnd: '2029',
      selection: 'elected',
    });
    const watabAppt = read.rows.filter(
      (r) => r.unit.name === 'Watab' && r.selection === 'appointed',
    );
    expect(watabAppt.map((r) => r.officeTitle).sort()).toEqual(['Clerk', 'Treasurer']);
  });

  it('reconciles 22 Benton winners including Granite Ledge 9-9 write-in coin toss, yellow-marker validation, past terms, and appointment holds', () => {
    // Build 22 contests including Granite Ledge 9-9 tie resolved by coin toss in favor of write-in
    const candidates: BentonResultCandidateRow[] = [
      // Granite Ledge tied 9-9 supervisor contest (coin toss resolves in favor of write-in MN-23)
      {
        id: 'MN-23-printed',
        page: 1,
        y: 215,
        town: 'Granite Ledge township',
        role: 'supervisor',
        slug: 'mn-granite-ledge-township-board-of-supervisors',
        unitKey: 'census:128817',
        electionDate: '2026-03-10',
        termYears: 3,
        candidateName: 'Alex Mercer',
        votes: 9,
        writeIn: false,
        yellowPixels: 0,
      },
      {
        id: 'MN-23',
        page: 1,
        y: 202.2,
        town: 'Granite Ledge township',
        role: 'supervisor',
        slug: 'mn-granite-ledge-township-board-of-supervisors',
        unitKey: 'census:128817',
        electionDate: '2026-03-10',
        termYears: 3,
        candidateName: 'Jordan Vale',
        votes: 9,
        writeIn: true,
        yellowPixels: 313,
        canvassNote: 'canvass coin toss 9-9',
      },
      // Remaining 21 winning contests
      ...Array.from({ length: 21 }, (_, idx) => ({
        id: `MN-${String(idx + 1)}`,
        page: idx < 9 ? 1 : 2,
        y: 500 - idx * 10,
        town: idx === 0 ? 'Glendorado township' : `Township ${String(idx + 1)}`,
        role: idx % 2 === 0 ? ('clerk' as const) : ('supervisor' as const),
        slug: `mn-town-${String(idx + 1)}-${idx % 2 === 0 ? 'clerk' : 'supervisors'}`,
        unitKey: `census:9100${String(idx).padStart(2, '0')}`,
        electionDate: '2026-03-10',
        termYears: idx % 2 === 0 ? 2 : 3,
        candidateName: idx === 0 ? 'Taylor Brooks' : `Candidate ${String(idx + 1)} Last`,
        votes: 20 + idx,
        writeIn: idx === 1,
        yellowPixels: 320,
      })),
    ];

    const evaluated = evaluateMnBentonElectionResults({
      legendPresent: true,
      candidates,
    });
    expect(evaluated.reportedWinners).toHaveLength(22);
    expect(evaluated.heldContests).toHaveLength(0);
    const granite = evaluated.contests.find((c) => c.town === 'Granite Ledge township');
    expect(granite?.winner?.id).toBe('MN-23');
    expect(granite?.resolvedByCoinToss).toBe(true);

    // Without legend/color verification, fails closed to hold_color_unverified!
    const noLegend = evaluateMnBentonElectionResults({
      legendPresent: false,
      candidates: candidates.slice(0, 2),
    });
    expect(noLegend.reportedWinners).toHaveLength(0);
    expect(noLegend.heldContests[0]?.status).toBe('hold_color_unverified');

    // Reconcile against directory: Glendorado 2026 past term, Minden/Watab appointed holds, no surname transplant!
    const dir: BentonDirectoryPosition[] = [
      {
        id: 'BR-20',
        town: 'Granite Ledge township',
        role: 'supervisor',
        slug: 's1',
        unitKey: 'u1',
        holderName: 'Jordan Vale',
        termEndYear: 2029,
        appointed: false,
      },
      {
        id: 'BR-13',
        town: 'Glendorado township',
        role: 'clerk',
        slug: 's2',
        unitKey: 'u2',
        holderName: 'Taylor Brooks',
        termEndYear: 2026,
        appointed: false,
      },
      {
        id: 'BR-43',
        town: 'Minden township',
        role: 'clerk',
        slug: 's3',
        unitKey: 'u3',
        holderName: 'Riley Hayes',
        termEndYear: null,
        appointed: true,
      },
      {
        id: 'BR-45',
        town: 'Minden township',
        role: 'treasurer',
        slug: 's4',
        unitKey: 'u3',
        holderName: 'Quinn Foster',
        termEndYear: null,
        appointed: true,
      },
      {
        id: 'BR-60',
        town: 'Watab township',
        role: 'clerk',
        slug: 's5',
        unitKey: 'u4',
        holderName: 'Avery Parker',
        termEndYear: null,
        appointed: true,
      },
      {
        id: 'BR-61',
        town: 'Watab township',
        role: 'treasurer',
        slug: 's6',
        unitKey: 'u4',
        holderName: 'Skyler Walsh',
        termEndYear: null,
        appointed: true,
      },
      // Same surname different given name — MUST NOT transplant by surname!
      {
        id: 'BR-46',
        town: 'Township 2',
        role: 'supervisor',
        slug: 's7',
        unitKey: 'u5',
        holderName: 'Different Last',
        termEndYear: 2029,
        appointed: false,
      },
    ];
    const rec = reconcileBentonResultsWithDirectory({
      winners: evaluated.reportedWinners.slice(0, 3),
      directory: dir,
      electionYear: 2026,
    });
    expect(rec.corroboratedCurrent).toHaveLength(1);
    expect(rec.pastPrintedTermMatches).toHaveLength(1);
    expect(rec.identityReviews).toHaveLength(1);
    expect(rec.appointmentHolds).toHaveLength(4);
  });

  it('parses all 14 Riley County KS township clerk outcomes (12 named leaders + 2 aggregate-write-in-only holds) without seating write-ins', () => {
    const rileyLines = [
      'Official Final Results',
      'Ashland Township Clerk',
      'Rep Alex Mercer 79',
      'Write-In 6',
      'Total Votes 85',
      'Bala Township Clerk',
      'Rep Jordan Vale 241',
      'Write-In 1',
      'Total Votes 242',
      'Center Township Clerk',
      'Write-In 4',
      'Total Votes 4',
      'Fancy Creek Township Clerk',
      'Rep Taylor Brooks 40',
      'Write-In 4',
      'Total Votes 44',
      'Grant Township Clerk',
      'Rep Morgan Ellis 424',
      'Write-In 12',
      'Total Votes 436',
      'Jackson Township Clerk',
      'Rep Casey Bennett 138',
      'Write-In 2',
      'Total Votes 140',
      'Madison Township Clerk',
      'Rep Riley Hayes 467',
      'Write-In 13',
      'Total Votes 480',
      'Manhattan Township Clerk',
      'Dem Quinn Foster 576',
      'Write-In 34',
      'Total Votes 610',
      'May Day Township Clerk',
      'Rep Avery Parker 35',
      'Write-In 1',
      'Total Votes 36',
      'Ogden Township Clerk',
      'Dem Skyler Walsh 353',
      'Write-In 29',
      'Total Votes 382',
      'Sherman Township Clerk',
      'Write-In 95',
      'Total Votes 95',
      'Swede Creek Township Clerk',
      'Rep Devon Reed 77',
      'Write-In 2',
      'Total Votes 79',
      'Wildcat Township Clerk',
      'Rep Jamie Cross 306',
      'Write-In 98',
      'Total Votes 404',
      'Zeandale Township Clerk',
      'Rep Rowan Grant 149',
      'Write-In 3',
      'Total Votes 152',
    ];
    const parsed = parseKsRileyTownshipResults(rileyLines);
    expect(parsed.outcomes).toHaveLength(14);
    expect(parsed.namedLeaderCount).toBe(12);
    expect(parsed.writeInOnlyCount).toBe(2);
    expect(parsed.totalAggregateWriteIns).toBe(304);
    expect(new Set(parsed.outcomes.map((o) => o.seatedImmediately))).toEqual(new Set([false]));

    const center = parsed.outcomes.find((o) => o.town === 'Center');
    const sherman = parsed.outcomes.find((o) => o.town === 'Sherman');
    expect(center).toMatchObject({
      outcome: 'write_ins_only_pending_canvass',
      leaderName: null,
      printedParty: null,
      aggregateWriteIns: 4,
    });
    expect(sherman).toMatchObject({
      outcome: 'write_ins_only_pending_canvass',
      leaderName: null,
      printedParty: null,
      aggregateWriteIns: 95,
    });

    // Harvey/Stafford predicate separates townships from first-class cities and rejects stale calendars.
    expect(
      ksTownshipWriteInAffidavitRequired({
        unitKind: 'township',
        calendarYear: 2026,
        currentCycleYear: 2026,
      }),
    ).toEqual({ affidavitRequired: false, calendarCurrent: true, requiresFinalCanvass: true });
    expect(
      ksTownshipWriteInAffidavitRequired({
        unitKind: 'first_class_city',
        calendarYear: 2024,
        currentCycleYear: 2026,
      }),
    ).toEqual({ affidavitRequired: true, calendarCurrent: false, requiresFinalCanvass: true });
  });

  it('parses Wayne County IN unofficial cumulative contests (31 contests, wrapped surnames, arithmetic check, Greene hold, 7 unfilled opportunities, zero seated holders)', () => {
    const lines: string[] = [
      // 1. Wayne Township Assessor (census:164217)
      'Wayne Township Assessor',
      'Vote For 1',
      'REP Alex Mercer 1000 2000 2431 5431',
      'Cast Votes 5431',
      // 2-3. Boston: no candidate filed trustee (1 unfilled) + underfilled board 1/3 (2 unfilled)
      'Boston Township Trustee',
      'Vote For 1',
      'No Candidate Filed',
      'Cast Votes 0',
      'Boston Township Board Member',
      'Vote For 3',
      'No Democrat Filed',
      'REP Jordan Vale 50 60 69 179',
      'Cast Votes 179',
      // 4-5. Clay: no candidate filed trustee (1 unfilled) + contested board 4/3
      'Clay Township Trustee',
      'Vote For 1',
      'No Candidate Filed',
      'Cast Votes 0',
      'Clay Township Board Member',
      'Vote For 3',
      'REP Taylor Brooks 50 50 50 150',
      'REP Morgan Ellis 40 40 41 121',
      'REP Casey Bennett 54 55 55 164',
      'LIB Riley Hayes 30 35 36 101',
      'Cast Votes 536',
      // 6-7. Greene Township (MUST HOLD Green vs Greene!)
      'Greene Township Trustee',
      'Vote For 1',
      'REP Quinn Foster 60 70 73 203',
      'Cast Votes 203',
      'Greene Township Board Member',
      'Vote For 3',
      'REP Avery Parker 50 50 50 150',
      'REP Skyler Walsh 50 50 51 151',
      'REP Devon Reed 45 45 45 135',
      'Cast Votes 436',
      // 8-9. Harrison: trustee + underfilled board 2/3 (1 unfilled)
      'Harrison Township Trustee',
      'Vote For 1',
      'REP Jamie Cross 29 30 30 89',
      'Cast Votes 89',
      'Harrison Township Board Member',
      'Vote For 3',
      'REP Rowan Grant 20 22 22 64',
      'REP Harper Lane 20 22 22 64',
      'Cast Votes 128',
      // 10-11. Washington: trustee + underfilled board 1/3 (2 unfilled)
      'Washington Township Trustee',
      'Vote For 1',
      'REP Logan Pierce 100 100 111 311',
      'Cast Votes 311',
      'Washington Township Board Member',
      'Vote For 3',
      'REP Emery Shaw 75 80 80 235',
      'Cast Votes 235',
      // 12-13. Wayne: contested trustee (2/1) + contested board (6/3) including a WRAPPED surname!
      'Wayne Township Trustee',
      'Vote For 1',
      'REP Parker Cole 1450 1500 1500 4450',
      'DEM Blair Quinn 1500 1500 1517 4517',
      'Cast Votes 8967',
      'Wayne Township Board Member',
      'Vote For 3',
      'REP One Rep 1000 1100 1178 3278',
      'REP Two Rep 1000 1067 1100 3167',
      'REP Three Rep 1041 1100 1100 3241',
      'DEM Four',
      'WrappedName 1100 1100 1183 3383',
      'DEM Five Dem 1100 1100 1165 3365',
      'DEM Six Dem 1100 1138 1200 3438',
      'Cast Votes 19872',
    ];
    // Add 9 remaining equal-list townships (18 contests: 9 trustees + 9 boards = 31 total contests!)
    const equalTowns = [
      'Abington',
      'Center',
      'Dalton',
      'Franklin',
      'Jackson',
      'Jefferson',
      'New Garden',
      'Perry',
      'Webster',
    ];
    for (const town of equalTowns) {
      lines.push(
        `${town} Township Trustee`,
        'Vote For 1',
        `REP ${town} Trustee 100 50 50 200`,
        'Cast Votes 200',
        `${town} Township Board Member`,
        'Vote For 3',
        `REP ${town} One 40 30 30 100`,
        `REP ${town} Two 40 30 30 100`,
        `REP ${town} Three 40 30 30 100`,
        'Cast Votes 300',
      );
    }

    const parsed = parseInWayneCumulativeTownships(lines);
    expect(parsed.contests).toHaveLength(31);
    expect(parsed.arithmeticErrors).toBe(0);
    // 2 no-candidate trustees (Boston, Clay = 2) + 3 underfilled boards (Boston 2 + Harrison 1 + Washington 2 = 5) = 7 unfilled!
    expect(parsed.totalUnfilledBallotOpportunities).toBe(7);
    // Every contest is unofficial with ZERO seated holders!
    expect(new Set(parsed.contests.map((c) => c.stage))).toEqual(new Set(['unofficial']));
    expect(new Set(parsed.contests.map((c) => c.certified))).toEqual(new Set([false]));
    expect(new Set(parsed.contests.map((c) => c.seatedHolders.length))).toEqual(new Set([0]));
    // Greene Township is strictly held — NO forced join onto Green Township!
    expect(parsed.heldGreeneContests).toHaveLength(2);
    expect(parsed.heldGreeneContests.every((c) => c.township === 'Greene')).toBe(true);
    // Wayne Township Assessor binds strictly to census:164217!
    const assessor = parsed.contests.find((c) => c.role === 'assessor');
    expect(assessor?.joinDisposition).toBe('wayne_township_assessor_census_164217');
    // Wrapped surname joined cleanly!
    const wayneBoard = parsed.contests.find(
      (c) => c.township === 'Wayne' && c.role === 'board_member',
    );
    expect(wayneBoard?.candidates.some((c) => c.name === 'Four WrappedName')).toBe(true);
  });
});
