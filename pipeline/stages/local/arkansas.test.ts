import { describe, expect, it } from 'vitest';
import { nameKey, type BResult } from '@citizenrun/shared';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { parseArAacCountyHtml } from '../../sources/state-local-rosters/ar-aac-county-officers.ts';
import { directoryHolderOf, placeDirectoryRows } from '../s09-local.ts';
import { bodyOfficeOf } from './bodies.ts';
import {
  arCertified2026CountyBallot,
  arMunicipalNov2026BallotOutcomes,
  arPersonNameAgrees,
  evaluateArMunicipalCarryover,
  evaluateArkansasMunicipalHolding,
} from './arkansas.ts';

function makeResult(
  officeKey: string,
  electionDate: string,
  kind: BResult['kind'],
  candidates: { name: string; votes: number; winner: boolean }[],
): Pick<
  BResult,
  'office_key' | 'election_date' | 'kind' | 'certified' | 'candidates' | 'total_votes'
> {
  return {
    office_key: officeKey,
    election_date: electionDate,
    kind,
    certified: true,
    candidates: candidates.map((c) => ({
      name: c.name,
      party: null,
      votes: c.votes,
      percent: null,
      winner: c.winner,
    })),
    total_votes: candidates.reduce((sum, c) => sum + c.votes, 0),
  };
}

