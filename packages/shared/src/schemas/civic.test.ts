import { z } from 'zod';
import { describe, expect, it } from 'vitest';
import { BallotLineSchema } from '../bundle/common.ts';
import { PartyLabelSchema } from '../party/label.ts';
import { FieldMetaSchema } from './common.ts';
import {
  BALLOT_LINE_PATTERN,
  CandidacyViewSchema,
  DeclarationDetailSchema,
  DeclarationViewPageSchema,
  DeclarationViewSchema,
  ElectionOfficeViewSchema,
  ElectionViewSchema,
  ElectoralSummarySchema,
  ElectorContestViewSchema,
  FIELD_REPORT_FIELDS,
  FieldReportInputSchema,
  FilingTrackSchema,
  FormKindSchema,
  FormViewPageSchema,
  FormViewSchema,
  JurisdictionKindSchema,
  MeetingTimeSchema,
  NOT_KNOWN_TRACK_RECORD,
  OFFICE_USER_CONTENT_KEYS,
  OfficeCandidateViewSchema,
  OfficeDetailSchema,
  OfficeLastResultSchema,
  OfficeListPageSchema,
  OfficeSortSchema,
  OfficeSummaryPageSchema,
  OfficeSummarySchema,
  PayMaxPeriodSchema,
  PaySortSchema,
  PERSON_POSITIONS_PUBLIC_MAX,
  PERSON_POSITIONS_ROW_MAX,
  PERSON_USER_CONTENT_KEYS,
  PersonDetailSchema,
  PersonPositionSchema,
  PersonSummarySchema,
  PositionSummarySchema,
  PublicDeclarationViewPageSchema,
  PublicDeclarationViewSchema,
  RelevanceBasisSchema,
  ResultViewSchema,
  RunPlanSchema,
  RunPlanStepSchema,
  SearchItemSchema,
  TrackRecordSchema,
  WIN_MONEY_HOLDERS,
  WIN_MONEY_INDUSTRIES,
  WIN_RECORD_LATEST,
  WIN_RECORD_TOPICS,
  FEC_CANDIDATES_URL,
  OfficeWinLineSchema,
  WinPathSchema,
  WinResultPartSchema,
} from './civic.ts';
import {
  candidacyViewFusionFixture,
  declarationViewFixture,
  declarationViewNullsFixture,
  electorContestViewFixture,
  fillableFormFixture,
  lastResultAdultTurnout,
  lastResultRegisteredTurnout,
  linkOnlyFormFixture,
  officeDetailWithTermEnd,
  officeSummaryElectoral,
  officeSummaryFixture,
  officeSummaryUnopposed,
  officeSummaryAtLeast,
  officeSummaryUpTo,
  officeSummaryUpToConflict,
  officeSummaryWonBy,
  officeWinLineFull,
  partyLabelNonpartisanFixture,
  partyLabelPartyFixture,
  partyLabelUnknownFixture,
  personDetailWithPartyFixture,
  personPositionsModel,
  personPositionsNone,
  personPositionsTemplate,
  personSummaryFixture,
  personSummaryWithPartyFixture,
  publicDeclarationViewFixture,
  resultRetention,
  runPlanFixture,
  userSummaryFixture,
  winLineNotKnown,
  positionSummaryFixture,
  winPathFull,
  winPathNotKnown,
  winPathWithSummary,
} from './civic.fixtures.ts';

/** The dot paths of every optional or defaulted key, walking into objects, arrays and nullables; a `fieldMeta` object's own keys and the keys inside a FieldMeta object are skipped (D-988). */
function optionalKeys(schema: z.core.$ZodType, path = ''): string[] {
  if (schema instanceof z.ZodNullable) {
    return optionalKeys(schema.unwrap(), path);
  }
  if (schema === FieldMetaSchema) {
    return [];
  }
  if (schema instanceof z.ZodArray) {
    return optionalKeys(schema.element, `${path}[]`);
  }
  if (!(schema instanceof z.ZodObject)) {
    return [];
  }
  const found: string[] = [];
  for (const [key, child] of Object.entries(schema.shape)) {
    const at = path === '' ? key : `${path}.${key}`;
    if (child instanceof z.ZodOptional || child instanceof z.ZodDefault) {
      found.push(at);
    } else if (key !== 'fieldMeta') {
      found.push(...optionalKeys(child, at));
    }
  }
  return found;
}

/** A copy of `value` with `key` left out. */
function without(value: object, key: string): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).filter(([k]) => k !== key));
}

function issuesOf(result: z.ZodSafeParseResult<unknown>) {
  return (result.error?.issues ?? []).map((issue) => ({
    path: issue.path.join('.'),
    code: issue.code,
    params: 'params' in issue ? issue.params : undefined,
  }));
}

