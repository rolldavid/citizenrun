import { describe, expect, it } from 'vitest';
import {
  makeElection,
  makeExtras,
  makeHolder,
  makeMeta,
  makeOffice,
  makeTrack,
} from './__fixtures__/zz-route.fixtures.ts';
import {
  evaluateCandidacy,
  evaluateOpportunity,
  evaluateRoute,
  evaluateTenure,
} from './evaluate.ts';
import type { Cell, RouteResult } from './evaluate.ts';

function cell(cells: readonly Cell[], id: string): Cell {
  const found = cells.find((item) => item.requirement === id);
  if (found === undefined) {
    throw new Error(`no cell ${id}`);
  }
  return found;
}

function route(result: RouteResult, id: string): Cell {
  return cell(result.cells, id);
}

describe('evaluateRoute', () => {
  it('supports a route with every requirement sourced on its own track', () => {
    const election = makeElection();
    const result = evaluateRoute(
      makeOffice(),
      election,
      election.tracks[0] ?? makeTrack(),
      makeExtras(),
    );
    expect(result.applicable).toBe(true);
    expect(result.supported).toBe(true);
    expect(
      result.cells.filter((item) => item.status !== 'usable' && item.status !== 'inapplicable'),
    ).toEqual([]);
    expect(route(result, 'run.cost').alternative).toBe('fee');
    expect(route(result, 'run.cost').quality).toBe('direct');
  });

  it('counts a sourced zero fee as a value, not as missing', () => {
    const track = makeTrack({ feeCents: 0 });
    const result = evaluateRoute(
      makeOffice(),
      makeElection({ tracks: [track] }),
      track,
      makeExtras(),
    );
    expect(route(result, 'run.cost')).toMatchObject({ status: 'usable', alternative: 'fee' });
    expect(result.supported).toBe(true);
  });

  it('never borrows a fee from the office summary for a track with none', () => {
    const track = makeTrack({
      feeCents: null,
      fieldMeta: { opensOn: makeMeta(), closesOn: makeMeta(), whereToFile: makeMeta() },
    });
    const office = makeOffice({
      whereToFile: 'Office-level clerk',
      fieldMeta: { filingFeeCents: makeMeta(), whereToFile: makeMeta() },
    });
    const result = evaluateRoute(office, makeElection({ tracks: [track] }), track, makeExtras());
    expect(route(result, 'run.cost').status).toBe('missing');
    expect(route(result, 'run.cost').reasons).toEqual([
      'fee:feeCents:missing',
      'petition:signatures:missing',
      'petition:petitionDue:missing',
    ]);
    expect(result.supported).toBe(false);
  });

  it('takes the petition path when the track states signatures and a due date but no fee', () => {
    const track = makeTrack({
      feeCents: null,
      signatures: 250,
      petitionDue: '2027-05-25',
      fieldMeta: {
        opensOn: makeMeta(),
        closesOn: makeMeta(),
        whereToFile: makeMeta(),
        signatures: makeMeta(),
        petitionDue: makeMeta(),
      },
    });
    const result = evaluateRoute(
      makeOffice(),
      makeElection({ tracks: [track] }),
      track,
      makeExtras(),
    );
    expect(route(result, 'run.cost')).toMatchObject({ status: 'usable', alternative: 'petition' });
    expect(result.supported).toBe(true);
  });

  it('accepts an online portal as the way to obtain the documents when no form is on file', () => {
    const election = makeElection();
    const track = election.tracks[0] ?? makeTrack();
    const withoutForms = evaluateRoute(
      makeOffice(),
      election,
      track,
      makeExtras({ forms: [], method: null }),
    );
    expect(route(withoutForms, 'run.documents').status).toBe('missing');
    expect(route(withoutForms, 'run.documents').reasons).toEqual([
      'form:forms:none_for_route',
      'portal:method:missing',
    ]);
    const portal = evaluateRoute(
      makeOffice(),
      election,
      track,
      makeExtras({ forms: [], method: 'portal' }),
    );
    expect(route(portal, 'run.documents')).toMatchObject({
      status: 'usable',
      alternative: 'portal',
    });
    expect(portal.supported).toBe(true);
  });

  it('does not take a portal without a sourced place to file', () => {
    const track = makeTrack({
      whereToFile: null,
      fieldMeta: { opensOn: makeMeta(), closesOn: makeMeta(), feeCents: makeMeta() },
    });
    const result = evaluateRoute(
      makeOffice(),
      makeElection({ tracks: [track] }),
      track,
      makeExtras({ forms: [], method: 'portal' }),
    );
    expect(route(result, 'run.authority').status).toBe('missing');
    expect(route(result, 'run.documents').status).toBe('blocked');
    expect(route(result, 'run.documents').reasons[0]).toBe('depends:run.authority');
  });

  it('reads unmeasured, not missing, when nobody looked for the forms or the method', () => {
    const election = makeElection();
    const result = evaluateRoute(
      makeOffice(),
      election,
      election.tracks[0] ?? makeTrack(),
      makeExtras({ forms: null, method: null, steps: null }),
    );
    expect(route(result, 'run.documents').status).toBe('unmeasured');
    expect(route(result, 'run.pre_filing').status).toBe('unmeasured');
    expect(result.supported).toBe(false);
  });

  it('marks a date disputed when the election records a conflict for the same track and field', () => {
    const track = makeTrack();
    const election = makeElection({
      tracks: [track],
      deadlineConflict: [
        {
          track: 'independent',
          field: 'closes_on',
          computed: { value: '2027-06-02', ruleCitation: 'Fixture rule' },
          scraped: {
            value: '2027-06-01',
            sourceUrl: 'https://elections.example/calendar',
            quote: 'Fixture quote.',
            checkedAt: '2027-03-01T12:00:00.000Z',
          },
        },
      ],
    });
    const result = evaluateRoute(makeOffice(), election, track, makeExtras());
    expect(route(result, 'run.dates')).toMatchObject({
      status: 'disputed',
      reasons: ['closesOn:conflict'],
    });
    const other = makeTrack({ id: '00000000-0000-4000-8000-000000000102', track: 'write_in' });
    const unaffected = evaluateRoute(
      makeOffice(),
      { ...election, tracks: [track, other] },
      other,
      makeExtras({ ballotLine: 'write_in' }),
    );
    expect(route(unaffected, 'run.dates').status).toBe('usable');
  });

  it('needs the zone once a source states the closing hour', () => {
    const track = makeTrack({
      closesTime: '17:00',
      timezone: null,
      fieldMeta: {
        opensOn: makeMeta(),
        closesOn: makeMeta(),
        closesTime: makeMeta(),
        feeCents: makeMeta(),
        whereToFile: makeMeta(),
      },
    });
    const result = evaluateRoute(
      makeOffice(),
      makeElection({ tracks: [track] }),
      track,
      makeExtras(),
    );
    expect(route(result, 'run.dates')).toMatchObject({
      status: 'missing',
      reasons: ['timezone:missing'],
    });
  });

  it('marks a rule-computed date derived and a past-target proof stale', () => {
    const track = makeTrack({
      basis: 'computed',
      fieldMeta: {
        opensOn: makeMeta({ stale: true }),
        feeCents: makeMeta(),
        whereToFile: makeMeta(),
      },
    });
    const result = evaluateRoute(
      makeOffice(),
      makeElection({ tracks: [track] }),
      track,
      makeExtras(),
    );
    expect(route(result, 'run.dates')).toMatchObject({
      status: 'stale',
      reasons: ['opensOn:past_target'],
      quality: 'derived',
    });
  });

  it('blocks every requirement of a placeholder office behind its seat', () => {
    const election = makeElection();
    const result = evaluateRoute(
      makeOffice({ placeholder: true }),
      election,
      election.tracks[0] ?? makeTrack(),
      makeExtras(),
    );
    expect(route(result, 'run.seat')).toMatchObject({
      status: 'missing',
      reasons: ['placeholder'],
    });
    expect(route(result, 'run.election').status).toBe('blocked');
    expect(route(result, 'run.qualifications').status).toBe('blocked');
  });

  it('keeps the post-filing reports out of the route verdict', () => {
    const election = makeElection();
    const result = evaluateRoute(
      makeOffice(),
      election,
      election.tracks[0] ?? makeTrack(),
      makeExtras({ financeReports: null }),
    );
    expect(route(result, 'run.post_filing').status).toBe('unmeasured');
    expect(result.supported).toBe(true);
  });

  it('treats every track but the incumbent’s as inapplicable to a retention election', () => {
    const independent = makeTrack();
    const incumbent = makeTrack({ id: '00000000-0000-4000-8000-000000000103', track: 'incumbent' });
    const election = makeElection({ kind: 'retention', tracks: [independent, incumbent] });
    const closed = evaluateRoute(makeOffice(), election, independent, makeExtras());
    expect(closed.applicable).toBe(false);
    expect(closed.supported).toBe(false);
    expect(new Set(closed.cells.map((item) => item.status))).toEqual(new Set(['inapplicable']));
    const own = evaluateRoute(makeOffice(), election, incumbent, makeExtras({ ballotLine: null }));
    expect(own.applicable).toBe(true);
  });
});