describe('Arkansas county page turnover and Quorum Court placement', () => {
  const unit = jurisdiction('census:050550', {
    name: 'Greene County',
    kind: 'county',
    state: 'AR',
    census_active: true,
  });

  const sheriffOffice = office('ar-greene-county-sheriff', {
    jurisdiction_key: unit.source_key,
    office_type_id: 'sheriff',
    title: 'Greene County Sheriff',
    seats: 1,
    district_key: 'tiger:county:05055',
  });
  const jpSlug = (n: number): string => `ar-greene-county-jp-district-${String(n)}`;
  const jpOffices = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((n) =>
    office(jpSlug(n), {
      jurisdiction_key: unit.source_key,
      office_type_id: 'county-commission',
      title: `Greene County Justice of the Peace, District ${String(n)}`,
      seats: 1,
      district_key: `tiger:jp:05055:${String(n)}`,
    }),
  );
  const allOffices = [sheriffOffice, ...jpOffices];
  const refs = allOffices.map((o) =>
    officeRef(o.slug, {
      jurisdiction_kind: 'county',
      jurisdiction_key: unit.source_key,
      office_type_id: o.office_type_id,
      template_key: o.slug,
      county_geoid: '05055',
      district_key: o.district_key,
    }),
  );
  const records = new Map(allOffices.map((o) => [o.slug, o]));
  const bodyOffices = allOffices.map(bodyOfficeOf);

  const oldCountyHtml = `
    <div class="content-grid">
      <p><strong>County Sheriff</strong><br />Morgan Vance<br />Phone: (870) 555-0100</p>
      <p><strong>Justices of the Peace</strong><br />
        Alex North, Sam Reed, Dana Cole, Taylor Mercer, Jordan Hale, Casey Park, Robin Mercer, Avery Blake, Riley Quinn, Jamie Grant, Drew Ellis</p>
    </div>
  `;

  const renewedCountyHtml = `
    <div class="content-grid">
      <p><strong>County Sheriff</strong><br />Morgan Vance<br />Phone: (870) 555-0100</p>
      <p><strong>Justices of the Peace</strong><br />
        Alex North, Sam Reed, Dana Cole, Taylor Mercer, Jordan Hale, Casey Park, Pat Sutton, Avery Blake, Riley Quinn, Jamie Grant, Drew Ellis</p>
    </div>
  `;

  it('places Quorum Court justices in exact districts before turnover and holds old pages on Jan 2 without publishing them as the new court', () => {
    const parsedDec = parseArAacCountyHtml(oldCountyHtml, 'Greene County', {
      sourceUrl: 'https://www.arcounties.org/counties/greene/',
      readOn: '2026-12-28',
    });
    expect(parsedDec).not.toBeNull();
    const decRows = (parsedDec?.rows ?? [])
      .map(directoryHolderOf)
      .filter((r) => r !== null)
      .map((r) => ({ ...r, first_seen_on: '2026-12-28' }));

    // Before turnover (2026-12-28): Sheriff + all 11 JPs placed as current.
    const decPlaced = placeDirectoryRows({
      today: '2026-12-28',
      checkedAt: '2026-12-28T12:00:00.000Z',
      units: [unit],
      rows: decRows,
      refs,
      offices: bodyOffices,
      records,
    });
    expect(decPlaced.holdings).toHaveLength(12);
    expect(decPlaced.holdings.every((h) => h.termEndedOn === undefined)).toBe(true);
    expect(decPlaced.holdings.find((h) => h.officeKey === jpSlug(4))?.name).toBe('Taylor Mercer');
    expect(decPlaced.holdings.find((h) => h.officeKey === jpSlug(7))?.name).toBe('Robin Mercer');

    // On 2027-01-02 without a known 2026 winner confirming renewal: pre-turnover rows stay held
    // with termEndedOn='2026-12-31' (never published as the current 2027-2028 court).
    const jan2Held = placeDirectoryRows({
      today: '2027-01-02',
      checkedAt: '2027-01-02T12:00:00.000Z',
      units: [unit],
      rows: decRows,
      refs,
      offices: bodyOffices,
      records,
    });
    expect(jan2Held.holdings).toHaveLength(12);
    expect(jan2Held.holdings.every((h) => h.termEndedOn === '2026-12-31')).toBe(true);

    // Cold-start post-turnover read (first_seen_on='2027-01-02') with NO known winner:
    // refused completely so an unverified old page never goes up as the new court.
    const parsedJan2Old = parseArAacCountyHtml(oldCountyHtml, 'Greene County', {
      sourceUrl: 'https://www.arcounties.org/counties/greene/',
      readOn: '2027-01-02',
    });
    const coldJan2Rows = (parsedJan2Old?.rows ?? [])
      .map(directoryHolderOf)
      .filter((r) => r !== null);
    const coldJan2Placed = placeDirectoryRows({
      today: '2027-01-02',
      checkedAt: '2027-01-02T12:00:00.000Z',
      units: [unit],
      rows: coldJan2Rows,
      refs,
      offices: bodyOffices,
      records,
    });
    expect(coldJan2Placed.holdings).toEqual([]);

    // Past 60-day hold (2027-03-02): unconfirmed pre-turnover rows expire.
    const mar2Expired = placeDirectoryRows({
      today: '2027-03-02',
      checkedAt: '2027-03-02T12:00:00.000Z',
      units: [unit],
      rows: decRows,
      refs,
      offices: bodyOffices,
      records,
    });
    expect(mar2Expired.holdings).toEqual([]);
  });

  it('promotes the whole county page to current only when a known 2026 winner stands in the right post on full-name match', () => {
    const ballot2026 = arCertified2026CountyBallot([
      // District 7 has a new November 2026 winner (Pat Sutton defeated Robin Mercer).
      makeResult('ar-greene-county-jp-district-7', '2026-11-03', 'general', [
        { name: 'Pat Sutton', votes: 1420, winner: true },
        { name: 'Robin Mercer', votes: 1105, winner: false },
      ]),
      // District 4 has a 2026 runoff leader (<50%) that must NOT count as a decided winner.
      makeResult('ar-greene-county-jp-district-4', '2026-11-03', 'general', [
        { name: 'Taylor Mercer', votes: 450, winner: true },
        { name: 'Chris Mercer', votes: 350, winner: false },
        { name: 'Jordan Lee', votes: 200, winner: false },
      ]),
    ]);

    // Strict full-name match rejects shared-surname collision between Taylor Mercer and Robin Mercer.
    expect(
      arPersonNameAgrees(
        { first: 'Taylor', middle: null, last: 'Mercer', suffix: null },
        { first: 'Robin', middle: null, last: 'Mercer', suffix: null },
      ),
    ).toBe(false);
    // Runoff leader (<50%) is excluded from known county winners.
    expect(ballot2026.winnersByOffice.has('ar-greene-county-jp-district-4')).toBe(false);
    expect(ballot2026.winnersByOffice.has('ar-greene-county-jp-district-7')).toBe(true);

    // Still-old page on 2027-01-10 (Robin Mercer still in District 7): page stays held.
    const oldJan10 = (
      parseArAacCountyHtml(oldCountyHtml, 'Greene County', {
        sourceUrl: 'https://www.arcounties.org/counties/greene/',
        readOn: '2027-01-10',
      })?.rows ?? []
    )
      .map(directoryHolderOf)
      .filter((r) => r !== null)
      .map((r) => ({ ...r, first_seen_on: '2026-12-28' }));
    const stillOld = placeDirectoryRows({
      today: '2027-01-10',
      checkedAt: '2027-01-10T12:00:00.000Z',
      units: [unit],
      rows: oldJan10,
      refs,
      offices: bodyOffices,
      records,
      arCertified2026CountyBallot: ballot2026,
    });
    expect(stillOld.holdings).toHaveLength(12);
    expect(stillOld.holdings.every((h) => h.termEndedOn === '2026-12-31')).toBe(true);

    // Renewed page on 2027-01-10 (Pat Sutton now appears in District 7 with first_seen_on='2027-01-10',
    // while unchanged incumbents keep first_seen_on='2026-12-28'): whole page is accepted as current!
    const renewedJan10 = (
      parseArAacCountyHtml(renewedCountyHtml, 'Greene County', {
        sourceUrl: 'https://www.arcounties.org/counties/greene/',
        readOn: '2027-01-10',
      })?.rows ?? []
    )
      .map(directoryHolderOf)
      .filter((r) => r !== null)
      .map((r) => ({
        ...r,
        first_seen_on: r.name === 'Pat Sutton' ? '2027-01-10' : '2026-12-28',
      }));

    const promoted = placeDirectoryRows({
      today: '2027-01-10',
      checkedAt: '2027-01-10T12:00:00.000Z',
      units: [unit],
      rows: renewedJan10,
      refs,
      offices: bodyOffices,
      records,
      arCertified2026CountyBallot: ballot2026,
    });
    expect(promoted.holdings).toHaveLength(12);
    expect(promoted.holdings.every((h) => h.termEndedOn === undefined)).toBe(true);
    expect(promoted.holdings.find((h) => h.officeKey === jpSlug(7))?.name).toBe('Pat Sutton');

    // Confirmed renewed county stays current well past March 1, 2027.
    const promotedMar15 = placeDirectoryRows({
      today: '2027-03-15',
      checkedAt: '2027-03-15T12:00:00.000Z',
      units: [unit],
      rows: renewedJan10,
      refs,
      offices: bodyOffices,
      records,
      arCertified2026CountyBallot: ballot2026,
    });
    expect(promotedMar15.holdings).toHaveLength(12);
    expect(promotedMar15.holdings.every((h) => h.termEndedOn === undefined)).toBe(true);
  });

  it('accepts March 2026 primary winners when no November general contest existed, and blocks rollover if a seat conflicts', () => {
    const ballotWithMarch = arCertified2026CountyBallot([
      makeResult('ar-greene-county-sheriff', '2026-03-03', 'primary', [
        { name: 'Casey Turner', votes: 3200, winner: true },
        { name: 'Morgan Vance', votes: 1800, winner: false },
      ]),
      makeResult('ar-greene-county-jp-district-7', '2026-11-03', 'general', [
        { name: 'Pat Sutton', votes: 1420, winner: true },
        { name: 'Robin Mercer', votes: 1105, winner: false },
      ]),
    ]);
    expect(ballotWithMarch.winnersByOffice.has('ar-greene-county-sheriff')).toBe(true);

    // Page updated JP District 7 (Pat Sutton) but STILL lists defeated Sheriff Morgan Vance -> conflict blocks rollover.
    const conflictingRows = (
      parseArAacCountyHtml(renewedCountyHtml, 'Greene County', {
        sourceUrl: 'https://www.arcounties.org/counties/greene/',
        readOn: '2027-01-12',
      })?.rows ?? []
    )
      .map(directoryHolderOf)
      .filter((r) => r !== null)
      .map((r) => ({
        ...r,
        first_seen_on: r.name === 'Pat Sutton' ? '2027-01-12' : '2026-12-28',
      }));

    const blocked = placeDirectoryRows({
      today: '2027-01-12',
      checkedAt: '2027-01-12T12:00:00.000Z',
      units: [unit],
      rows: conflictingRows,
      refs,
      offices: bodyOffices,
      records,
      arCertified2026CountyBallot: ballotWithMarch,
    });
    // Pre-turnover rows remain held; unconfirmed post-turnover Pat Sutton row is not published as current.
    expect(blocked.holdings).toHaveLength(11);
    expect(blocked.holdings.every((h) => h.termEndedOn === '2026-12-31')).toBe(true);
  });
});