describe('civic shapes', () => {
  it('every response key is present', () => {
    const shapes = {
      OfficeSummarySchema,
      OfficeLastResultSchema,
      ElectoralSummarySchema,
      ElectorContestViewSchema,
      OfficeDetailSchema,
      ElectionViewSchema,
      FilingTrackSchema,
      ResultViewSchema,
      PersonSummarySchema,
      PersonDetailSchema,
      CandidacyViewSchema,
      OfficeListPageSchema,
      DeclarationViewSchema,
      PublicDeclarationViewSchema,
      DeclarationDetailSchema,
      RunPlanSchema,
      RunPlanStepSchema,
      FormViewSchema,
      DeclarationViewPageSchema,
      FormViewPageSchema,
      PublicDeclarationViewPageSchema,
      OfficeSummaryPageSchema,
    };
    for (const [name, schema] of Object.entries(shapes)) {
      expect(optionalKeys(schema), name).toEqual([]);
    }
    // The walk finds an optional key where one is.
    expect(optionalKeys(z.object({ a: z.object({ b: z.string().optional() }) }))).toEqual(['a.b']);
  });

  it('the keys inside a fieldMeta object are optional', () => {
    for (const schema of [
      OfficeSummarySchema,
      OfficeDetailSchema,
      FilingTrackSchema,
      ElectorContestViewSchema,
    ]) {
      for (const child of Object.values(schema.shape.fieldMeta.shape)) {
        expect(child).toBeInstanceOf(z.ZodOptional);
      }
    }
  });

  it('office detail holds every summary key', () => {
    const detail = Object.keys(OfficeDetailSchema.shape);
    for (const key of Object.keys(OfficeSummarySchema.shape)) {
      expect(detail, key).toContain(key);
    }
    const person = Object.keys(PersonDetailSchema.shape);
    for (const key of Object.keys(PersonSummarySchema.shape)) {
      expect(person, key).toContain(key);
    }
  });

  it("office detail's fieldMeta has its 28 keys", () => {
    expect(Object.keys(OfficeDetailSchema.shape.fieldMeta.shape).sort()).toEqual(
      [
        'payAnnualCents',
        'payKind',
        'payAmountCents',
        'payPeriod',
        'payMaxCents',
        'payMaxPeriod',
        'payMaxAnnualCents',
        'payMinCents',
        'benefits',
        'hoursPerWeek',
        'fullTime',
        'meetingTimes',
        'payChangeNote',
        'filingFeeCents',
        'signaturesRequired',
        'whereToFile',
        'bodyPageUrl',
        'contactUrl',
        'seats',
        'bodySize',
        'seatsUpNext',
        'termYears',
        'termLimitTerms',
        'partisan',
        'partySelection',
        'electorateCount',
        'filingDeadline',
        'noDate',
      ].sort(),
    );
    expect(Object.keys(OfficeDetailSchema.shape.fieldMeta.shape)).toHaveLength(28);
    expect(Object.keys(OfficeSummarySchema.shape.fieldMeta.shape)).toEqual([
      'payAnnualCents',
      'payAmountCents',
      'payMaxCents',
      'payMinCents',
      'hoursPerWeek',
      'termYears',
      'filingFeeCents',
      'filingDeadline',
      'featuredHolderSince',
      'featuredHolderTermEnd',
    ]);
    expect(Object.keys(FilingTrackSchema.shape.fieldMeta.shape)).toHaveLength(8);
  });

  it('declared runners hold public declarations', () => {
    const runners = OfficeDetailSchema.shape.declaredRunners;
    expect(runners.safeParse([]).success).toBe(true);
    expect(runners.safeParse([publicDeclarationViewFixture]).success).toBe(true);
    expect(runners.safeParse([{ id: 'x' }]).success).toBe(false);
    expect(PersonDetailSchema.shape.claimedBy.safeParse(null).success).toBe(true);
    expect(PersonDetailSchema.shape.claimedBy.safeParse({ id: 'x' }).success).toBe(false);
  });

  it('the shapes have their component ids', () => {
    const ids = {
      OfficeSummary: OfficeSummarySchema,
      OfficeLastResult: OfficeLastResultSchema,
      ElectoralSummary: ElectoralSummarySchema,
      ElectorContestView: ElectorContestViewSchema,
      JurisdictionKind: JurisdictionKindSchema,
      OfficeDetail: OfficeDetailSchema,
      ElectionView: ElectionViewSchema,
      FilingTrack: FilingTrackSchema,
      ResultView: ResultViewSchema,
      PersonSummary: PersonSummarySchema,
      PersonDetail: PersonDetailSchema,
      CandidacyView: CandidacyViewSchema,
      OfficeListPage: OfficeListPageSchema,
      FieldReportInput: FieldReportInputSchema,
      MeetingTime: MeetingTimeSchema,
      FormKind: FormKindSchema,
      DeclarationView: DeclarationViewSchema,
      PublicDeclarationView: PublicDeclarationViewSchema,
      DeclarationDetail: DeclarationDetailSchema,
      ElectionOfficeView: ElectionOfficeViewSchema,
      RunPlan: RunPlanSchema,
      RunPlanStep: RunPlanStepSchema,
      FormView: FormViewSchema,
      DeclarationViewPage: DeclarationViewPageSchema,
      FormViewPage: FormViewPageSchema,
      PublicDeclarationViewPage: PublicDeclarationViewPageSchema,
      OfficeSummaryPage: OfficeSummaryPageSchema,
      PayMaxPeriod: PayMaxPeriodSchema,
      OfficeSort: OfficeSortSchema,
      RelevanceBasis: RelevanceBasisSchema,
      PaySort: PaySortSchema,
    };
    for (const [id, schema] of Object.entries(ids)) {
      expect(z.globalRegistry.get(schema)?.id).toBe(id);
    }
  });

  it('the meeting times are those L-fits-day-job reads', () => {
    expect(MeetingTimeSchema.options).toEqual(['daytime', 'evenings', 'weekends']);
  });
});

describe('pay maximums', () => {
  it('accepts the daily service period independently from a cap and the annual amount', () => {
    const day = {
      ...officeSummaryUpTo,
      payKind: 'stipend',
      payAmountCents: 12000,
      payPeriod: 'day',
      payAnnualCents: null,
    };
    expect(OfficeSummarySchema.parse(day)).toEqual(day);
    expect(OfficeSummarySchema.safeParse({ ...day, payPeriod: 'per_diem' }).success).toBe(false);
  });

  it('the up-to fixtures parse', () => {
    expect(OfficeSummarySchema.parse(officeSummaryUpTo)).toEqual(officeSummaryUpTo);
    expect(OfficeSummarySchema.parse(officeSummaryUpToConflict)).toEqual(officeSummaryUpToConflict);
    expect(officeSummaryUpToConflict.fieldMeta.payMaxCents?.conflict).toHaveLength(1);
  });

  it('a maximum is its own key and never pay', () => {
    expect(officeSummaryUpTo).toMatchObject({
      payMaxCents: 10000,
      payMaxPeriod: 'meeting',
      payMaxAnnualCents: 240000,
      payAnnualCents: null,
      payAmountCents: null,
      payPeriod: null,
    });
  });

  it('the three maximum keys sit after payPeriod and are never left out', () => {
    const keys = Object.keys(OfficeSummarySchema.shape);
    const at = keys.indexOf('payPeriod');
    expect(keys.slice(at, at + 4)).toEqual([
      'payPeriod',
      'payMaxCents',
      'payMaxPeriod',
      'payMaxAnnualCents',
    ]);
    for (const key of ['payMaxCents', 'payMaxPeriod', 'payMaxAnnualCents'] as const) {
      expect(OfficeSummarySchema.safeParse(without(officeSummaryFixture, key)).success, key).toBe(
        false,
      );
    }
  });

  it('a maximum is stated per meeting, day, month or year', () => {
    expect(PayMaxPeriodSchema.options).toEqual(['meeting', 'day', 'month', 'year']);
    const week = OfficeSummarySchema.safeParse({ ...officeSummaryUpTo, payMaxPeriod: 'week' });
    expect(week.success).toBe(false);
    expect(issuesOf(week).map((issue) => issue.path)).toEqual(['payMaxPeriod']);
    expect(
      OfficeSummarySchema.safeParse({ ...officeSummaryUpTo, payMaxCents: 100.5 }).success,
    ).toBe(false);
  });
});

