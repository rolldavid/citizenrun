import { describe, expect, it } from 'vitest';
import type { ParseContext, ContestOffice } from '../../filings/types.ts';
import { scriptedRun } from '../dataset.fixtures.ts';
import { resolveResultContest } from './contest.ts';
import { runStateResults } from './index.ts';
import {
  nycRecaps,
  nycSource,
  parseNycCanvassersMinutesMotions,
  readNycRecap,
  reconcileNycFinanceBallotMember,
  reconcileNycSpecialElectionProof,
} from './nyc.ts';
import { ResultsFormatError } from './types.ts';

const day = '2025-11-04';
type Scope = (typeof nycRecaps)[number];
function scopeAt(i: number) {
  const s = nycRecaps[i];
  if (!s) throw new Error('missing recap');
  return s;
}
const mayor = scopeAt(0),
  council = scopeAt(10);
function office(s: Scope, i: number): ContestOffice {
  return {
    slug: 'ny-zz-civic-' + String(i),
    title: s.title,
    jurisdictionKey: 'census:194805',
    districtKey: s.district,
    officeTypeId: s.type,
    seats: 1,
    placeholder: false,
  };
}
const now = new Date('2026-12-20T16:00:00Z');
const context: ParseContext = {
  today: '2026-12-20',
  checkedAt: now.toISOString(),
  state: 'NY',
  jurisdictions: [],
  districts: [],
  offices: nycRecaps.map(office),
  elections: [],
  tracks: [],
  officeholders: [],
};

