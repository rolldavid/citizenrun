import { describe, expect, it } from 'vitest';

import { officeDepthOf } from '@/lib/view-models/depth';

import * as officeFixtures from './office.fixtures';
import { officeReady } from './office.fixtures';
import type { OfficeReadyData, OfficeViewModel } from './office.types';

/** The points of an outline written with absolute M, L and Z commands. */
function pointsOf(svg: string): [number, number][] {
  return [...svg.matchAll(/[ML]\s*(-?\d+)\s+(-?\d+)/gu)].map((match) => [
    Number(match[1]),
    Number(match[2]),
  ]);
}

function dataOf(vm: OfficeViewModel): OfficeReadyData {
  if (vm.status !== 'ready') throw new Error('expected a ready fixture');
  return vm.data;
}

describe('the office fixtures', () => {
  it('are the states of the office page', () => {
    expect(Object.keys(officeFixtures).sort()).toEqual(
      [
        'officeLoading',
        'officePast',
        'officePastAll',
        'officePastAlone',
        'officePastFailed',
        'officePastListed',
        'officePastLoading',
        'officeRoles',
        'officeRolesStale',
        'officeGaps',
        'officeError',
        'officeOffline',
        'officeStale',
        'officeNotFound',
        'officeReady',
        'officeMapStill',
        'officeMapApproximate',
        'officeMapNoOutline',
        'officeMapSpecial',
        'officeMapLongName',
        'officeSignedOut',
        'officeAllUnknown',
        'officePayNotKnown',
        'officePayYears',
        'officeDeadlineNotKnown',
        'officeLowConfidence',
        'officeDeadlineConflict',
        'officeDeadlineSoon',
        'officeNotOpenYet',
        'officeClosed',
        'officeNoElection',
        'officeNoDateWindow',
        'officePlaceholder',
        'officeMinimal',
        'officeRecordComplete',
        'officeRecordPartial',
        'officeRetired',
        'officeEnded',
        'officeEndedFollowed',
        'officeEndedNoSuccessor',
        'officeTermEnded',
        'officeNobodyKnown',
        'officeHoldersNotKnown',
        'officeNameChecked',
        'officeNameAged',
        'officeNameResult',
        'officeLastBallot',
        'officeCouncil',
        'officeCouncilDays',
        'officeCouncilFigures',
        'officeBoardDays',
        'officeCouncilMixed',
        'officeVacant',
        'officeVacantNoQuote',
        'officeCouncilListed',
        'officeIncoming',
        'officeIncomingBegan',
        'officeIncomingBoard',
        'officeIncomingRunoff',
        'officeNoVoteHeld',
        'officeResultSeats',
        'officeIncomingAlone',
        'officeContactPoints',
        'officeContactMany',
        'officeContactPhoneOnly',
        'officeContactLinkOnly',
        'officeContactNotKnown',
        'officeBoard',
        'officeSeatsNotKnown',
        'officeApproximate',
        'officeMembersOnly',
        'officePartySelection',
        'officeCandidates',
        'officeCandidatesCommittee',
        'officeCandidateNoDate',
        'officeCandidatesShowAll',
        'officeCandidateReport',
        'officeCandidatesSignedOut',
        'officeRunning',
        'officeDeclaredRunners',
        'officeDeclaredRunnersMany',
        'officeCandidatesAndDeclared',
        'officeSingleIssue',
        'officeLoggedOut',
        'officeLoggedOutPlaceholder',
        'officeLongName',
        'officeTextScale',
        'officeReportSending',
        'officeReportSent',
        'officeReportError',
        'officeReportLinkInvalid',
        'officePrimaryDecides',
        'officeEntrenched',
        'officeFundingPointers',
        'officePointersOff',
        'officeRecordPointer',
        'officeRecordPointerNoIssues',
        'officeTrackRecords',
        'officeRaceOutside',
        'officeRaceOutsideMany',
        'officeRaceOutsideNotKnown',
        'officeRaceMoney',
        'officeRaceMoneyMixed',
        'officeRaceMoneyNotKnown',
        'officePosts',
        'officeReportSheet',
        'officeShareDialog',
        'officeShareMenu',
        'officeDepthReady',
        'officePayUpTo',
        'officePayAtLeast',
        'officePartyConflict',
        'officeFusion',
        'officeDerivedFacts',
        'officeTermLimited',
        'officeDisputedPay',
        'officeRetention',
        'officeJudgePartisan',
        'officeTurnoutAdults',
        'officeTurnoutConflict',
        'officeFilingInWords',
        'officeElectionOffice',
        'officePresident',
        'officePresidentNextVote',
        'officePresidentStatesNotKnown',
        'officeVicePresident',
        'officePrecinctSeat',
        'officeStaleFacts',
        'officeDepthTextScale',
        'officeWinAllKnown',
        'officeWinSomeUnknown',
        'officeWinSwitchedOff',
        'officeWinStale',
        'officePositionsModel',
        'officePositionsTemplate',
        'officeRunSteps',
        'officeRunNoObligations',
        'officeSupportLinks',
        'officeWinTextScale',
      ].sort(),
    );
  });

  it('every listed person carries the same Funding pointer, or none does', () => {
    const pointed = dataOf(officeFixtures.officeFundingPointers);
    const listed = [
      ...pointed.office.officeholders.map((each) => each.fundingPointer),
      ...pointed.office.candidates.map((each) => each.fundingPointer),
    ];
    expect(listed).toHaveLength(3);
    expect(listed).toEqual([{ cycle: 2026 }, { cycle: 2026 }, { cycle: 2026 }]);
    // The page's own entries hold the candidacies the office sent, pointers included.
    expect(pointed.candidates.entries.map((each) => each.candidacy)).toEqual(
      pointed.office.candidates,
    );
    const off = dataOf(officeFixtures.officePointersOff);
    expect(
      [...off.office.officeholders, ...off.office.candidates].map((each) => each.fundingPointer),
    ).toEqual([...off.office.officeholders, ...off.office.candidates].map(() => null));
  });

  it('only the incumbent carries a record pointer, above the same Funding pointer as the others', () => {
    for (const [vm, issuesCounted] of [
      [officeFixtures.officeRecordPointer, 3],
      [officeFixtures.officeRecordPointerNoIssues, null],
    ] as const) {
      const { office } = dataOf(vm);
      expect(office.officeholders.map((each) => each.recordPointer)).toEqual([
        { countedVotes: 48, issuesCounted },
      ]);
      expect(office.candidates.map((each) => each.recordPointer)).toEqual([null, null]);
      expect(
        [...office.officeholders, ...office.candidates].map((each) => each.fundingPointer),
      ).toEqual([{ cycle: 2026 }, { cycle: 2026 }, { cycle: 2026 }]);
    }
  });

  it('the ready office carries every score with its inputs', () => {
    const { office, where } = dataOf(officeFixtures.officeReady);
    expect(office).toMatchObject({
      impact: 72,
      impactMode: 'personal',
      headlineIssueId: 'property-taxes',
      ease: 64,
      easeConfidence: 'medium',
      opportunity: 46,
      votesToWin: 2100,
      votesLow: 1050,
      votesHigh: 3150,
      votesEstimated: true,
      votesBasis: 'estimate',
      costToRunCents: 692760,
      lean: { points: 4.2, basis: 'precinct', approximate: false },
      decidedIn: 'general',
      entrenched: false,
    });
    expect(office.headlineIssue).toMatchObject({ issueId: 'property-taxes', impactLabel: 'high' });
    expect(office.easeInputs?.map((row) => row.key)).toEqual([
      'votes_to_win',
      'uncontested',
      'open_seat',
      'margin_pct',
      'incumbent_cash',
      'ballot_cost',
      'deadline_pressure',
      'lean',
    ]);
    for (const row of office.easeInputs ?? []) {
      expect(
        row.sourceUrl === null || row.sourceUrl.startsWith('https://example.test/fixture-'),
      ).toBe(true);
    }
    expect(office.impactInputs.issues.map((each) => each.relevance)).toEqual([3, 1, 0]);
    expect(office.impactInputs).toMatchObject({
      scale: 0.75,
      pivot: 1,
      termFactor: 1,
      population: 100000,
      populationSource: 'acs',
      label: 'high',
    });
    expect(office.results.map((each) => each.contested)).toEqual([true, false]);
    expect(office.results[0]).toMatchObject({
      certified: true,
      winnerVotes: 18204,
      marginVotes: 1903,
      totalVotes: 34505,
    });
    expect(office.officeholders[0]?.cashOnHandCents).toBe(1250000);
    expect(office.effort).toMatchObject({ hours: 1151, costCents: 692760 });
    expect(office.effort?.assumptions.map((each) => each.key)).toEqual([
      'conversations_per_vote',
      'conversations_per_hour',
      'paperwork_hours',
      'dollars_per_vote',
      'dollars_floor',
      'filing_fee',
    ]);
    expect(office.outline).not.toBeNull();
    expect(where.onOpen).not.toBeNull();
  });

  it('the score states differ where their names say', () => {
    expect(dataOf(officeFixtures.officePrimaryDecides).office).toMatchObject({
      partisan: true,
      lean: { points: 17, basis: 'precinct_2020_county_swing', approximate: true },
      decidedIn: 'primary',
    });
    const entrenched = dataOf(officeFixtures.officeEntrenched);
    expect(entrenched.office.entrenched).toBe(true);
    expect(entrenched.office.results.map((each) => each.contested)).toEqual([false, false]);
    expect(entrenched.office.officeholders[0]?.since).toBe('2014-11-15');
    expect(entrenched.officeholders[0]?.holder.since).toBe('2014-11-15');
    const unknown = dataOf(officeFixtures.officeAllUnknown);
    expect(unknown.office).toMatchObject({
      impact: null,
      ease: null,
      easeConfidence: null,
      opportunity: null,
      votesToWin: null,
      votesLow: null,
      votesHigh: null,
      votesEstimated: null,
      votesBasis: null,
      costToRunCents: null,
      headlineIssue: null,
      easeInputs: null,
      entrenched: null,
      decidedIn: null,
      effort: null,
      results: [],
      outline: null,
      lean: { points: null, basis: null, approximate: false },
    });
    expect(unknown.office.impactInputs.issues).toEqual([]);
    expect(unknown.where.onOpen).toBeNull();
    expect(dataOf(officeFixtures.officeLowConfidence).office).toMatchObject({
      easeConfidence: 'low',
      votesEstimated: true,
    });
    const single = dataOf(officeFixtures.officeSingleIssue).office;
    expect(single.impactMode).toBe('single_issue');
    expect(single.impactInputs.issues).toEqual([
      { issueId: 'property-taxes', starred: false, a: 0.9, relevance: 3, relevanceBasis: 'quoted' },
    ]);
    const approximate = dataOf(officeFixtures.officeApproximate).office;
    expect(approximate.district.geometryQuality).not.toBe('exact');
    expect(approximate.outline).not.toBeNull();
  });

  it('the district outline is a shape that fills its box, not the box itself', () => {
    if (officeReady.status !== 'ready') {
      throw new Error('the officeReady fixture is ready');
    }
    const outline = officeReady.data.office.outline;
    expect(outline).not.toBeNull();
    const points = pointsOf(outline?.svg ?? '');
    expect(outline?.svg).toMatch(/^M[\d L]+Z$/u);
    expect(points.length).toBeGreaterThan(4);
    const xs = points.map(([x]) => x);
    const ys = points.map(([, y]) => y);
    // The bbox is square, so the shape spans the whole 1,000-unit box both ways.
    expect([Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]).toEqual([
      0, 1000, 0, 1000,
    ]);
    const corners = points.filter(([x, y]) => (x === 0 || x === 1000) && (y === 0 || y === 1000));
    expect(corners).toEqual([]);
  });

  it('the Run states and the declared runners', () => {
    expect(dataOf(officeFixtures.officeReady).actions.runState).toBe('idle');
    expect(dataOf(officeFixtures.officeNotOpenYet).actions.runState).toBe('idle');
    expect(dataOf(officeFixtures.officeClosed).actions).toMatchObject({
      runState: 'unavailable',
      runUnavailable: 'closed',
    });
    expect(dataOf(officeFixtures.officeNoElection).actions.runUnavailable).toBe('noElection');
    expect(dataOf(officeFixtures.officePlaceholder).actions.runUnavailable).toBe('placeholder');
    expect(dataOf(officeFixtures.officeRetired).actions.runUnavailable).toBe('retired');
    const running = dataOf(officeFixtures.officeRunning);
    expect(running.actions).toMatchObject({ runState: 'running', following: true });
    expect(running.office.viewer).toMatchObject({ running: true, following: true });
    expect(running.office.viewer.declarationId).not.toBeNull();

    const two = dataOf(officeFixtures.officeDeclaredRunners);
    expect(two.candidates.total).toBe(0);
    expect(two.declaredRunners.total).toBe(2);
    expect(two.declaredRunners.onShowAll).toBeNull();
    expect(two.declaredRunners.entries.map((each) => each.entry.user.handle)).toEqual([
      'test_ames',
      'test_bell',
    ]);
    expect(two.declaredRunners.entries.map((each) => each.entry.user.name)).toEqual([
      'Ames Fixture',
      null,
    ]);
    expect(two.office.declaredRunnersCount).toBe(2);

    const many = dataOf(officeFixtures.officeDeclaredRunnersMany);
    expect(many.declaredRunners.entries).toHaveLength(20);
    expect(many.declaredRunners.total).toBe(23);
    expect(many.declaredRunners.onShowAll).not.toBeNull();
    expect(many.declaredRunners.entries[19]?.entry.user.name).toBe('Runner 20 Fixture');

    const both = dataOf(officeFixtures.officeCandidatesAndDeclared);
    expect(both.candidates.entries).toHaveLength(1);
    expect(both.declaredRunners.entries.map((each) => each.entry.href)).toEqual([
      '/c/cruz-fixture',
    ]);
  });

  it('every ready state closes its overlays and offers Share alone in its menu', () => {
    for (const [name, vm] of Object.entries(officeFixtures)) {
      if (vm.status !== 'ready') continue;
      const data = vm.data;
      expect(data.share, name).not.toBeNull();
      expect(data.shareMenu.open, name).toBe(name === 'officeShareMenu');
      expect(data.repostFlow?.target ?? null, name).toEqual(
        name === 'officeShareDialog' ? { kind: 'office', officeId: data.office.id } : null,
      );
      expect(data.repostFlow === null, name).toBe(!data.signedIn);
      expect(data.block.target, name).toBeNull();
      expect(data.menu.onShare, name).not.toBeNull();
      expect(
        [
          data.menu.onWhy,
          data.menu.onHide,
          data.menu.onReport,
          data.menu.onBlock,
          data.menu.onRemoveTag,
          data.menu.onDelete,
        ],
        name,
      ).toEqual([null, null, null, null, null, null]);
      if (name !== 'officeReportSheet' && name !== 'officeCandidateReport') {
        expect(data.report.target, name).toBeNull();
      }
      // The logged-out pages draw the posts grid, so its no-snippet wrapper is captured.
      if (!['officePosts', 'officeLoggedOut', 'officeLoggedOutPlaceholder'].includes(name)) {
        expect(data.posts, name).toBeNull();
      }
    }
  });

  it('draws the posts block and the report sheet on a declared runner', () => {
    const posts = dataOf(officeFixtures.officePosts).posts;
    expect(posts?.items).toHaveLength(6);
    // More to load: Show more is offered.
    expect(posts?.status).toBe('ready');
    for (const cell of posts?.items ?? []) {
      expect(cell.href).toBe(`/p/${cell.post.id}`);
      expect(cell.post.media.length).toBeGreaterThan(0);
    }

    const sheet = dataOf(officeFixtures.officeReportSheet);
    const [runner] = sheet.declaredRunners.entries;
    expect(sheet.report).toMatchObject({
      target: { type: 'declaration', id: runner?.declaration.id },
      status: 'idle',
    });
  });

  it('lists filed candidates from public filings', () => {
    const four = dataOf(officeFixtures.officeCandidates);
    expect(four.candidates.entries.map((each) => each.entry.person.name)).toEqual([
      'Fixture Candidate Lee',
      'Fixture Candidate Ortiz',
      'Fixture Candidate Park',
      'Fixture Candidate Reyes',
    ]);
    expect(four.candidates.entries.map((each) => each.candidacy.status)).toEqual([
      'filed',
      'qualified',
      'committee_registered',
      'withdrawn',
    ]);
    expect(four.candidates.entries.map((each) => each.entry.href)).toEqual([
      '/c/fixture-candidate-lee',
      '/c/fixture-candidate-ortiz',
      '/c/fixture-candidate-park',
      '/c/fixture-candidate-reyes',
    ]);
    expect(four.candidates.entries.map((each) => each.candidacy.filedOn)).toEqual([
      '2027-03-02',
      '2027-02-20',
      null,
      '2027-02-25',
    ]);
    expect(four.candidates.entries.map((each) => each.entry.person.claimed)).toEqual([
      true,
      false,
      false,
      false,
    ]);
    expect(four.candidates.total).toBe(4);
    expect(four.candidates.onShowAll).toBeNull();
    expect(four.signedIn).toBe(true);
    expect(four.candidates.entries.every((each) => each.entry.onToggleFollow !== null)).toBe(true);
    expect(four.declaredRunners.entries.map((each) => each.entry.user.handle)).toEqual([
      'test_ames',
    ]);

    const committee = dataOf(officeFixtures.officeCandidatesCommittee);
    expect(committee.candidates.entries.map((each) => each.candidacy.status)).toEqual([
      'committee_registered',
    ]);
    const noDate = dataOf(officeFixtures.officeCandidateNoDate);
    expect(
      noDate.candidates.entries.map((each) => [each.candidacy.status, each.candidacy.filedOn]),
    ).toEqual([['filed', null]]);

    const showAll = dataOf(officeFixtures.officeCandidatesShowAll);
    expect(showAll.candidates.entries).toHaveLength(4);
    expect(showAll.candidates.total).toBe(27);
    expect(showAll.candidates.onShowAll).not.toBeNull();

    const report = dataOf(officeFixtures.officeCandidateReport);
    expect(report.report).toMatchObject({
      target: { type: 'candidacy', id: four.candidates.entries[0]?.candidacy.id },
      status: 'idle',
    });

    const visitor = dataOf(officeFixtures.officeCandidatesSignedOut);
    expect(visitor.signedIn).toBe(false);
    expect(visitor.fieldReport).toBeNull();
    expect(
      [...visitor.candidates.entries, ...visitor.officeholders].map(
        (each) => each.entry.onToggleFollow,
      ),
    ).toEqual([...visitor.candidates.entries, ...visitor.officeholders].map(() => null));
    expect(visitor.candidates.entries).toHaveLength(4);
  });
});