describe('pay minimums and seats not known', () => {
  it('the fixture parses, and its minimum is no pay and no sort value', () => {
    expect(OfficeSummarySchema.parse(officeSummaryAtLeast)).toEqual(officeSummaryAtLeast);
    expect(officeSummaryAtLeast).toMatchObject({
      payAnnualCents: null,
      payAmountCents: null,
      payMaxCents: null,
      paySort: { cents: null, basis: null },
    });
  });

  it('a summary never leaves out the minimum or whether the seats are known', () => {
    const keys = ['payMinCents', 'payMinPeriod', 'payMinAnnualCents', 'seatsKnown'] as const;
    for (const key of keys) {
      expect(OfficeSummarySchema.safeParse(without(officeSummaryFixture, key)).success, key).toBe(
        false,
      );
    }
  });

  it('a board and a result line may leave the number of seats not known', () => {
    const board = { seats: null, bodySize: 5, seatsUpNext: null, majority: 3, partySplit: null };
    expect(OfficeDetailSchema.shape.boardControl.parse(board)).toEqual(board);
    const result = {
      kind: 'margin',
      year: 2024,
      marginVotes: 12,
      marginPoints: null,
      seats: null,
      certified: true,
    };
    expect(OfficeWinLineSchema.parse({ ...winLineNotKnown, result }).result).toEqual(result);
  });
});

describe('term end and retention', () => {
  it('the term-end and retention fixtures parse', () => {
    expect(OfficeDetailSchema.parse(officeDetailWithTermEnd)).toEqual(officeDetailWithTermEnd);
    expect(ResultViewSchema.parse(resultRetention)).toEqual(resultRetention);
  });

  it('featuredHolderTermEnd sits after featuredHolderSince and is never left out', () => {
    const keys = Object.keys(OfficeSummarySchema.shape);
    expect(keys.indexOf('featuredHolderTermEnd')).toBe(keys.indexOf('featuredHolderSince') + 1);
    expect(
      OfficeSummarySchema.safeParse(without(officeSummaryFixture, 'featuredHolderTermEnd')).success,
    ).toBe(false);
  });

  it("an officeholder's termEnd and its proof sit after since", () => {
    const holder = OfficeDetailSchema.shape.officeholders.element;
    const keys = Object.keys(holder.shape);
    expect(keys.slice(keys.indexOf('since'), keys.indexOf('since') + 3)).toEqual([
      'since',
      'termEnd',
      'fieldMeta',
    ]);
    expect(Object.keys(holder.shape.fieldMeta.shape)).toEqual(['since', 'termEnd', 'termEndedOn']);
    const seat = PersonDetailSchema.shape.seats.element;
    const seatKeys = Object.keys(seat.shape);
    expect(seatKeys.indexOf('termEnd')).toBe(seatKeys.indexOf('until') + 1);
  });

  it('a retention key on a general result view is refused (null required)', () => {
    const general = { ...resultRetention, kind: 'general' };
    expect(issuesOf(ResultViewSchema.safeParse(general))).toEqual([
      { path: 'retention', code: 'custom', params: { code: 'not_allowed' } },
    ]);
    expect(ResultViewSchema.safeParse({ ...general, retention: null }).success).toBe(true);
  });

  it('a retention result view needs its retention object', () => {
    expect(ResultViewSchema.safeParse({ ...resultRetention, retention: null }).success).toBe(false);
    expect(ResultViewSchema.safeParse(without(resultRetention, 'retention')).success).toBe(false);
    expect(
      ResultViewSchema.safeParse({
        ...resultRetention,
        retention: { yesVotes: null, noVotes: null, yesPct: null, retained: null },
      }).success,
    ).toBe(true);
  });
});

describe('the last result on an office summary', () => {
  it('a summary carries the last general result or null', () => {
    expect(OfficeSummarySchema.parse(officeSummaryFixture).lastResult).toBeNull();
    expect(OfficeSummarySchema.parse(officeSummaryWonBy).lastResult).toEqual({
      resultId: officeSummaryWonBy.lastResult?.resultId,
      electionDate: '2024-11-05',
      totalVotes: 52000,
      winnerVotes: 28700,
      marginVotes: 5400,
      marginPoints: 10.4,
      contested: true,
      nobodyElseRan: false,
      certified: true,
      sourceUrl: 'https://example.test/fixture-results',
      checkedAt: '2027-01-15T10:00:00.000Z',
      turnoutRate: null,
      turnoutBasis: null,
      turnoutDenominator: null,
      turnoutAsOf: null,
      turnoutPopulationYear: null,
      turnoutSourceUrl: null,
      turnoutConflict: null,
    });
    const unopposed = OfficeSummarySchema.parse(officeSummaryUnopposed).lastResult;
    expect(unopposed).toMatchObject({
      contested: false,
      nobodyElseRan: true,
      marginVotes: null,
      marginPoints: null,
    });
    expect(OfficeDetailSchema.shape.lastResult).toBe(OfficeSummarySchema.shape.lastResult);
  });

  it('lastResult sits after openSeat and is never left out', () => {
    const keys = Object.keys(OfficeSummarySchema.shape);
    expect(keys.indexOf('lastResult')).toBe(keys.indexOf('openSeat') + 1);
    expect(OfficeSummarySchema.safeParse(without(officeSummaryFixture, 'lastResult')).success).toBe(
      false,
    );
  });

  it('a last result without certified is refused', () => {
    const uncertified = without(officeSummaryWonBy.lastResult ?? {}, 'certified');
    const result = OfficeSummarySchema.safeParse({
      ...officeSummaryWonBy,
      lastResult: uncertified,
    });
    expect(result.success).toBe(false);
    expect(issuesOf(result).map((issue) => issue.path)).toEqual(['lastResult.certified']);
    expect(
      OfficeLastResultSchema.safeParse({ ...officeSummaryWonBy.lastResult, certified: null })
        .success,
    ).toBe(false);
  });

  it('margin points are any number; the counts are whole numbers', () => {
    const base = officeSummaryWonBy.lastResult;
    expect(OfficeLastResultSchema.safeParse({ ...base, marginPoints: 0.1 }).success).toBe(true);
    expect(OfficeLastResultSchema.safeParse({ ...base, marginVotes: 12.5 }).success).toBe(false);
    expect(OfficeLastResultSchema.safeParse({ ...base, resultId: 'not-a-uuid' }).success).toBe(
      false,
    );
    expect(OfficeLastResultSchema.safeParse({ ...base, electionDate: '2024-11' }).success).toBe(
      false,
    );
  });
});