describe('evaluateOpportunity', () => {
  it('counts mutually exclusive routes once each and the opportunity once', () => {
    const independent = makeTrack();
    const party = makeTrack({ id: '00000000-0000-4000-8000-000000000104', track: 'party_primary' });
    const writeIn = makeTrack({
      id: '00000000-0000-4000-8000-000000000105',
      track: 'write_in',
      feeCents: null,
      fieldMeta: { opensOn: makeMeta(), closesOn: makeMeta(), whereToFile: makeMeta() },
    });
    const election = makeElection({ tracks: [independent, party, writeIn] });
    const result = evaluateOpportunity(makeOffice(), election, () =>
      makeExtras({ ballotLine: null }),
    );
    expect(result).toMatchObject({ status: 'supported', applicableRoutes: 3, supportedRoutes: 2 });
    expect(result.routes.map((item) => [item.track, item.supported])).toEqual([
      ['independent', true],
      ['party_primary', true],
      ['write_in', false],
    ]);
  });

  it('counts two tracks of the same kind as one route', () => {
    const first = makeTrack();
    const second = makeTrack({ id: '00000000-0000-4000-8000-000000000106' });
    const result = evaluateOpportunity(
      makeOffice(),
      makeElection({ tracks: [first, second] }),
      () => makeExtras(),
    );
    expect(result.routes).toHaveLength(2);
    expect(result).toMatchObject({ applicableRoutes: 1, supportedRoutes: 1 });
  });

  it('gives a retention election no route a newcomer can take', () => {
    const incumbent = makeTrack({ track: 'incumbent' });
    const result = evaluateOpportunity(
      makeOffice(),
      makeElection({
        kind: 'retention',
        tracks: [makeTrack({ id: '00000000-0000-4000-8000-000000000107' }), incumbent],
      }),
      () => makeExtras(),
    );
    expect(result).toMatchObject({
      status: 'inapplicable',
      applicableRoutes: 0,
      supportedRoutes: 0,
    });
  });

  it('says no route when the election has no track at all', () => {
    const result = evaluateOpportunity(makeOffice(), makeElection({ tracks: [] }), () =>
      makeExtras(),
    );
    expect(result).toMatchObject({ status: 'no_route', applicableRoutes: 0 });
  });
});

