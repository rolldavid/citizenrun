import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  BIDDEFORD_DIRECTORY_URL,
  BIDDEFORD_ELECTION_NOTICE_URL,
  CHESTER_ELECTIONS_URL,
  LYNNFIELD_RUNNING_URL,
  MA_EARLY_CLERK_WINDOWS,
  ME_BIDDEFORD_WARDS,
  SOURCE_IDS,
  parseBiddefordWardElectionNotice,
  parseMaEarlyClerkNotice,
  readMaEarlyClerkWindows,
  readMeBiddefordWards,
  requireWriteInAcceptance,
} from './me-ma-ward-and-early-papers.ts';
import { rowCarriesContact } from './types.ts';

function mockStreamContext(
  responses: Readonly<Record<string, string>>,
  today = '2026-12-30',
): RunContext {
  return {
    today,
    fetcher: {
      stream: async (
        req: { url: string; transientStream?: boolean },
        sink: (body: AsyncIterable<Uint8Array>) => Promise<'done' | 'abort'>,
      ) => {
        const html = responses[req.url];
        if (html === undefined) {
          return { kind: 'error' as const, status: 404, reason: 'http_status' as const };
        }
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
}

describe('me-ma-ward-and-early-papers (CR-18)', () => {
  it('exports expected SOURCE_IDS and DirectorySource metadata', () => {
    expect(SOURCE_IDS).toEqual(['me-biddeford-wards', 'ma-early-clerk-windows']);
    expect(ME_BIDDEFORD_WARDS.key).toBe('me-biddeford-wards');
    expect(MA_EARLY_CLERK_WINDOWS.key).toBe('ma-early-clerk-windows');
  });

  it('models 14 Biddeford ward positions with zero seated holders on blank write-ins, refuses town extrapolation, and separates Mayor + 9-member Council', () => {
    // Maine 21-A § 501 city-by-city rule: never extrapolate elected wardens/clerks to towns.
    const townRefused = parseBiddefordWardElectionNotice({
      municipality: 'Kennebunk',
      municipalityKind: 'town',
      electionDate: '2025-11-04',
      sourceUrl: BIDDEFORD_ELECTION_NOTICE_URL,
      readOn: '2026-12-30',
    });
    expect(townRefused.ok).toBe(false);
    if (townRefused.ok) return;
    expect(townRefused.reason).toBe('town_not_elected_under_me_21a_501');

    // Blank nomination log + write-in ballot lines must fail requireWriteInAcceptance.
    expect(
      requireWriteInAcceptance({
        ward: 1,
        role: 'Warden',
        candidateName: 'Alice Rivera',
        kind: 'ballot_write_in_line',
        evidenceDate: '2025-11-04',
      }),
    ).toBe(false);
    expect(
      requireWriteInAcceptance({
        ward: 1,
        role: 'Warden',
        candidateName: 'Alice Rivera',
        kind: 'write_in_acceptance',
        evidenceDate: '2025-11-12',
      }),
    ).toBe(true);

    const parsed = parseBiddefordWardElectionNotice({
      municipality: 'Biddeford',
      municipalityKind: 'city',
      electionDate: '2025-11-04',
      sourceUrl: BIDDEFORD_ELECTION_NOTICE_URL,
      readOn: '2026-12-30',
      printedWardCandidates: [
        { ward: 1, role: 'Warden', candidateName: null, writeInOnly: true },
        { ward: 1, role: 'Ward Clerk', candidateName: null, writeInOnly: true },
      ],
      writeInEvidence: [
        // Ballot write-in line alone must NOT seat anyone!
        {
          ward: 2,
          role: 'Warden',
          candidateName: 'Unaccepted Person',
          kind: 'ballot_write_in_line',
          evidenceDate: '2025-11-04',
        },
      ],
      mayor: {
        holderName: 'Alice Rivera',
        swornOn: '2025-12-02',
        termYears: 2,
      },
      councilMembers: [
        { seat: 'Ward 1', holderName: 'Devon Carter' },
        { seat: 'Ward 2', holderName: 'Jordan Patel' },
        { seat: 'Ward 3', holderName: 'Morgan Ellis' },
        {
          seat: 'Ward 4',
          holderName: 'Taylor Brooks',
          replacedAfterResignation: true,
          resignationDate: '2026-08-04',
          oathDate: null,
        },
        { seat: 'Ward 5', holderName: 'Casey Quinn' },
        { seat: 'Ward 6', holderName: 'Riley Morgan' },
        { seat: 'Ward 7', holderName: 'Avery Chen' },
        { seat: 'At-Large 1', holderName: 'Quinn Mercer' },
        { seat: 'At-Large 2', holderName: 'Rowan Diaz' },
      ],
    });

    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.wardPositions).toHaveLength(14);
    expect(parsed.seatedWardHoldersCount).toBe(0);
    expect(
      parsed.wardPositions.every((p) => p.holder === null && p.seatStatus === 'unseated_write_in'),
    ).toBe(true);
    expect(parsed.mayor?.holder.full).toBe('Alice Rivera');
    expect(parsed.mayor?.termStart).toBe('2025-12-02');
    expect(parsed.mayor?.termYears).toBe(2);
    expect(parsed.councilMembers).toHaveLength(9);
    const ward4 = parsed.councilMembers.find((m) => m.seat === 'Ward 4');
    expect(ward4?.replacedAfterResignation).toBe(true);
    expect(ward4?.oathDate).toBeNull();
    expect(parsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
  });

  it('seats a Biddeford ward holder ONLY when explicit write-in acceptance, oath, or appointment is provided', () => {
    const parsed = parseBiddefordWardElectionNotice({
      municipality: 'Biddeford',
      municipalityKind: 'city',
      electionDate: '2025-11-04',
      sourceUrl: BIDDEFORD_ELECTION_NOTICE_URL,
      readOn: '2026-12-30',
      writeInEvidence: [
        {
          ward: 3,
          role: 'Warden',
          candidateName: 'Skyler Bennett',
          kind: 'oath',
          evidenceDate: '2025-12-01',
        },
        {
          ward: 5,
          role: 'Ward Clerk',
          candidateName: 'Harper Lin',
          kind: 'appointment',
          evidenceDate: '2026-01-10',
        },
      ],
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.seatedWardHoldersCount).toBe(2);
    const w3 = parsed.wardPositions.find((p) => p.ward === 3 && p.role === 'Warden');
    expect(w3?.holder?.full).toBe('Skyler Bennett');
    expect(w3?.oathDate).toBe('2025-12-01');
    const w5 = parsed.wardPositions.find((p) => p.ward === 5 && p.role === 'Ward Clerk');
    expect(w5?.holder?.full).toBe('Harper Lin');
    expect(w5?.seatedBy).toBe('appointment');
  });

  it('parses Lynnfield MA early clerk notice separating incumbent_service from candidate_filing and capturing the 2027 calendar', () => {
    const lynnfieldHtml = `<!doctype html><html><body>
      <h1>Running for Office in Lynnfield</h1>
      <p>The Annual Town Election will be held April 13, 2027. Nomination papers will be available January 7, 2027 at 8:30 a.m. Candidates need 50 valid signatures. Last day to submit nomination papers is February 23, 2027 at 5:00 p.m. Last day for objections and withdrawals is March 11, 2027 at 5:00 p.m.</p>
      <table>
        <tr><th>Office</th><th>Term</th><th>Current Holder</th></tr>
        <tr><td>Select Board</td><td>3-year term</td><td>Alice Rivera</td></tr>
        <tr><td>Board of Assessors</td><td>3-year term</td><td>Devon Carter</td></tr>
        <tr><td>School Committee</td><td>3-year term</td><td>Jordan Patel, Morgan Ellis</td></tr>
        <tr><td>Library Trustee</td><td>3-year term</td><td>Taylor Brooks, Casey Quinn</td></tr>
        <tr><td>Planning Board</td><td>5-year term</td><td>Riley Morgan</td></tr>
        <tr><td>Town Moderator</td><td>1-year term</td><td>Avery Chen</td></tr>
        <tr><td>Housing Authority</td><td>5-year term</td><td>Quinn Mercer</td></tr>
      </table>
    </body></html>`;

    const parsed = parseMaEarlyClerkNotice(lynnfieldHtml, {
      town: 'Lynnfield',
      county: 'Essex',
      cycleYear: 2027,
      sourceUrl: LYNNFIELD_RUNNING_URL,
      readOn: '2026-12-30',
    });

    expect(parsed.calendar.electionDate).toBe('2027-04-13');
    expect(parsed.calendar.papersOpenAt).toBe('2027-01-07T08:30:00');
    expect(parsed.calendar.signaturesRequired).toBe(50);
    expect(parsed.calendar.submissionsDueAt).toBe('2027-02-23T17:00:00');
    expect(parsed.calendar.objectionsWithdrawalsDueAt).toBe('2027-03-11T17:00:00');

    // Nine current names listed as incumbent_service, ZERO candidateFilings!
    expect(parsed.incumbentService).toHaveLength(9);
    expect(parsed.incumbentService[0]?.kind).toBe('incumbent_service');
    expect(parsed.incumbentService[0]?.candidacyStatus).toBe('unknown');
    expect(parsed.candidateFilings).toHaveLength(0);
    expect(parsed.totalOpenPositions).toBe(9);
    expect(
      parsed.incumbentService.find((i) => i.officeTitle === 'Board of Assessors')
        ?.needsBodyLevelReview,
    ).toBe(true);
  });

  it('parses Chester MA May 1, 2027 notice keeping 2-year vs 3-year Water Commissioner separate, 2 Library Trustees, Electric Light Commissioner, and paid_unspecified asterisks', () => {
    const chesterHtml = `<!doctype html><html><body>
      <h1>2027 Annual Town Election</h1>
      <p>The Annual Town Election will be held May 1, 2027. Nomination papers are due March 12, 2027.</p>
      <ul>
        <li>Select Board* - 3-year term</li>
        <li>Board of Assessors* - 3-year term</li>
        <li>Water Commissioner* - 3-year term</li>
        <li>Water Commissioner* - 2-year term</li>
        <li>2 Library Trustees - 3-year term</li>
        <li>Electric Light Commissioner* - 3-year term</li>
        <li>Board of Health - 3-year term</li>
        <li>Town Moderator* - 1-year term</li>
        <li>* Indicates paid position</li>
      </ul>
    </body></html>`;

    const parsed = parseMaEarlyClerkNotice(chesterHtml, {
      town: 'Chester',
      county: 'Hampden',
      cycleYear: 2027,
      sourceUrl: CHESTER_ELECTIONS_URL,
      readOn: '2026-12-30',
    });

    expect(parsed.calendar.electionDate).toBe('2027-05-01');
    expect(parsed.calendar.submissionsDueAt).toBe('2027-03-12');
    expect(parsed.totalOpenPositions).toBe(9);

    const waterOpenings = parsed.openings.filter((o) => o.officeTitle === 'Water Commissioner');
    expect(waterOpenings).toHaveLength(2);
    expect(waterOpenings.map((o) => o.termYears).sort()).toEqual([2, 3]);
    expect(waterOpenings.every((o) => o.compensationSignal === 'paid_unspecified')).toBe(true);
    expect(waterOpenings[0]?.compensationAmount).toBeNull();

    const library = parsed.openings.find((o) => o.officeTitle === 'Library Trustees');
    expect(library?.openSeats).toBe(2);
    expect(library?.compensationSignal).toBe('unspecified');

    const electric = parsed.openings.find((o) => o.officeTitle === 'Electric Light Commissioner');
    expect(electric?.openSeats).toBe(1);
    expect(electric?.compensationSignal).toBe('paid_unspecified');
    expect(electric?.compensationAmount).toBeNull();
  });

  it('executes live readers readMeBiddefordWards and readMaEarlyClerkWindows via transient streaming', async () => {
    const biddefordHtml = `<html><body><ul>
      <li>Mayor: Alice Rivera (2025-12-02)</li>
      <li>City Councilor - Ward 4: Taylor Brooks (replacement after resignation)</li>
      <li>Ward 1 Warden: Devon Carter (oath 2025-12-01)</li>
    </ul></body></html>`;
    const lynnfieldHtml = `<html><body>
      <p>Annual Town Election April 13, 2027.</p>
      <table><tr><th>Office</th><th>Term</th><th>Current Holder</th></tr>
      <tr><td>Select Board</td><td>3-year term</td><td>Morgan Ellis</td></tr></table>
    </body></html>`;
    const chesterHtml = `<html><body>
      <p>Annual Town Election May 1, 2027. Papers due March 12, 2027.</p>
      <ul><li>Electric Light Commissioner* - 3-year term</li></ul>
    </body></html>`;

    const ctx = mockStreamContext({
      [BIDDEFORD_DIRECTORY_URL]: biddefordHtml,
      [LYNNFIELD_RUNNING_URL]: lynnfieldHtml,
      [CHESTER_ELECTIONS_URL]: chesterHtml,
    });

    const bidRes = await readMeBiddefordWards(ctx);
    expect(bidRes.kind).toBe('ok');
    if (bidRes.kind === 'ok') {
      expect(bidRes.rows.length).toBeGreaterThanOrEqual(16);
    }

    const maRes = await readMaEarlyClerkWindows(ctx);
    expect(maRes.kind).toBe('ok');
    if (maRes.kind === 'ok') {
      expect(maRes.counts.documents).toBe(2);
      expect(maRes.rows).toHaveLength(2);
    }
  });
});