describe('turnout on the last result', () => {
  it('the turnout fixtures parse', () => {
    expect(OfficeLastResultSchema.parse(lastResultRegisteredTurnout)).toEqual(
      lastResultRegisteredTurnout,
    );
    expect(lastResultRegisteredTurnout).toMatchObject({
      totalVotes: 12400,
      turnoutDenominator: 31000,
      turnoutRate: 40,
      turnoutBasis: 'registered',
      turnoutAsOf: '2024-10-15',
      turnoutPopulationYear: null,
    });
    expect(OfficeLastResultSchema.parse(lastResultAdultTurnout)).toEqual(lastResultAdultTurnout);
    expect(lastResultAdultTurnout).toMatchObject({
      turnoutBasis: 'adults',
      turnoutAsOf: null,
      turnoutPopulationYear: 2023,
    });
    expect(
      OfficeSummarySchema.safeParse({
        ...officeSummaryWonBy,
        lastResult: lastResultRegisteredTurnout,
      }).success,
    ).toBe(true);
  });

  it('the seven turnout keys follow checkedAt and are never left out', () => {
    const keys = Object.keys(OfficeLastResultSchema.shape);
    expect(keys.slice(keys.indexOf('checkedAt') + 1)).toEqual([
      'turnoutRate',
      'turnoutBasis',
      'turnoutDenominator',
      'turnoutAsOf',
      'turnoutPopulationYear',
      'turnoutSourceUrl',
      'turnoutConflict',
    ]);
    for (const key of keys.slice(keys.indexOf('checkedAt') + 1)) {
      expect(
        OfficeLastResultSchema.safeParse(without(lastResultRegisteredTurnout, key)).success,
      ).toBe(false);
    }
  });

  it('a basis other than registered or adults is refused', () => {
    const result = OfficeLastResultSchema.safeParse({
      ...lastResultRegisteredTurnout,
      turnoutBasis: 'voters',
    });
    expect(result.success).toBe(false);
    expect(issuesOf(result).map((issue) => issue.path)).toEqual(['turnoutBasis']);
  });

  it('a conflict names a count, a registration basis, a date and a source', () => {
    const conflict = {
      registered: 32000,
      basis: 'eavs',
      asOf: '2024-10-10',
      sourceUrl: 'https://example.test/fixture-eavs',
    } as const;
    expect(
      OfficeLastResultSchema.safeParse({
        ...lastResultRegisteredTurnout,
        turnoutConflict: conflict,
      }).success,
    ).toBe(true);
    for (const bad of [
      { ...conflict, basis: 'registered' },
      { ...conflict, registered: 31999.5 },
      { ...conflict, asOf: '2024-10' },
      without(conflict, 'sourceUrl'),
    ]) {
      expect(
        OfficeLastResultSchema.safeParse({ ...lastResultRegisteredTurnout, turnoutConflict: bad })
          .success,
      ).toBe(false);
    }
    expect(
      OfficeLastResultSchema.safeParse({ ...lastResultRegisteredTurnout, turnoutDenominator: 1.5 })
        .success,
    ).toBe(false);
  });
});

describe('the electoral college on the national offices', () => {
  it('a nation jurisdiction kind parses', () => {
    expect(JurisdictionKindSchema.parse('nation')).toBe('nation');
    expect(JurisdictionKindSchema.safeParse('country').success).toBe(false);
  });

  it('electoral sits after lastResult, is never left out, and is null on other offices', () => {
    const keys = Object.keys(OfficeSummarySchema.shape);
    expect(keys.indexOf('electoral')).toBe(keys.indexOf('lastResult') + 1);
    expect(OfficeSummarySchema.parse(officeSummaryFixture).electoral).toBeNull();
    expect(OfficeSummarySchema.safeParse(without(officeSummaryFixture, 'electoral')).success).toBe(
      false,
    );
    expect(OfficeDetailSchema.shape.electoral).toBe(OfficeSummarySchema.shape.electoral);
  });

  it('a national office carries its electors, votes to win and last result', () => {
    expect(OfficeSummarySchema.parse(officeSummaryElectoral).electoral).toEqual({
      electionDate: '2028-11-07',
      totalElectors: 538,
      electoralVotesToWin: 270,
      last: {
        electionDate: '2024-11-05',
        winnerName: 'Fixture Candidate A',
        winnerParty: 'fixture',
        winnerElectoralVotes: 300,
        totalElectoralVotes: 538,
        sourceUrl: 'https://example.test/fixture-electoral',
        checkedAt: '2027-01-15T10:00:00.000Z',
      },
    });
    const none = { electionDate: null, totalElectors: null, electoralVotesToWin: null, last: null };
    expect(ElectoralSummarySchema.parse(none)).toEqual(none);
    expect(ElectoralSummarySchema.safeParse({ ...none, totalElectors: 538.5 }).success).toBe(false);
  });

  it('an elector contest view parses; a unit is state or cd:<n>', () => {
    expect(ElectorContestViewSchema.parse(electorContestViewFixture)).toEqual(
      electorContestViewFixture,
    );
    const district = { ...electorContestViewFixture, unit: 'cd:2', allocation: 'district' };
    expect(ElectorContestViewSchema.safeParse(district).success).toBe(true);
    for (const unit of ['district 2', 'cd:', 'cd:123', 'State']) {
      expect(
        ElectorContestViewSchema.safeParse({ ...electorContestViewFixture, unit }).success,
        unit,
      ).toBe(false);
    }
    expect(
      ElectorContestViewSchema.safeParse({ ...electorContestViewFixture, allocation: 'other' })
        .success,
    ).toBe(false);
  });

  it('office detail lists elector contests, [] for every other office', () => {
    expect(OfficeDetailSchema.parse(officeDetailWithTermEnd).electorContests).toEqual([]);
    const keys = Object.keys(OfficeDetailSchema.shape);
    expect(keys.indexOf('electorContests')).toBe(keys.indexOf('results') + 1);
    expect(
      OfficeDetailSchema.safeParse({
        ...officeDetailWithTermEnd,
        electorContests: [electorContestViewFixture],
      }).success,
    ).toBe(true);
    expect(
      OfficeDetailSchema.safeParse(without(officeDetailWithTermEnd, 'electorContests')).success,
    ).toBe(false);
  });
});