// Synthetic votes. The district-wide row must equal all of its subdivisions.
function mockRows(s: Scope) {
  const groups = s.subtotals?.map((c) => c + ' County') ?? [
    'Assembly District 5',
    'Assembly District 7',
  ];
  const total =
    'Total for ' + s.office + ' (' + s.area + ')' + (s.county ? ' - ' + s.county + ' County' : '');
  const heading =
    'Statement and Return Report for Certification\nGeneral Election 2025 - 11/04/2025 ' +
    (s.county ? s.county + ' County' : 'Crossover') +
    ' - All Parties and Independent Bodies ' +
    s.office +
    ' ' +
    s.area +
    ' Vote for 1';
  return [...groups, total].flatMap((group) => {
    const multiplier = group === total ? groups.length : 1;
    return [
      ['Public Counter', 13],
      ['Manually Counted Emergency', 0],
      ['Absentee / Military', 3],
      ['Affidavit', 2],
      ['Fixture One (Blue)', 5],
      ['Fixture One  (Other)', 4],
      ['Fixture Two (Gold)', 7],
      ['Omit Name (Write-In)', 1],
    ].map(([name, n], i) => {
      const r = Array<string>(s.county ? 26 : 23).fill('');
      r[2] = heading;
      r[3] = group;
      r[4] = String(name);
      r[5] = String(Number(n) * multiplier);
      if (!i)
        r.splice(
          6,
          6,
          'Total Ballots',
          String(18 * multiplier),
          'Less - Inapplicable Federal/Special Presidential Ballots',
          '0',
          'Total Applicable Ballots',
          String(18 * multiplier),
        );
      if (i >= 4) r.splice(12, 2, 'Total Votes', String(17 * multiplier));
      r[14] = 'Unrecorded';
      r[15] = String(multiplier);
      r[s.county ? 18 : 17] =
        'We certify this statement to be correct, on Tuesday, December 2, 2025.';
      return r;
    });
  });
}
function csv(rows: string[][]) {
  return Buffer.from(
    rows.map((row) => row.map((x) => '"' + x.replaceAll('"', '""') + '"').join(',')).join('\r\n'),
  );
}
describe('NYC district-wide certified canvasses', () => {
  it('reconciles modes and boroughs, combines fusion lines and retains only an aggregate of write-ins', () => {
    const t = readNycRecap(csv(mockRows(mayor)), day, mayor.url);
    expect(t.candidates).toEqual([
      { name: 'Fixture One', votes: 45, partyText: null, writeIn: false },
      { name: 'Fixture Two', votes: 35, partyText: 'Gold', writeIn: false },
    ]);
    expect(t.writeInTotal).toBe(5);
    expect(JSON.stringify(t)).not.toContain('Omit Name');
    expect(resolveResultContest('NY', t, day, mayor.url, context, nycSource)).toMatchObject({
      kind: 'general',
      officeSlug: 'ny-zz-civic-0',
      electionKey: null,
    });
  });
  it('checks the 61 canonical scopes, including four cross-borough council districts', () => {
    expect(new Set(nycRecaps.map((s) => s.url)).size).toBe(61);
    expect(nycRecaps.filter((s) => s.type === 'city-council' && s.subtotals !== null)).toHaveLength(
      4,
    );
    expect(mayor.url).toMatch(/00000100000Citywide%20Mayor%20Citywide%20Recap[.]csv$/u);
    expect(council.url).toContain(
      '00101100001New%20York%20Member%20of%20the%20City%20Council%201st%20Council%20District',
    );
    for (const s of nycRecaps) {
      const t = readNycRecap(csv(mockRows(s)), day, s.url);
      expect(resolveResultContest('NY', t, day, s.url, context, nycSource)).not.toBeNull();
    }
  });
  it('withholds a different contest, date, changed district, placeholder and ambiguous office', () => {
    const b = csv(mockRows(mayor));
    const t = readNycRecap(b, day);
    expect(() => readNycRecap(b, '2025-11-05')).toThrow(ResultsFormatError);
    for (const url of [mayor.url + '?part=1', council.url]) {
      expect(() => readNycRecap(b, day, url)).toThrow(ResultsFormatError);
      expect(resolveResultContest('NY', t, day, url, context, nycSource)).toBeNull();
    }
    const original = office(mayor, 0);
    for (const offices of [
      [original, office(mayor, 1)],
      [{ ...original, seats: 2 }],
      [{ ...original, placeholder: true }],
      [{ ...original, districtKey: 'tiger:place:3600000' }],
    ]) {
      expect(
        resolveResultContest('NY', t, day, mayor.url, { ...context, offices }, nycSource),
      ).toBeNull();
    }
  });
  it('refuses partial recaps and inconsistent ballots, statements, subtotals and candidate totals', () => {
    const valid = mockRows(council);
    for (const rows of [
      valid.slice(8),
      valid.slice(0, -1),
      valid.concat(valid),
      ...[
        [0, 5, '12'],
        [0, 7, '19'],
        [0, 8, 'other ballots'],
        [0, 15, '2'],
        [4, 13, '18'],
        [4, 4, 'Fixture A (Blue)'],
        [5, 5, '05'],
        [3, 18, 'unofficial'],
        [3, 3, 'Assembly District 99'],
      ].map(([i, j, x]) =>
        valid.map((row, k) => (k === i ? row.map((v, h) => (h === j ? String(x) : v)) : row)),
      ),
    ]) {
      expect(() => readNycRecap(csv(rows), day, council.url)).toThrow(ResultsFormatError);
    }
  });
  it('retries only missing recaps on a regular run, then serves the complete year without downloads', async () => {
    const scopes = new Map(nycRecaps.map((s) => [s.url, s]));
    let missing = true;
    const { ctx, fetcher } = scriptedRun((url) => {
      const s = scopes.get(url);
      if (!s) throw new Error('unexpected request');
      if (s === mayor && missing) return { kind: 'error', status: 404, reason: 'http_status' };
      return { kind: 'body', contentType: 'text/csv', body: csv(mockRows(s)) };
    }, now);
    const input = {
      parseContext: context,
      certificationByElectionKey: new Map<string, string>(),
      sources: [nycSource],
    };
    const partial = await runStateResults(ctx, 'NY', { ...input, history: { fromYear: 2025 } });
    expect(partial.rows).toHaveLength(60);
    expect(partial.check.passed).toBe(false);
    missing = false;
    const complete = await runStateResults(ctx, 'NY', input);
    expect(complete.rows).toHaveLength(61);
    expect(complete.rows.every((row) => row.certified)).toBe(true);
    expect(complete.rows.find((r) => r.source_url === mayor.url)).toMatchObject({
      winner_votes: 45,
      margin_votes: 10,
      total_votes: 85,
    });
    expect(fetcher.requests).toHaveLength(62);
    expect(fetcher.requests.at(-1)?.url).toBe(mayor.url);
    expect((await runStateResults(ctx, 'NY', input)).rows).toEqual(complete.rows);
    expect(fetcher.requests).toHaveLength(62);
  });

  it('CR-50: recovers District 44 special certificate and recertification motions independently of missing 404 recap and keeps terminated finance committees on ballot tracks', () => {
    const minutes = [
      'Motion to reopen the 44th Council District March 25, 2025 Special Election, confirm audit, and unanimously adopt the revised canvass.',
      '',
      'Motion to reopen the 51st Council District April 29, 2025 Special Election and adopt the revised canvass.',
    ].join('\n');

    const motions = parseNycCanvassersMinutesMotions(minutes, '2025-05-13');
    expect(motions).toHaveLength(2);
    expect(motions.map((m) => [m.district, m.meetingDate, m.action])).toEqual([
      [44, '2025-05-13', 'revised_canvass_adopted'],
      [51, '2025-05-13', 'revised_canvass_adopted'],
    ]);

    const d44Motion = motions.find((m) => m.district === 44) ?? null;
    const proof = reconcileNycSpecialElectionProof({
      district: 44,
      specialElectionDate: '2025-03-25',
      specialCycle: '2025A',
      contestListEntries: [
        { financeRef: '336', matchQuality: 'full_name' },
        { financeRef: '338', matchQuality: 'surname_only' },
      ],
      councilCertificate: {
        fileId: 'M 0120-2025',
        receiptDate: '2025-04-24',
        attachmentHttpStatus: 410,
        publicTitleAvailable: true,
      },
      canvassersMotion: d44Motion,
      resultsRecapHttpStatus: 404,
      currentDirectoryMatchesCertificate: true,
    });
    expect(proof).toEqual({
      district: 44,
      specialElectionDate: '2025-03-25',
      specialCycle: '2025A',
      matchedFinanceRefs: ['336'],
      heldSurnameOnlyRefs: ['338'],
      certificateFileId: 'M 0120-2025',
      certificateReceivedDate: '2025-04-24',
      certificateAttachmentStatus: 410,
      swearingInInferredFromReceipt: false,
      recertificationDate: '2025-05-13',
      resultsRecapStatus: 404,
      voteTotalsKnown: false,
      revisionDeltaKnown: false,
      subsequentGeneralBackfillsSpecialVotes: false,
      currentMemberVerified: true,
    });

    // District 3 May 21-22 terminated committee still appears on June 23 Democratic primary;
    // general fusion party lines never overwrite personal member affiliation; surname-only diffs stay in review.
    const d3Terminated = reconcileNycFinanceBallotMember({
      candidateName: 'Alex Rivera',
      officeSlug: 'ny-new-york-city-council-member-district-3',
      cycle: '2026',
      financeRegistration: { terminated: true },
      onPrimaryRcvRecap: true,
      generalBallotPartyLines: ['Democratic', 'Working Families'],
      directoryMemberName: 'Alex M. Rivera',
    });
    expect(d3Terminated).toMatchObject({
      financeRegistered: true,
      financeTerminated: true,
      financeTerminationRemovesFromBallot: false,
      onPrimaryBallot: true,
      winnerInferredFromRcvRoundOne: false,
      generalBallotLines: ['Democratic', 'Working Families'],
      memberAffiliationTransferredFromBallotLine: false,
      directoryMatchStatus: 'review_candidate',
    });
  });
});