describe('Arkansas municipal council and mayor turnover across January 1, 2027', () => {
  const refBySlug = new Map([
    [
      'ar-conway-city-council',
      { jurisdiction_key: 'census:122870', office_type_id: 'city-council' },
    ],
    ['ar-conway-mayor', { jurisdiction_key: 'census:122870', office_type_id: 'mayor' }],
  ]);

  const ballot = arMunicipalNov2026BallotOutcomes(
    [
      makeResult('ar-conway-city-council', '2026-11-03', 'general', [
        { name: 'Jordan Brooks', votes: 6100, winner: true },
        { name: 'Alex Carter', votes: 3900, winner: false },
      ]),
      makeResult('ar-conway-mayor', '2026-11-03', 'general', [
        { name: 'Dana Reid', votes: 9500, winner: true },
        { name: 'Sam Miller', votes: 4200, winner: false },
      ]),
    ],
    refBySlug,
  );

  it('keeps unopposed council members not on the ballot, keeps 2028+ terms, and ends only losers and printed-2026 terms', () => {
    // 1. Unopposed council member NOT on the November 2026 ballot (undated pre-2027 page):
    // NOT dropped on Jan 2! Held with termEndedOn='2026-12-31' through 2027-03-15.
    expect(
      evaluateArkansasMunicipalHolding({
        today: '2027-01-02',
        officeSlug: 'ar-conway-city-council',
        unitKey: 'census:122870',
        officeSeats: 8,
        holder: { first: 'Riley', middle: null, last: 'Vance', suffix: null },
        since: null,
        termEnd: null,
        pageUpdatedAfterTurnover: false,
        ballot,
      }),
    ).toEqual({ status: 'held', termEndedOn: '2026-12-31' });

    // Once the council page updates after Jan 1, the unopposed member becomes current immediately.
    expect(
      evaluateArkansasMunicipalHolding({
        today: '2027-01-12',
        officeSlug: 'ar-conway-city-council',
        unitKey: 'census:122870',
        officeSeats: 8,
        holder: { first: 'Riley', middle: null, last: 'Vance', suffix: null },
        since: null,
        termEnd: null,
        pageUpdatedAfterTurnover: true,
        ballot,
      }),
    ).toEqual({ status: 'current' });

    // Unchanged undated page expires after 2027-03-15.
    expect(
      evaluateArkansasMunicipalHolding({
        today: '2027-03-16',
        officeSlug: 'ar-conway-city-council',
        unitKey: 'census:122870',
        officeSeats: 8,
        holder: { first: 'Riley', middle: null, last: 'Vance', suffix: null },
        since: null,
        termEnd: null,
        pageUpdatedAfterTurnover: false,
        ballot,
      }),
    ).toEqual({ status: 'drop', reason: 'hold_expired' });

    // 2. Council member with a printed term ending in 2028 (e.g. Conway / Rogers / Bella Vista):
    // stays current on Jan 2 and past March 15 without any term-ended mark.
    expect(
      evaluateArkansasMunicipalHolding({
        today: '2027-04-01',
        officeSlug: 'ar-conway-city-council',
        unitKey: 'census:122870',
        officeSeats: 8,
        holder: { first: 'Morgan', middle: null, last: 'Hale', suffix: null },
        since: '2025-01-01',
        termEnd: '2028-12-31',
        pageUpdatedAfterTurnover: false,
        ballot,
      }),
    ).toEqual({ status: 'current' });

    // 3. Defeated council candidate: ended immediately on 2027-01-01.
    expect(
      evaluateArkansasMunicipalHolding({
        today: '2027-01-01',
        officeSlug: 'ar-conway-city-council',
        unitKey: 'census:122870',
        officeSeats: 8,
        holder: { first: 'Alex', middle: null, last: 'Carter', suffix: null },
        since: null,
        termEnd: null,
        pageUpdatedAfterTurnover: false,
        ballot,
      }),
    ).toEqual({ status: 'drop', reason: 'lost_election' });

    // 4. Council member whose page explicitly prints 2026 as term end: ended on 2027-01-01.
    expect(
      evaluateArkansasMunicipalHolding({
        today: '2027-01-01',
        officeSlug: 'ar-conway-city-council',
        unitKey: 'census:122870',
        officeSeats: 8,
        holder: { first: 'Taylor', middle: null, last: 'Shaw', suffix: null },
        since: '2025-01-01',
        termEnd: '2026',
        pageUpdatedAfterTurnover: false,
        ballot,
      }),
    ).toEqual({ status: 'drop', reason: 'printed_term_ended' });

    // 5. Winning council candidate stays current on Jan 2.
    expect(
      evaluateArkansasMunicipalHolding({
        today: '2027-01-02',
        officeSlug: 'ar-conway-city-council',
        unitKey: 'census:122870',
        officeSeats: 8,
        holder: { first: 'Jordan', middle: null, last: 'Brooks', suffix: null },
        since: null,
        termEnd: null,
        pageUpdatedAfterTurnover: false,
        ballot,
      }),
    ).toEqual({ status: 'current' });

    // 6. Future term start (e.g. Pea Ridge printing 2027-2030 in December 2026): must not fill seat early.
    expect(
      evaluateArkansasMunicipalHolding({
        today: '2026-12-27',
        officeSlug: 'ar-conway-city-council',
        unitKey: 'census:122870',
        officeSeats: 8,
        holder: { first: 'Jamie', middle: null, last: 'Quinn', suffix: null },
        since: '2027-01-01',
        termEnd: '2030-12-31',
        pageUpdatedAfterTurnover: false,
        ballot,
      }),
    ).toEqual({ status: 'drop', reason: 'future_term_start' });

    // 7. Single-seat mayor replaced by a different certified November 2026 winner (e.g. retired):
    // dropped on Jan 1 so the certified winner takes the seat.
    expect(
      evaluateArkansasMunicipalHolding({
        today: '2027-01-01',
        officeSlug: 'ar-conway-mayor',
        unitKey: 'census:122870',
        officeSeats: 1,
        holder: { first: 'Retired', middle: null, last: 'Mayor', suffix: null },
        since: null,
        termEnd: null,
        pageUpdatedAfterTurnover: false,
        ballot,
      }),
    ).toEqual({ status: 'drop', reason: 'replaced_by_winner' });
  });

  it('keeps a sitting council member who ran for mayor and lost their council seat', () => {
    // Sam Miller lost the November 2026 race for Conway Mayor (`ar-conway-mayor`),
    // NOT a city council race. With a printed council term ending in 2028 they stay current.
    expect(
      evaluateArkansasMunicipalHolding({
        today: '2027-01-05',
        officeSlug: 'ar-conway-city-council',
        unitKey: 'census:122870',
        officeSeats: 8,
        holder: { first: 'Sam', middle: null, last: 'Miller', suffix: null },
        since: '2025-01-01',
        termEnd: '2028-12-31',
        pageUpdatedAfterTurnover: false,
        ballot,
      }),
    ).toEqual({ status: 'current' });

    // Even without a printed term end on an undated council page, losing the mayor race
    // must NOT drop them from council as lost_election.
    expect(
      evaluateArkansasMunicipalHolding({
        today: '2027-01-05',
        officeSlug: 'ar-conway-city-council',
        unitKey: 'census:122870',
        officeSeats: 8,
        holder: { first: 'Sam', middle: null, last: 'Miller', suffix: null },
        since: null,
        termEnd: null,
        pageUpdatedAfterTurnover: true,
        ballot,
      }),
    ).toEqual({ status: 'current' });

    expect(
      evaluateArkansasMunicipalHolding({
        today: '2027-01-05',
        officeSlug: 'ar-conway-city-council',
        unitKey: 'census:122870',
        officeSeats: 8,
        holder: { first: 'Sam', middle: null, last: 'Miller', suffix: null },
        since: null,
        termEnd: null,
        pageUpdatedAfterTurnover: false,
        ballot,
      }),
    ).toEqual({ status: 'held', termEndedOn: '2026-12-31' });
  });
});