describe('FieldReportInput', () => {
  it('a field report needs a note or a link', () => {
    for (const body of [{}, { message: null, sourceUrl: null }, { field: 'title' }]) {
      expect(issuesOf(FieldReportInputSchema.safeParse(body))).toEqual([
        { path: 'message', code: 'custom', params: { code: 'required' } },
      ]);
    }
    expect(FieldReportInputSchema.parse({ message: 'Fixture note.' })).toEqual({
      message: 'Fixture note.',
    });
    expect(FieldReportInputSchema.parse({ sourceUrl: 'https://example.test/fixture' })).toEqual({
      sourceUrl: 'https://example.test/fixture',
    });
    expect(
      FieldReportInputSchema.safeParse({ field: null, message: 'Fixture note.', sourceUrl: null })
        .success,
    ).toBe(true);
  });

  it('a field report note is trimmed and at most 1,000 characters', () => {
    expect(FieldReportInputSchema.parse({ message: `  ${'a'.repeat(1000)} ` })).toEqual({
      message: 'a'.repeat(1000),
    });
    const tooLong = issuesOf(
      FieldReportInputSchema.safeParse({ message: ` ${'a'.repeat(1001)} ` }),
    );
    expect(tooLong).toEqual([{ path: 'message', code: 'too_big', params: undefined }]);
    expect(FieldReportInputSchema.safeParse({ message: '   ' }).success).toBe(false);
  });

  it('the link is a bounded string and is checked by the service', () => {
    expect(FieldReportInputSchema.safeParse({ sourceUrl: 'http://example.test/x' }).success).toBe(
      true,
    );
    expect(
      FieldReportInputSchema.safeParse({ sourceUrl: `https://example.test/${'a'.repeat(2048)}` })
        .success,
    ).toBe(false);
  });

  it('field report fields are the 26 of the list', () => {
    expect(FIELD_REPORT_FIELDS).toHaveLength(26);
    // The two about the holder come first, where a person who knows of one looks.
    expect(FIELD_REPORT_FIELDS.slice(0, 2)).toEqual(['wrong_person', 'no_longer_in_office']);
    expect(FIELD_REPORT_FIELDS).toContain('title');
    expect(FIELD_REPORT_FIELDS).toContain('petition_due');
    expect(FIELD_REPORT_FIELDS).not.toContain('fits_day_job');
    expect(new Set(FIELD_REPORT_FIELDS).size).toBe(26);
    expect(FieldReportInputSchema.safeParse({ field: 'fits_day_job', message: 'x' }).success).toBe(
      false,
    );
    expect(
      FieldReportInputSchema.safeParse({ field: 'filing_deadline', message: 'x' }).success,
    ).toBe(true);
  });

  it('user content keys', () => {
    expect(OFFICE_USER_CONTENT_KEYS).toEqual(['declaredRunners', 'declaredRunnersCount']);
    expect(PERSON_USER_CONTENT_KEYS).toEqual(['claimedBy']);
    for (const key of OFFICE_USER_CONTENT_KEYS) {
      expect(Object.keys(OfficeDetailSchema.shape)).toContain(key);
    }
    for (const key of PERSON_USER_CONTENT_KEYS) {
      expect(Object.keys(PersonDetailSchema.shape)).toContain(key);
    }
  });
});

const BALLOT_LINES_VALID = [
  'party:democratic',
  'independent',
  'write_in',
  `party:a${'b'.repeat(39)}`,
];
const BALLOT_LINES_INVALID = [
  'party:',
  'party:Democratic',
  'party:1abc',
  'independant',
  `party:${'a'.repeat(41)}`,
  '',
];

describe('run shapes', () => {
  it('ballot lines', () => {
    const line = DeclarationViewSchema.shape.ballotLine;
    for (const value of BALLOT_LINES_VALID) {
      expect(line.safeParse(value).success, value).toBe(true);
      expect(BALLOT_LINE_PATTERN.test(value), value).toBe(true);
    }
    for (const value of BALLOT_LINES_INVALID) {
      expect(line.safeParse(value).success, value).toBe(false);
      expect(BALLOT_LINE_PATTERN.test(value), value).toBe(false);
    }
    expect(line.safeParse(null).success).toBe(true);
    expect(z.globalRegistry.get(line.unwrap())?.id).toBe('BallotLine');
  });

  it("the bundle rows' ballot line schema agrees with the wire pattern", () => {
    for (const value of [...BALLOT_LINES_VALID, ...BALLOT_LINES_INVALID]) {
      expect(BallotLineSchema.safeParse(value).success, value).toBe(
        BALLOT_LINE_PATTERN.test(value),
      );
    }
  });

  it('form kinds', () => {
    expect(FormKindSchema.options).toEqual([
      'declaration',
      'petition',
      'finance_registration',
      'other',
    ]);
    expect(RunPlanStepSchema.shape.formKinds.element).toBe(FormKindSchema);
    expect(FormViewSchema.shape.kind).toBe(FormKindSchema);
  });

  it('declaration view parses its fixtures', () => {
    expect(DeclarationViewSchema.parse(declarationViewFixture)).toEqual(declarationViewFixture);
    expect(DeclarationViewSchema.parse(declarationViewNullsFixture)).toEqual(
      declarationViewNullsFixture,
    );
    const withoutListed = Object.fromEntries(
      Object.entries(declarationViewFixture).filter(([key]) => key !== 'publicListed'),
    );
    expect(DeclarationViewSchema.safeParse(withoutListed).success).toBe(false);
    expect(
      DeclarationViewSchema.safeParse({
        ...declarationViewFixture,
        petition: { collected: -1, updatedAt: '2027-01-21T10:00:00.000Z' },
      }).success,
    ).toBe(false);
  });

  it('the public declaration has exactly four keys', () => {
    expect(Object.keys(PublicDeclarationViewSchema.shape)).toEqual([
      'id',
      'user',
      'office',
      'declaredAt',
    ]);
    const parsed = PublicDeclarationViewSchema.parse({
      ...publicDeclarationViewFixture,
      ballotLine: 'party:zzmarker',
      planState: { filed: true },
    });
    expect(parsed).toEqual(publicDeclarationViewFixture);
    expect(JSON.stringify(parsed)).not.toContain('zzmarker');
  });

  it('run plan parses its fixtures', () => {
    expect(runPlanFixture.steps).toHaveLength(7);
    expect(RunPlanSchema.parse(runPlanFixture)).toEqual(runPlanFixture);
    expect(
      RunPlanSchema.safeParse({ ...runPlanFixture, noticeKey: 'common:somethingElse' }).success,
    ).toBe(false);
    expect(
      RunPlanSchema.safeParse({
        ...runPlanFixture,
        ballotLineOptions: [{ line: 'party:', electionId: null, available: false }],
      }).success,
    ).toBe(false);
    const detail = { declaration: declarationViewFixture, plan: runPlanFixture };
    expect(DeclarationDetailSchema.parse(detail)).toEqual(detail);
  });

  it('a run plan step id is lower snake_case of 3 to 41 characters', () => {
    const [first] = runPlanFixture.steps;
    expect(first).toBeDefined();
    for (const id of ['abc', `a${'b'.repeat(40)}`]) {
      expect(RunPlanStepSchema.safeParse({ ...first, id }).success, id).toBe(true);
    }
    for (const id of ['ab', 'Bad', '1abc', `a${'b'.repeat(41)}`]) {
      expect(RunPlanStepSchema.safeParse({ ...first, id }).success, id).toBe(false);
    }
    expect(RunPlanStepSchema.safeParse({ ...first, order: 0 }).success).toBe(false);
  });

  it('form view', () => {
    expect(FormViewSchema.parse(fillableFormFixture)).toEqual(fillableFormFixture);
    expect(FormViewSchema.parse(linkOnlyFormFixture)).toEqual(linkOnlyFormFixture);
    const [field] = fillableFormFixture.fieldMap?.fields ?? [];
    expect(field).toBeDefined();
    const emailSource = {
      ...fillableFormFixture,
      fieldMap: {
        fields: [{ ...field, source: 'email' }],
        neverFill: [],
        flatten: true,
        rowsPerSheet: null,
      },
    };
    expect(FormViewSchema.safeParse(emailSource).success).toBe(false);
    expect(
      FormViewSchema.safeParse({ ...fillableFormFixture, preparedOn: '2027-02-30' }).success,
    ).toBe(false);
  });

  it('office detail lists public declarations', () => {
    const runners = OfficeDetailSchema.shape.declaredRunners;
    expect(runners.element).toBe(PublicDeclarationViewSchema);
    expect(runners.parse([publicDeclarationViewFixture])).toEqual([publicDeclarationViewFixture]);
    expect(OFFICE_USER_CONTENT_KEYS).toEqual(['declaredRunners', 'declaredRunnersCount']);
  });

  it('page schemas', () => {
    const pages = {
      DeclarationViewPage: DeclarationViewPageSchema,
      FormViewPage: FormViewPageSchema,
      PublicDeclarationViewPage: PublicDeclarationViewPageSchema,
      OfficeSummaryPage: OfficeSummaryPageSchema,
    };
    for (const [id, schema] of Object.entries(pages)) {
      expect(schema.parse({ items: [], nextCursor: null }), id).toEqual({
        items: [],
        nextCursor: null,
      });
      expect(z.globalRegistry.get(schema)?.id).toBe(id);
    }
    expect(
      PublicDeclarationViewPageSchema.parse({
        items: [publicDeclarationViewFixture],
        nextCursor: 'abc',
      }).items,
    ).toHaveLength(1);
  });
});