describe('the office depth fixtures', () => {
  it('every ready state carries the depth facts of its own office', () => {
    for (const [name, vm] of Object.entries(officeFixtures)) {
      if (vm.status !== 'ready') continue;
      expect(vm.data.depth, name).toEqual(officeDepthOf(vm.data.office));
    }
  });

  it('every holder and candidate row is built from the office', () => {
    for (const [name, vm] of Object.entries(officeFixtures)) {
      if (vm.status !== 'ready') continue;
      const { office, officeholders } = vm.data;
      if (vm.data.depth.holders.length === 0) continue;
      expect(
        officeholders.map((each) => each.holder.person.id),
        name,
      ).toEqual(office.officeholders.map((each) => each.person.id));
    }
  });

  it('draws each depth case', () => {
    const ready = dataOf(officeFixtures.officeDepthReady);
    expect(ready.depth.pay.max.value).toBe(6000000);
    expect(ready.depth.holders[0]?.termEndsOn.value).toBe('2027-01-04');
    expect(ready.depth.results[0]?.turnout).toEqual({
      rateBp: 3100,
      basis: 'registered',
      base: 111300,
      baseYear: 2024,
      disputed: null,
    });
    expect(dataOf(officeFixtures.officePayUpTo).depth.pay.amount.value).toBeNull();
    expect(dataOf(officeFixtures.officePartyConflict).depth.holders[0]?.party.disputed).toBe(true);
    expect(dataOf(officeFixtures.officeFusion).depth.holders[0]?.party.fusion).toEqual([
      'working_families',
    ]);
    expect(
      dataOf(officeFixtures.officeDerivedFacts).depth.holders[0]?.since.proof?.derivedFrom?.kind,
    ).toBe('result');
    expect(dataOf(officeFixtures.officeDisputedPay).depth.pay.amount.proof?.conflict).toHaveLength(
      1,
    );
    const retention = dataOf(officeFixtures.officeRetention).depth;
    expect(retention.results[0]?.retention).toEqual({ yes: 71000, no: 29000, retained: true });
    expect(retention.holders[0]?.retentionNext).toBe('2028-11-07');
    expect(retention.holders[0]?.party.partisan).toBe(false);
    expect(dataOf(officeFixtures.officeJudgePartisan).depth.holders[0]?.party.party).toBe(
      'republican',
    );
    expect(dataOf(officeFixtures.officeTurnoutAdults).depth.results[0]?.turnout?.basis).toBe(
      'adults',
    );
    expect(dataOf(officeFixtures.officePresident).depth.electoral).toMatchObject({
      votesToWin: 270,
      total: 538,
    });
    expect(dataOf(officeFixtures.officeVicePresident).office.officeTypeId).toBe(
      'us-vice-president',
    );
    expect(dataOf(officeFixtures.officePrecinctSeat).depth.partySeat).toMatchObject({
      party: 'democratic',
      precinctLabel: 'Precinct 4-12',
    });
    const stale = dataOf(officeFixtures.officeStaleFacts).depth;
    expect(stale.pay.amount.proof).toMatchObject({ stale: true, asOf: '2026-03-02' });
    expect(stale.proofs['hoursPerWeek']?.stale).toBe(true);
    expect(stale.budget.cents.proof).toMatchObject({ stale: true });
    expect(stale.budget.cents.proof?.conflict).toHaveLength(1);
    expect(dataOf(officeFixtures.officeDepthTextScale).depth.holders[0]?.party.party).toBe(
      'working_families_party_of_the_zz_state',
    );
  });

  it('every depth office is invented and its sources are not real pages', () => {
    const invented = {
      officeDepthReady: officeFixtures.officeDepthReady,
      officePresident: officeFixtures.officePresident,
      officePresidentNextVote: officeFixtures.officePresidentNextVote,
      officeVicePresident: officeFixtures.officeVicePresident,
      officeRetention: officeFixtures.officeRetention,
      officePrecinctSeat: officeFixtures.officePrecinctSeat,
    };
    for (const [name, vm] of Object.entries(invented)) {
      const { office } = dataOf(vm);
      expect(['ZZ', 'US']).toContain(office.state);
      for (const meta of Object.values(office.fieldMeta)) {
        const host =
          meta?.sourceUrl === null || meta === undefined ? null : new URL(meta.sourceUrl).hostname;
        if (host !== null)
          expect(host.endsWith('.example') || host === 'example.test', name).toBe(true);
      }
    }
  });

  it('the logged-out pages carry the public footer and leave nothing a visitor cannot use', () => {
    const loggedOut = dataOf(officeFixtures.officeLoggedOut);
    expect(loggedOut.signedIn).toBe(false);
    expect(loggedOut.fieldReport).toBeNull();
    expect(loggedOut.repostFlow).toBeNull();
    expect(loggedOut.office.viewer).toEqual({
      following: false,
      bookmarked: false,
      running: false,
      declarationId: null,
    });
    expect(loggedOut.singleIssue).not.toBeNull();
    expect(loggedOut.userContentPending).toBe(false);
    expect(loggedOut.declaredRunners.entries.length).toBeGreaterThan(0);
    expect(loggedOut.posts?.items.length).toBeGreaterThan(0);
    const next = new URL(loggedOut.publicPage?.signUpHref ?? '', 'http://app.test').searchParams;
    expect(next.get('next')).toBe(`/office/${loggedOut.office.slug}`);
    expect(loggedOut.publicPage?.qr).toMatchObject({ appStoreUrl: null, playStoreUrl: null });

    const vm = officeFixtures.officeLoggedOutPlaceholder;
    expect(vm.status === 'ready' && vm.refreshing).toBe(true);
    const placeholder = dataOf(vm);
    expect(placeholder.userContentPending).toBe(true);
    expect(placeholder.declaredRunners).toEqual({ entries: [], total: 0, onShowAll: null });
    expect(placeholder.office.declaredRunners).toEqual([]);
    expect(placeholder.office.declaredRunnersCount).toBe(0);
    expect(placeholder.posts).toEqual(loggedOut.posts);
    expect(placeholder.publicPage).not.toBeNull();
  });

  it('every other state is a signed-in or phone page with no public footer', () => {
    for (const [name, vm] of Object.entries(officeFixtures)) {
      if (vm.status !== 'ready' || name.startsWith('officeLoggedOut')) continue;
      expect(vm.data.publicPage, name).toBeNull();
      expect(vm.data.userContentPending, name).toBe(false);
    }
  });
});