describe('evaluateTenure', () => {
  it('reads a null funding pointer behind a hidden gate as withheld, not missing', () => {
    const cells = evaluateTenure(makeHolder({ fundingPointer: null }), {
      record: 'shown',
      funding: 'hidden',
    });
    expect(cell(cells, 'funding.pointer')).toMatchObject({
      status: 'withheld',
      reasons: ['gate:hidden'],
    });
    expect(cell(cells, 'record.pointer').status).toBe('usable');
  });

  it('reads a null pointer behind an open gate as missing and behind an unknown gate as unmeasured', () => {
    expect(
      cell(
        evaluateTenure(makeHolder({ fundingPointer: null }), { record: 'shown', funding: 'shown' }),
        'funding.pointer',
      ).status,
    ).toBe('missing');
    expect(
      cell(
        evaluateTenure(makeHolder({ fundingPointer: null }), {
          record: 'shown',
          funding: 'unknown',
        }),
        'funding.pointer',
      ).status,
    ).toBe('unmeasured');
  });

  it('flags a pointer sent while its gate says hidden', () => {
    const cells = evaluateTenure(makeHolder(), { record: 'hidden', funding: 'shown' });
    expect(cell(cells, 'record.pointer')).toMatchObject({
      status: 'disputed',
      reasons: ['gate:hidden_with_pointer'],
    });
  });

  it('keeps the holder, record and funding cells apart', () => {
    const cells = evaluateTenure(makeHolder({ termEnd: null, fieldMeta: { since: makeMeta() } }), {
      record: 'shown',
      funding: 'shown',
    });
    expect(cells.map((item) => [item.dimension, item.requirement, item.status])).toEqual([
      ['holder', 'holder.occupant', 'usable'],
      ['holder', 'holder.term', 'missing'],
      ['record', 'record.pointer', 'usable'],
      ['funding', 'funding.pointer', 'usable'],
    ]);
  });
});

describe('evaluateCandidacy', () => {
  const link = {
    kind: 'donate',
    url: 'https://campaign.example/give',
    sourceKind: 'state_list',
    sourceUrl: 'https://elections.example/list',
    reachable: true,
    checkedAt: '2027-03-01T12:00:00.000Z',
  } as const;

  it('counts a filed candidacy with a reachable link where tools are on', () => {
    const cells = evaluateCandidacy(
      { status: 'filed', sourceUrl: 'https://elections.example/list', campaignLinks: [link] },
      'shown',
    );
    expect(cells.map((item) => item.status)).toEqual(['usable', 'usable']);
  });

  it('never reads a committee registration alone as a candidacy', () => {
    const cells = evaluateCandidacy(
      { status: 'committee_registered', sourceUrl: null, campaignLinks: [link] },
      'shown',
    );
    expect(cell(cells, 'support.candidacy').status).toBe('unknown');
    expect(cell(cells, 'support.action').status).toBe('blocked');
  });

  it('withholds the action where candidate tools are off and reports unreachable links as missing', () => {
    expect(
      cell(
        evaluateCandidacy(
          {
            status: 'qualified',
            sourceUrl: 'https://elections.example/list',
            campaignLinks: [link],
          },
          'hidden',
        ),
        'support.action',
      ).status,
    ).toBe('withheld');
    const broken = evaluateCandidacy(
      {
        status: 'qualified',
        sourceUrl: 'https://elections.example/list',
        campaignLinks: [{ ...link, reachable: false }],
      },
      'shown',
    );
    expect(cell(broken, 'support.action')).toMatchObject({
      status: 'missing',
      reasons: ['links:unreachable'],
    });
  });
});