describe('party labels', () => {
  it('the party fixtures parse', () => {
    for (const label of [
      partyLabelUnknownFixture,
      partyLabelPartyFixture,
      partyLabelNonpartisanFixture,
    ]) {
      expect(PartyLabelSchema.parse(label)).toEqual(label);
    }
    expect(PersonSummarySchema.parse(personSummaryFixture)).toEqual(personSummaryFixture);
    expect(PersonSummarySchema.parse(personSummaryWithPartyFixture)).toEqual(
      personSummaryWithPartyFixture,
    );
    expect(CandidacyViewSchema.parse(candidacyViewFusionFixture)).toEqual(
      candidacyViewFusionFixture,
    );
    expect(PersonDetailSchema.parse(personDetailWithPartyFixture)).toEqual(
      personDetailWithPartyFixture,
    );
    expect(OfficeSummarySchema.parse(officeSummaryFixture)).toEqual(officeSummaryFixture);
    expect(OfficeDetailSchema.parse(officeDetailWithTermEnd)).toEqual(officeDetailWithTermEnd);
  });

  it('a PartyLabel with kind nonpartisan and a key is refused', () => {
    const keyed = { ...partyLabelNonpartisanFixture, key: 'democratic' };
    expect(PartyLabelSchema.safeParse(keyed).success).toBe(false);
    expect(
      PersonSummarySchema.safeParse({ ...personSummaryFixture, partyLabel: keyed }).success,
    ).toBe(false);
    expect(
      OfficeSummarySchema.safeParse({ ...officeSummaryFixture, featuredHolderParty: keyed })
        .success,
    ).toBe(false);
    expect(
      CandidacyViewSchema.safeParse({ ...candidacyViewFusionFixture, partyLabel: keyed }).success,
    ).toBe(false);
  });

  it('a party label with no key, or an unknown one with lines, is refused', () => {
    expect(PartyLabelSchema.safeParse({ ...partyLabelPartyFixture, key: null }).success).toBe(
      false,
    );
    expect(
      PartyLabelSchema.safeParse({
        ...partyLabelUnknownFixture,
        lines: [{ key: 'democratic', name: 'Fixture Democratic Party' }],
      }).success,
    ).toBe(false);
    expect(PartyLabelSchema.safeParse({ ...partyLabelPartyFixture, kind: 'other' }).success).toBe(
      false,
    );
  });

  it('every holder and candidate shape carries its label and is never left out', () => {
    expect(PersonSummarySchema.safeParse(without(personSummaryFixture, 'partyLabel')).success).toBe(
      false,
    );
    expect(
      CandidacyViewSchema.safeParse(without(candidacyViewFusionFixture, 'partyLabel')).success,
    ).toBe(false);
    expect(
      OfficeSummarySchema.safeParse(without(officeSummaryFixture, 'featuredHolderParty')).success,
    ).toBe(false);
    expect(Object.keys(OfficeDetailSchema.shape.officeholders.element.shape)).toContain(
      'partyLabel',
    );
    expect(Object.keys(PersonDetailSchema.shape.seats.element.shape)).toContain('partyLabel');
    expect(Object.keys(PersonDetailSchema.shape.fieldMeta.shape)).toEqual(['party']);
    const holder = officeDetailWithTermEnd.officeholders[0];
    expect(holder).toBeDefined();
    expect(
      OfficeDetailSchema.safeParse({
        ...officeDetailWithTermEnd,
        officeholders: [without(holder ?? {}, 'partyLabel')],
      }).success,
    ).toBe(false);
  });

  it('featuredHolderParty sits after featuredHolderTermEnd', () => {
    const keys = Object.keys(OfficeSummarySchema.shape);
    expect(keys.indexOf('featuredHolderParty')).toBe(keys.indexOf('featuredHolderTermEnd') + 1);
  });

  it('the label has its component id', () => {
    expect(z.globalRegistry.get(PartyLabelSchema)?.id).toBe('PartyLabel');
  });
});

describe('SearchItem', () => {
  it('a search user item parses', () => {
    const item = { kind: 'user', user: userSummaryFixture };
    expect(SearchItemSchema.parse(item)).toEqual(item);
    // The user member carries a user, not an office.
    expect(SearchItemSchema.safeParse({ kind: 'user', office: officeSummaryFixture }).success).toBe(
      false,
    );
    expect(SearchItemSchema.safeParse({ kind: 'member', user: userSummaryFixture }).success).toBe(
      false,
    );
  });
});

