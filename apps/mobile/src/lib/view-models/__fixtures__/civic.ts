import type { DeclarationDetail, FieldMeta, OfficeSummary } from '@citizenrun/shared';

// An invented office for the screens that list offices: the County Treasurer of Fixture County in
// the state ZZ. Its figures are the reference card's; nothing here is a real place or office.

const CHECKED_AT = '2026-11-09T12:00:00.000Z';

function fixtureProof(sourceUrl: string, quote: string): FieldMeta {
  return { sourceUrl, quote, confidence: 'medium', checkedAt: CHECKED_AT, ruleCitation: null };
}

/** One OfficeSummary with every key of the shape filled; `overrides` replaces whole keys. */
export function fixtureOfficeSummary(overrides: Partial<OfficeSummary> = {}): OfficeSummary {
  return {
    id: '01890000-0000-7000-8000-000000000301',
    slug: 'zz-fixture-county-county-treasurer',
    title: 'County Treasurer',
    officeTypeId: 'county-treasurer',
    level: 'county',
    electorate: 'public',
    state: 'ZZ',
    jurisdiction: {
      id: '01890000-0000-7000-8000-000000000302',
      name: 'Fixture County',
      kind: 'county',
      state: 'ZZ',
      website: 'https://example.test/fixture-county',
      timezone: 'America/New_York',
    },
    district: {
      id: '01890000-0000-7000-8000-000000000303',
      tileId: 1,
      name: 'Fixture County',
      level: 'county',
      geometryQuality: 'exact',
    },
    outline: null,
    placeholder: false,
    completeness: null,
    partisan: true,
    seats: 1,
    bodySize: null,
    seatsUpNext: null,
    payAnnualCents: 5290000,
    payKind: 'salary',
    payAmountCents: 5290000,
    payPeriod: 'year',
    hoursPerWeek: 20,
    fitsDayJob: null,
    fullTime: false,
    signaturesRequired: null,
    filingFeeCents: 5000,
    costToRunCents: null,
    ease: null,
    easeConfidence: null,
    impact: null,
    impactMode: 'personal',
    impactIssueId: null,
    opportunity: null,
    votesToWin: null,
    votesLow: null,
    votesHigh: null,
    votesEstimated: null,
    nextElection: {
      id: '01890000-0000-7000-8000-000000000304',
      electionDate: '2027-04-06',
      kind: 'general',
      party: null,
    },
    filingDeadline: { date: '2027-03-05', time: null, timezone: 'America/New_York' },
    filingStatus: 'open',
    headlineIssueId: 'property-taxes',
    issues: [{ issueId: 'property-taxes', relevance: 3 }],
    featuredOfficeholder: null,
    featuredHolderSince: null,
    openSeat: null,
    lastResult: null,
    fieldMeta: {
      payAnnualCents: fixtureProof(
        'https://example.test/fixture-county/budget',
        'The treasurer is paid $52,900 a year.',
      ),
      filingDeadline: fixtureProof(
        'https://example.test/fixture-county/elections',
        'Filing closes on March 5.',
      ),
    },
    retiredAt: null,
    viewer: { following: false, bookmarked: false, running: false, declarationId: null },
    ...overrides,
  };
}

/**
 * E-RUN-01's answer for a new declaration on this office: not public, no ballot line chosen, and a
 * plan with nothing known yet. `declarationId` names the declaration.
 */
export function fixtureDeclarationDetail(
  office: OfficeSummary,
  declarationId = '01890000-0000-7000-8000-000000000391',
): DeclarationDetail {
  const createdAt = '2026-11-15T17:00:00.000Z';
  return {
    declaration: {
      id: declarationId,
      office: { ...office, viewer: { ...office.viewer, running: true, declarationId } },
      electionId: null,
      ballotLine: null,
      isPublic: false,
      nameInAlerts: false,
      announcedAt: null,
      hiddenAt: null,
      endedAt: null,
      candidacyId: null,
      createdAt,
      stepsDone: 0,
      petition: null,
      filed: false,
      publicListed: false,
    },
    plan: {
      declarationId,
      generatedAt: createdAt,
      state: office.state,
      ballotLine: null,
      ballotLineOptions: [],
      election: null,
      track: null,
      incumbentTrack: null,
      phase: office.filingStatus,
      eligibility: { checks: null, hatchActNotice: false },
      steps: [],
      whereToFile: { value: null, meta: null },
      fee: { value: null, meta: null },
      signatures: { required: { value: null, meta: null }, rowsPerSheet: null, sheetsToPrint: null },
      petition: { required: null, collected: null, updatedAt: null, due: null },
      costToRun: {
        filingFeeCents: null,
        effort: null,
        notarizationCents: null,
        requiredAdsCents: null,
        campaignFundsChildcare: null,
      },
      winNumber: {
        votesToWin: null,
        votesLow: null,
        votesHigh: null,
        votesEstimated: null,
        decidedIn: null,
      },
      trainingLinks: [],
      deadlineConflict: null,
      lowestConfidence: null,
      noticeKey: 'common:confirmBeforeFiling',
      filed: false,
    },
  };
}