function requireNameKey(first: string, last: string): string {
  const key = nameKey(first, last);
  if (key === null) throw new Error(`expected name key for ${first} ${last}`);
  return key;
}

describe('evaluateArMunicipalCarryover', () => {
  it('keeps an unopposed council member who did not appear on the ballot', () => {
    const decision = evaluateArMunicipalCarryover({
      officeSlug: 'ar-pine-bluff-city-council-ward-1',
      holderFirst: 'Avery',
      holderLast: 'Holloway',
      printedTermEnd: null,
      today: '2027-01-02',
      losersByOfficeSlug: new Map(),
    });
    expect(decision).toEqual({ action: 'keep', reason: 'unopposed_or_not_on_ballot' });
  });

  it('ends a holder who lost the election for that same office once 2027 begins', () => {
    const key = requireNameKey('Jordan', 'Bramwell');
    const decision = evaluateArMunicipalCarryover({
      officeSlug: 'ar-pine-bluff-city-council-ward-2',
      holderFirst: 'Jordan',
      holderLast: 'Bramwell',
      printedTermEnd: null,
      today: '2027-01-02',
      losersByOfficeSlug: new Map([['ar-pine-bluff-city-council-ward-2', new Set([key])]]),
    });
    expect(decision).toEqual({
      action: 'end',
      reason: 'lost_election',
      endedOn: '2026-12-31',
    });
  });

  it('keeps a council member whose name only lost a different city office (such as mayor)', () => {
    const key = requireNameKey('Morgan', 'Caldwell');
    const decision = evaluateArMunicipalCarryover({
      officeSlug: 'ar-pine-bluff-city-council-ward-3',
      holderFirst: 'Morgan',
      holderLast: 'Caldwell',
      printedTermEnd: null,
      today: '2027-01-02',
      losersByOfficeSlug: new Map([['ar-pine-bluff-mayor', new Set([key])]]),
    });
    expect(decision).toEqual({ action: 'keep', reason: 'unopposed_or_not_on_ballot' });
  });

  it('ends a holder whose city page prints a 2026 term end once 2027 begins', () => {
    const decision = evaluateArMunicipalCarryover({
      officeSlug: 'ar-pine-bluff-city-council-ward-4',
      holderFirst: 'Taylor',
      holderLast: 'Kerrigan',
      printedTermEnd: '2026-12-31',
      today: '2027-01-02',
      losersByOfficeSlug: new Map(),
    });
    expect(decision).toEqual({
      action: 'end',
      reason: 'printed_term_ended',
      endedOn: '2026-12-31',
    });
  });

  it('keeps a holder whose city page prints a future term end', () => {
    const key = requireNameKey('Riley', 'Whitaker');
    const decision = evaluateArMunicipalCarryover({
      officeSlug: 'ar-pine-bluff-city-council-ward-5',
      holderFirst: 'Riley',
      holderLast: 'Whitaker',
      printedTermEnd: '2028-12-31',
      today: '2027-01-02',
      losersByOfficeSlug: new Map([['ar-pine-bluff-city-council-ward-5', new Set([key])]]),
    });
    expect(decision).toEqual({ action: 'keep', reason: 'printed_term_future' });
  });
});