describe('what it takes to win', () => {
  it('an office summary parses with every win line part known', () => {
    const parsed = OfficeSummarySchema.parse({
      ...officeSummaryFixture,
      winLine: officeWinLineFull,
    });
    expect(parsed.winLine).toEqual(officeWinLineFull);
  });

  it('an office summary without its win line is refused', () => {
    expect(OfficeSummarySchema.safeParse(without(officeSummaryFixture, 'winLine')).success).toBe(
      false,
    );
  });

  it('the all-null win line names every part not known', () => {
    expect(OfficeWinLineSchema.parse(winLineNotKnown).notKnown).toEqual([
      'result',
      'votes',
      'ballot',
      'money',
      'record',
    ]);
  });

  it('a win line refuses a part outside the five in notKnown', () => {
    expect(
      OfficeWinLineSchema.safeParse({ ...winLineNotKnown, notKnown: ['turnout'] }).success,
    ).toBe(false);
  });

  it('a win line result is unopposed, a margin or a retention result', () => {
    const margin = {
      kind: 'margin',
      year: 2024,
      marginVotes: 5400,
      marginPoints: null,
      seats: 1,
      certified: false,
    };
    expect(OfficeWinLineSchema.safeParse({ ...winLineNotKnown, result: margin }).success).toBe(
      true,
    );
    const retained = { kind: 'not_retained', year: 2024, yesPoints: 41.2, certified: true };
    expect(OfficeWinLineSchema.safeParse({ ...winLineNotKnown, result: retained }).success).toBe(
      true,
    );
    expect(
      OfficeWinLineSchema.safeParse({
        ...winLineNotKnown,
        result: { kind: 'won', year: 2024, certified: true },
      }).success,
    ).toBe(false);
  });

  it('an office detail parses with every win path part known', () => {
    const parsed = OfficeDetailSchema.parse({ ...officeDetailWithTermEnd, winPath: winPathFull });
    expect(parsed.winPath).toEqual(winPathFull);
    expect(WinPathSchema.parse(winPathNotKnown)).toEqual(winPathNotKnown);
  });

  it('a result part without its status is refused', () => {
    expect(WinResultPartSchema.safeParse(without(winPathFull.result, 'status')).success).toBe(
      false,
    );
    expect(
      OfficeDetailSchema.safeParse({
        ...officeDetailWithTermEnd,
        winPath: { ...winPathFull, result: without(winPathFull.result, 'status') },
      }).success,
    ).toBe(false);
  });

  it('a win path with a position summary parses, and a summary in plain text is refused', () => {
    expect(WinPathSchema.parse(winPathWithSummary)).toEqual(winPathWithSummary);
    const [topic] = winPathFull.record.topics;
    expect(topic).toBeDefined();
    const withText = {
      ...winPathFull,
      record: { ...winPathFull.record, topics: [{ ...topic, positionSummary: 'A summary.' }] },
    };
    expect(WinPathSchema.safeParse(withText).success).toBe(false);
  });

  it('a position summary names a tier from 1 to 4 and the provider tier, never a model version', () => {
    expect(PositionSummarySchema.parse(positionSummaryFixture)).toEqual(positionSummaryFixture);
    for (const tier of [0, 5, 1.5]) {
      expect(PositionSummarySchema.safeParse({ ...positionSummaryFixture, tier }).success).toBe(
        false,
      );
    }
    expect(
      PositionSummarySchema.safeParse({ ...positionSummaryFixture, modelTier: 'fixture-model-1' })
        .success,
    ).toBe(false);
    expect(
      PositionSummarySchema.safeParse({ ...positionSummaryFixture, generatedAt: '2027-01-15' })
        .success,
    ).toBe(false);
    expect(optionalKeys(PositionSummarySchema)).toEqual([]);
  });

  it('every win shape sends every key', () => {
    expect(optionalKeys(OfficeWinLineSchema)).toEqual([]);
    expect(optionalKeys(WinPathSchema)).toEqual([]);
  });

  it('the win path limits are the contract values', () => {
    expect(FEC_CANDIDATES_URL).toBe('https://www.fec.gov/data/candidates/');
    expect([WIN_RECORD_TOPICS, WIN_RECORD_LATEST, WIN_MONEY_HOLDERS, WIN_MONEY_INDUSTRIES]).toEqual(
      [3, 3, 3, 3],
    );
  });
});

describe('PersonPosition', () => {
  it('the model, template and empty fixtures parse', () => {
    const list = z.array(PersonPositionSchema);
    expect(list.parse(personPositionsModel)).toEqual(personPositionsModel);
    expect(list.parse(personPositionsTemplate)).toEqual(personPositionsTemplate);
    expect(list.parse(personPositionsNone)).toEqual([]);
    expect(optionalKeys(PersonPositionSchema)).toEqual([]);
  });

  it('a model entry without its summary is refused, and a template entry with one', () => {
    const [model] = personPositionsModel;
    const [template] = personPositionsTemplate;
    expect(model).toBeDefined();
    expect(template).toBeDefined();
    expect(PersonPositionSchema.safeParse({ ...model, summary: null }).success).toBe(false);
    expect(
      PersonPositionSchema.safeParse({ ...template, summary: positionSummaryFixture }).success,
    ).toBe(false);
    expect(PersonPositionSchema.safeParse({ ...model, method: 'guess' }).success).toBe(false);
  });

  it('holder and candidate rows and the person page carry positions, null or a list', () => {
    const [holder] = officeDetailWithTermEnd.officeholders;
    expect(holder).toBeDefined();
    const detail = {
      ...officeDetailWithTermEnd,
      officeholders: [{ ...holder, positions: personPositionsModel }],
    };
    expect(OfficeDetailSchema.parse(detail)).toEqual(detail);
    expect(
      OfficeDetailSchema.safeParse({
        ...officeDetailWithTermEnd,
        officeholders: [without(holder ?? {}, 'positions')],
      }).success,
    ).toBe(false);
    const candidate = {
      ...candidacyViewFusionFixture,
      recordPointer: null,
      fundingPointer: null,
      positions: personPositionsTemplate,
      trackRecord: NOT_KNOWN_TRACK_RECORD,
    };
    expect(OfficeCandidateViewSchema.parse(candidate)).toEqual(candidate);
    expect(OfficeCandidateViewSchema.safeParse(without(candidate, 'positions')).success).toBe(
      false,
    );
    const person = { ...personDetailWithPartyFixture, positions: personPositionsNone };
    expect(PersonDetailSchema.parse(person)).toEqual(person);
    expect(PersonDetailSchema.parse(personDetailWithPartyFixture).positions).toBeNull();
    // CandidacyView elsewhere (a person's own timeline, search) gains nothing.
    expect(Object.keys(CandidacyViewSchema.shape)).not.toContain('positions');
  });

  it("a track record has its money half, and an office page the race's outside spending", () => {
    expect(TrackRecordSchema.safeParse(without(NOT_KNOWN_TRACK_RECORD, 'funding')).success).toBe(
      false,
    );
    expect(
      OfficeDetailSchema.safeParse(without(officeDetailWithTermEnd, 'raceOutside')).success,
    ).toBe(false);
  });

  it('a track record is on every listed person and the person page, and known only with a body', () => {
    const [holder] = officeDetailWithTermEnd.officeholders;
    expect(
      OfficeDetailSchema.safeParse({
        ...officeDetailWithTermEnd,
        officeholders: [{ ...holder, trackRecord: null }],
      }).success,
    ).toBe(false);
    expect(
      PersonDetailSchema.safeParse(without(personDetailWithPartyFixture, 'trackRecord')).success,
    ).toBe(false);
    const body = {
      bodyKey: 'zz-senate',
      name: 'Fixture State Senate',
      relation: 'prior_office',
      years: { from: 2019, to: 2024 },
      votesCast: null,
      incomplete: true,
    };
    const parse = (status: string, bodies: unknown[]) =>
      TrackRecordSchema.safeParse({ ...NOT_KNOWN_TRACK_RECORD, votes: { status, bodies } }).success;
    expect(parse('known', [body])).toBe(true);
    expect(parse('known', [])).toBe(false);
    expect(parse('not_known', [])).toBe(true);
    expect(parse('not_known', [body])).toBe(false);
    expect(parse('off', [])).toBe(true);
    expect(parse('off', [body])).toBe(false);
  });

  it('the position limits are the contract values', () => {
    expect([PERSON_POSITIONS_ROW_MAX, PERSON_POSITIONS_PUBLIC_MAX]).toEqual([3, 5]);
  });
});

describe('the sorts and the combined rank (D-943 item 4)', () => {
  it('the office list sorts are the eight of L-office-list', () => {
    expect(OfficeSortSchema.options).toEqual([
      'opportunity',
      'overall',
      'impact',
      'ease',
      'pay',
      'pay_term',
      'pay_hourly',
      'deadline',
    ]);
  });

  it('a summary carries overall and the pay the sorts read, an up-to figure marked', () => {
    expect(OfficeSummarySchema.parse(officeSummaryFixture)).toMatchObject({
      overall: null,
      paySort: { cents: null, basis: null },
    });
    expect(OfficeSummarySchema.parse(officeSummaryUpTo).paySort).toEqual({
      cents: 240000,
      basis: 'up_to',
    });
    expect(OfficeSummarySchema.safeParse(without(officeSummaryFixture, 'overall')).success).toBe(
      false,
    );
    expect(OfficeSummarySchema.safeParse({ ...officeSummaryFixture, overall: 12.5 }).success).toBe(
      false,
    );
    expect(PaySortSchema.safeParse({ cents: 100, basis: 'monthly' }).success).toBe(false);
  });

  it('the detail carries the rank inputs and each issue its relevance basis', () => {
    const rankInputs = {
      payFactor: 0.9455547707284595,
      paySort: { cents: 5294100, basis: 'annual' },
      relevanceBasis: 'quoted',
      confidenceFactor: 1,
      turnout: { rateBp: 1840, baseKind: 'registered', measured: true },
      retentionOnly: false,
    } as const;
    const detail = {
      ...officeDetailWithTermEnd,
      impactInputs: {
        ...officeDetailWithTermEnd.impactInputs,
        issues: [
          { issueId: 'climate', starred: true, a: 0.9, relevance: 3, relevanceBasis: 'quoted' },
        ],
      },
      rankInputs,
    };
    expect(OfficeDetailSchema.parse(detail)).toEqual(detail);
    expect(OfficeDetailSchema.safeParse(without(detail, 'rankInputs')).success).toBe(false);
    const noBasis = {
      ...detail,
      impactInputs: {
        ...detail.impactInputs,
        issues: [{ issueId: 'climate', starred: true, a: 0.9, relevance: 3 }],
      },
    };
    expect(OfficeDetailSchema.safeParse(noBasis).success).toBe(false);
    expect(RelevanceBasisSchema.options).toEqual(['quoted', 'record_activity', 'default']);
  });

  it('the Ease inputs take the turnout and cash advantage rows', () => {
    const keys = OfficeDetailSchema.shape.easeInputs.unwrap().element.shape.key.options;
    expect(keys).toEqual([
      'votes_to_win',
      'uncontested',
      'open_seat',
      'margin_pct',
      'incumbent_cash',
      'cash_advantage',
      'ballot_cost',
      'deadline_pressure',
      'lean',
      'turnout',
    ]);
  });
});

describe('the contact points of an office', () => {
  const point = {
    ownerKind: 'unit',
    kind: 'phone',
    value: '(336) 555-2368',
    desk: 'main_office',
    alsoElections: false,
    sourceUrl: 'https://city.example.test/contact',
    checkedOn: '2026-12-20',
  };
  const withPoints = (contactPoints: unknown) =>
    OfficeDetailSchema.safeParse({ ...officeDetailWithTermEnd, contactPoints }).success;

  it('are a list, empty when none is known, or null, and never left out', () => {
    expect(withPoints(undefined)).toBe(false);
    for (const contactPoints of [null, [], [point]]) {
      expect(withPoints(contactPoints)).toBe(true);
    }
  });

  it('each has its source and the day it was checked', () => {
    for (const key of ['sourceUrl', 'checkedOn', 'desk'] as const) {
      expect(withPoints([without(point, key)]), key).toBe(false);
    }
  });
});

describe('the election office of an office and of its run plan', () => {
  const view = {
    desk: 'elections',
    place: { name: 'Fixture County', kind: 'county', state: 'NC' },
    phone: '(336) 555-2368',
    pageUrl: null,
    sourceUrl: 'https://county.example.test/elections',
    checkedOn: '2026-12-20',
  };

  it('is always sent, as null where none is certain', () => {
    for (const [schema, answer] of [
      [OfficeDetailSchema, officeDetailWithTermEnd],
      [RunPlanSchema, runPlanFixture],
    ] as const) {
      expect(schema.safeParse({ ...answer, electionOffice: view }).success).toBe(true);
      expect(schema.safeParse({ ...answer, electionOffice: null }).success).toBe(true);
      expect(schema.safeParse(without(answer, 'electionOffice')).success).toBe(false);
    }
  });

  it('is of the elections desk or the clerk, and always has its source and day', () => {
    expect(ElectionOfficeViewSchema.safeParse({ ...view, desk: 'clerk' }).success).toBe(true);
    for (const wrong of [{ desk: 'main_office' }, { sourceUrl: null }, { checkedOn: null }]) {
      expect(ElectionOfficeViewSchema.safeParse({ ...view, ...wrong }).success).toBe(false);
    }
  });
});
