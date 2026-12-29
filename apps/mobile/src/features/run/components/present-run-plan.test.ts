import { createI18n, RUN_STEP_IDS } from '@citizenrun/shared';
import type {
  DeclarationDetail,
  FormView,
  RunPlan,
  RunPlanStep,
  TFunction,
} from '@citizenrun/shared';
import { eachZone } from '@citizenrun/shared/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  fixtureRunDetail,
  fixtureRunForms,
} from '@/features/run/view-models/run-plan.fixture-data';
import type { RunCalendarEvent } from '@/features/run/view-models/run-plan.types';
import { eligibilityRequirement } from '@/ui/present/eligibility';
import type { EligibilityCheck } from '@/ui/present/eligibility';

import {
  assumptionSentence,
  ballotLineOptionValue,
  eligibilityRow,
  formFields,
  formInitialValues,
  lineLabel,
  planDeadline,
  planFilingOpen,
  planPhase,
  planWindows,
  presentCalendarMonths,
  presentCalendarTexts,
  presentFormRow,
  presentPetition,
  presentTrackFacts,
  stepBody,
  stepDeadline,
  stepTestId,
  stepTitle,
  toFillValues,
  winSourceText,
} from './present-run-plan';

// The presenters are pure. The parts the shared presenters' index loads draw only on a page or a
// phone, and this project has neither.
vi.mock('@/ui/components/flag', () => ({ Flag: (): null => null }));
vi.mock('@/ui/components/text', () => ({ Text: (): null => null }));
vi.mock('@/ui/components/office-tile', () => ({ OfficeTile: (): null => null }));

// The typed t accepts catalog keys only; the presenters pass each key as a plain string.
const t = createI18n().getFixedT('en') as unknown as TFunction;
/** Noon on Sunday, November 15, 2026 in New York. */
const NOW = '2026-11-15T17:00:00.000Z';
const ZONE = 'America/New_York';

function ctx(): { locale: string; now: Date } {
  return { locale: 'en', now: new Date() };
}

/** The invented declaration and plan every case starts from. */
function planData(): DeclarationDetail {
  return fixtureRunDetail;
}

const PROOF = {
  sourceUrl: 'https://example.test/elections',
  quote: null,
  confidence: 'high',
  checkedAt: '2026-11-09T15:00:00.000Z',
  ruleCitation: null,
  asOf: '2026-11-09',
  stale: false,
  secondSourceUrl: null,
  conflict: null,
} as const;

function step(over: Partial<RunPlanStep>): RunPlanStep {
  return {
    id: 'file_paperwork',
    order: 1,
    deadline: { date: '2026-11-20', time: null, timezone: ZONE },
    deadlineSource: { field: 'closes_on', meta: PROOF },
    passed: false,
    done: false,
    doneAt: null,
    formKinds: [],
    note: null,
    ...over,
  };
}

function check(over: Partial<EligibilityCheck>): EligibilityCheck {
  return {
    kind: 'min_age',
    value: '18',
    quote: 'A candidate must be 18.',
    sourceUrl: 'https://example.test/rules',
    confidence: 'high',
    ...over,
  };
}

function planWith(over: Partial<RunPlan>): RunPlan {
  return { ...planData().plan, ...over };
}

function formWith(over: Partial<FormView>): FormView {
  const first = fixtureRunForms[0];
  if (first === undefined) {
    throw new Error('the fixture has no form');
  }
  return { ...first, ...over };
}

function field(
  source: NonNullable<FormView['fieldMap']>['fields'][number]['source'],
  maxLength: number | null,
): NonNullable<FormView['fieldMap']>['fields'][number] {
  return { pdfName: `f-${source}`, type: 'text', source, optionValue: null, maxLength, note: null };
}

function fieldMap(
  fields: NonNullable<FormView['fieldMap']>['fields'],
): NonNullable<FormView['fieldMap']> {
  return { fields, neverFill: [], flatten: true, rowsPerSheet: null };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(NOW));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('the run plan presenters', () => {
  it('ballot line option values', () => {
    expect(ballotLineOptionValue(null)).toBe('nonpartisan');
    expect(ballotLineOptionValue('party:democratic')).toBe('party-democratic');
    expect(ballotLineOptionValue('party:working_families')).toBe('party-working-families');
    expect(ballotLineOptionValue('independent')).toBe('independent');
    expect(ballotLineOptionValue('write_in')).toBe('write-in');
  });

  it('ballot line labels', () => {
    expect(lineLabel('party:democratic', t)).toBe('Democratic primary');
    expect(lineLabel('party:working_families', t)).toBe('Working families primary');
    expect(lineLabel('independent', t)).toBe(t('run:line.independent'));
    expect(lineLabel('write_in', t)).toBe(t('run:line.writeIn'));
    expect(lineLabel(null, t)).toBe(t('run:line.nonpartisan'));
    for (const line of [
      'party:democratic',
      'party:working_families',
      'independent',
      'write_in',
      null,
    ] as const) {
      expect(lineLabel(line, t)).not.toMatch(/party:|_/);
    }

    const data = planData();
    const fields = [{ source: 'party' as const }, { source: 'office' as const }];
    const party = formInitialValues(
      {
        fields,
        data: { ...data, plan: planWith({ ballotLine: 'party:working_families' }) },
        remembered: null,
      },
      t,
      ctx(),
    );
    expect(party.party).toBe('Working families');
    expect(party.office).toBe(data.declaration.office.title);
    // A source the form does not ask for stays empty.
    expect(party.district).toBe('');
    const { office } = data.declaration;
    const district = { ...office.district, name: 'Fire District 1 District 1' };
    const numbered = {
      ...data,
      declaration: { ...data.declaration, office: { ...office, district } },
    };
    expect(
      formInitialValues(
        { fields: [{ source: 'district' }], data: numbered, remembered: null },
        t,
        ctx(),
      ).district,
    ).toBe('Fire District 1, District 1');
    const independent = formInitialValues(
      {
        fields,
        data: { ...data, plan: planWith({ ballotLine: 'independent' }) },
        remembered: null,
      },
      t,
      ctx(),
    );
    expect(independent.party).toBe('');
  });

  it('step ids become test ids', () => {
    expect(stepTestId('check_eligibility')).toBe('run.step-check-eligibility');
  });

  it('each of the eight steps has its words', () => {
    expect(RUN_STEP_IDS).toHaveLength(8);
    const titles = new Set<string>();
    for (const id of RUN_STEP_IDS) {
      const key = id.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());
      expect(stepTitle(id, t)).toBe(t(`run:steps.${key}.title`));
      expect(stepBody(id, t)).toBe(t(`run:steps.${key}.body`));
      for (const line of ['independent', 'party:democratic', null] as const) {
        expect(stepTitle(id, t, line)).toBe(stepTitle(id, t));
        expect(stepBody(id, t, line)).toBe(stepBody(id, t));
      }
      titles.add(stepTitle(id, t));
    }
    expect(titles.size).toBe(8);
    expect(stepTitle('unknown_step', t)).toBe(t('run:steps.other.title'));
    expect(stepBody('unknown_step', t)).toBe(t('run:steps.other.body'));
    expect(titles.has(t('run:steps.other.title'))).toBe(false);
  });

  it('write-in steps avoid a printed-name check, assumed delivery methods or a promised fill', () => {
    for (const [id, key] of [
      ['choose_ballot_line', 'writeInRoute'],
      ['prepare_declaration', 'writeInPapers'],
      ['confirm_on_ballot', 'writeInStatus'],
    ] as const) {
      expect(stepTitle(id, t, 'write_in')).toBe(t(`run:steps.${key}.title`));
      expect(stepBody(id, t, 'write_in')).toBe(t(`run:steps.${key}.body`));
    }
    expect(stepBody('file_paperwork', t, 'write_in')).toBe(
      t('run:steps.filePaperwork.writeInBody'),
    );
    expect(stepTitle('collect_signatures', t, 'write_in')).toBe(stepTitle('collect_signatures', t));
  });

  it("a step's date and flag", () => {
    // Five days out, no time.
    expect(stepDeadline(step({}), true, t, ctx())).toEqual({
      text: 'Due Fri, Nov 20',
      flagLabel: '5 days to file',
    });
    // Filing is not open: the day alone, and no days to file.
    expect(stepDeadline(step({}), false, t, ctx())).toEqual({
      text: 'Due Fri, Nov 20',
      flagLabel: null,
    });
    // Twelve days out: no flag.
    expect(
      stepDeadline(
        step({ deadline: { date: '2026-11-27', time: null, timezone: ZONE } }),
        true,
        t,
        ctx(),
      ),
    ).toEqual({ text: 'Due Fri, Nov 27', flagLabel: null });
    // Today.
    expect(
      stepDeadline(
        step({ deadline: { date: '2026-11-15', time: null, timezone: ZONE } }),
        true,
        t,
        ctx(),
      ),
    ).toEqual({ text: 'Due Sun, Nov 15, hour not known', flagLabel: 'Closes today' });
    expect(
      stepDeadline(
        step({ deadline: { date: '2026-11-15', time: '17:00', timezone: ZONE } }),
        true,
        t,
        ctx(),
      ),
    ).toEqual({ text: 'Due Sun, Nov 15 at 5:00 pm Eastern', flagLabel: 'Closes today' });
    // Tomorrow takes the singular.
    expect(
      stepDeadline(
        step({ deadline: { date: '2026-11-16', time: null, timezone: ZONE } }),
        true,
        t,
        ctx(),
      )?.flagLabel,
    ).toBe('1 day to file');
    // Passed.
    expect(
      stepDeadline(
        step({ deadline: { date: '2026-11-10', time: null, timezone: ZONE }, passed: true }),
        true,
        t,
        ctx(),
      ),
    ).toEqual({ text: 'Was due Tue, Nov 10', flagLabel: null });
    // A closing time is said with its zone, and only where both are known.
    expect(
      stepDeadline(
        step({ deadline: { date: '2026-11-27', time: '12:00', timezone: ZONE } }),
        true,
        t,
        ctx(),
      )?.text,
    ).toBe('Due Fri, Nov 27 at 12:00 noon Eastern');
    expect(
      stepDeadline(
        step({ deadline: { date: '2026-11-27', time: '12:00', timezone: null } }),
        true,
        t,
        ctx(),
      )?.text,
    ).toBe('Due Fri, Nov 27');
    // A date in another year says its year.
    expect(
      stepDeadline(
        step({ deadline: { date: '2027-03-05', time: null, timezone: ZONE } }),
        true,
        t,
        ctx(),
      )?.text,
    ).toBe('Due Mar 5, 2027');
    // A date nobody knows, and a step with no date.
    expect(stepDeadline(step({ deadline: null }), true, t, ctx())).toEqual({
      text: 'Date not known yet',
      flagLabel: null,
    });
    expect(stepDeadline(step({ deadlineSource: null }), true, t, ctx())).toBeNull();
  });

  it('the same day in both zones', async () => {
    const seen: string[] = [];
    await eachZone((zone) => {
      seen.push(zone);
      const now = new Date('2027-03-01T17:00:00.000Z');
      const due = step({ deadline: { date: '2027-03-05', time: null, timezone: ZONE } });
      expect(stepDeadline(due, true, t, { locale: 'en', now })?.text).toBe('Due Fri, Mar 5');
      const months = presentCalendarMonths(
        [
          {
            kind: 'deadline',
            date: '2027-03-05',
            closesTime: null,
            timezone: null,
            sourceUrl: null,
          },
        ],
        t,
        { locale: 'en', now },
      );
      expect(months[0]?.label).toBe('March 2027');
      expect(months[0]?.days[0]).toMatchObject({ day: '5', weekday: 'Fri' });
    });
    expect(seen).toHaveLength(2);
  });

  it('eligibility words and states', () => {
    expect(eligibilityRequirement(check({}), t)).toBe('Minimum age: 18');
    expect(
      eligibilityRequirement(
        check({ kind: 'a_new_kind' as EligibilityCheck['kind'], value: 'Lives in the county' }),
        t,
      ),
      // A kind with no name of its own is still said to be a requirement.
    ).toBe('Also required: Lives in the county');

    const rows = [
      eligibilityRow(check({ quote: null, sourceUrl: null, confidence: 'low' }), undefined, t),
      // A sure rule without a link has one that is kept back.
      eligibilityRow(check({ quote: null, sourceUrl: null, confidence: 'high' }), undefined, t),
      eligibilityRow(check({}), undefined, t),
      eligibilityRow(check({}), 'meets', t),
      eligibilityRow(check({}), 'check', t),
      eligibilityRow(check({}), 'notSure', t),
    ];
    expect(rows).toEqual([
      { status: 'unknown', statusLabel: t('run:eligibility.noSource') },
      { status: 'check', statusLabel: t('run:eligibility.unanswered') },
      { status: 'check', statusLabel: 'Not answered yet' },
      { status: 'meets', statusLabel: t('run:eligibility.meets') },
      { status: 'check', statusLabel: t('run:eligibility.check') },
      { status: 'check', statusLabel: t('run:eligibility.notSure') },
    ]);
    // A row says what the person said, never a verdict.
    for (const row of rows) {
      expect(row.statusLabel.toLowerCase()).not.toContain('eligible');
    }
  });

  it('calendar months and days', () => {
    const source = 'https://example.test/elections';
    const events: RunCalendarEvent[] = [
      { kind: 'opens', date: '2026-11-02', closesTime: null, timezone: ZONE, sourceUrl: source },
      {
        kind: 'deadline',
        date: '2026-11-27',
        closesTime: '12:00',
        timezone: ZONE,
        sourceUrl: source,
      },
      { kind: 'petition', date: '2026-11-20', closesTime: null, timezone: ZONE, sourceUrl: null },
      { kind: 'election', date: '2027-03-02', closesTime: null, timezone: ZONE, sourceUrl: source },
    ];
    const months = presentCalendarMonths(events, t, ctx());
    expect(months.map((month) => [month.id, month.label])).toEqual([
      ['2026-11', 'November 2026'],
      ['2027-03', 'March 2027'],
    ]);
    const november = months[0]?.days ?? [];
    expect(november.map((day) => [day.id, day.day, day.weekday])).toEqual([
      ['opens', '2', 'Mon'],
      ['petition', '20', 'Fri'],
      ['deadline', '27', 'Fri'],
    ]);
    expect(november.map((day) => day.event)).toEqual([
      t('run:calendar.opens'),
      t('run:calendar.petition'),
      t('run:calendar.deadline'),
    ]);
    expect(november.map((day) => day.note)).toEqual([null, null, 'Closes at 12:00 noon Eastern.']);
    expect(november.map((day) => day.href)).toEqual([source, null, source]);
    expect(months[1]?.days.map((day) => day.event)).toEqual([t('run:calendar.election')]);

    // A closing time with no zone is not shown.
    const bare = presentCalendarMonths(
      [
        {
          kind: 'deadline',
          date: '2026-11-27',
          closesTime: '12:00',
          timezone: null,
          sourceUrl: null,
        },
      ],
      t,
      ctx(),
    );
    expect(bare[0]?.days[0]?.note).toBeNull();
    // A link that is not https is no link.
    const plain = presentCalendarMonths(
      [
        {
          kind: 'opens',
          date: '2026-11-02',
          closesTime: null,
          timezone: null,
          sourceUrl: 'http://example.test/elections',
        },
      ],
      t,
      ctx(),
    );
    expect(plain[0]?.days[0]?.href).toBeNull();
  });

  it('calendar texts', () => {
    const caution = 'Confirm with your election office.';
    const events: RunCalendarEvent[] = [
      { kind: 'opens', date: '2026-11-02', closesTime: null, timezone: ZONE, sourceUrl: null },
      {
        kind: 'deadline',
        date: '2026-11-27',
        closesTime: '12:00',
        timezone: ZONE,
        sourceUrl: null,
      },
      { kind: 'petition', date: '2026-11-20', closesTime: null, timezone: ZONE, sourceUrl: null },
      { kind: 'election', date: '2027-03-02', closesTime: null, timezone: ZONE, sourceUrl: null },
    ];
    const input = { events, officeTitle: 'Fixture County Treasurer', placeName: 'Wren County' };
    const texts = presentCalendarTexts(input, t);
    expect(texts.ownCalendarName).toBe(t('common:device.calendar.ownCalendarName'));
    expect(texts.ownCalendarName).not.toContain('{{');
    expect(texts.ownCalendarName.endsWith(' deadlines')).toBe(true);
    const words = { office: input.officeTitle, place: input.placeName };
    expect(texts.byKey.opens).toEqual({
      title: t('calendar:events.opens', words),
      notes: caution,
    });
    expect(texts.byKey.petition).toEqual({
      title: t('calendar:events.petition', words),
      notes: caution,
    });
    expect(texts.byKey.election).toEqual({
      title: t('calendar:events.election', words),
      notes: caution,
    });
    expect(texts.byKey.deadline).toEqual({
      title: 'Filing deadline: Fixture County Treasurer, Wren County',
      notes: `Closes at 12:00 noon Eastern.\n${caution}`,
    });

    const untimed = presentCalendarTexts(
      {
        ...input,
        events: [
          {
            kind: 'deadline',
            date: '2026-11-27',
            closesTime: null,
            timezone: ZONE,
            sourceUrl: null,
          },
        ],
      },
      t,
    );
    expect(untimed.byKey.deadline?.notes).toBe(`Closing time not known yet.\n${caution}`);
    expect(Object.keys(untimed.byKey)).toEqual(['deadline']);

    // An hour the source states is told although the zone has no name, as the calendar file tells it.
    const unzoned = presentCalendarTexts(
      {
        ...input,
        events: [
          {
            kind: 'deadline',
            date: '2026-11-27',
            closesTime: '17:00',
            timezone: null,
            sourceUrl: null,
          },
        ],
      },
      t,
    );
    expect(unzoned.byKey.deadline?.notes).toBe(`Closes at 5:00 pm local time.\n${caution}`);
  });

  it('a report is named by its own name, and an unsure day says so', () => {
    const due = (key: string, date: string, disputed: boolean): RunCalendarEvent => ({
      kind: 'report',
      date,
      closesTime: null,
      timezone: null,
      sourceUrl: 'https://example.test/law',
      report: { key, name: 'Pre-general report', disputed },
    });
    const events: RunCalendarEvent[] = [
      {
        kind: 'election',
        date: '2027-03-30',
        closesTime: null,
        timezone: null,
        sourceUrl: null,
        expected: true,
      },
      due('zz_pre-general-2027', '2027-03-18', false),
      due('zz_q1-2027', '2027-03-05', true),
    ];
    const days = presentCalendarMonths(events, t, ctx()).flatMap((month) => month.days);
    expect(days.map((day) => [day.id, day.event, day.note])).toEqual([
      [
        'report-zz_q1-2027',
        'Pre-general report due',
        "The agency's own calendar gives another day.",
      ],
      ['report-zz_pre-general-2027', 'Pre-general report due', null],
      ['election', 'Election day', 'Expected, not confirmed yet.'],
    ]);
    const caution = 'Confirm with your election office.';
    const { byKey } = presentCalendarTexts(
      { events, officeTitle: 'Fixture County Treasurer', placeName: 'Wren County' },
      t,
    );
    expect(byKey).toEqual({
      'report-zz_q1-2027': {
        title: 'Pre-general report due: Fixture County Treasurer, Wren County',
        notes: `The agency's own calendar gives another day. Check with the agency.\n${caution}`,
      },
      'report-zz_pre-general-2027': {
        title: 'Pre-general report due: Fixture County Treasurer, Wren County',
        notes: caution,
      },
      election: {
        title: 'Election day: Fixture County Treasurer, Wren County',
        notes: `This day is expected. It is not confirmed yet.\n${caution}`,
      },
    });
  });

  it('petition', () => {
    const base = planData().plan;
    const due = { date: '2026-11-27', time: null, timezone: ZONE };
    const known = presentPetition(
      planWith({
        signatures: { ...base.signatures, required: { value: 85, meta: PROOF } },
        petition: { ...base.petition, collected: 61, due },
      }),
      t,
      ctx(),
    );
    expect(known).toEqual({
      collected: 61,
      needed: { text: '85', about: false },
      neededCount: 85,
      label: '61 of 85 signatures collected. Due Fri, Nov 27.',
      dueLine: 'Due Fri, Nov 27',
      editLabel: t('run:petition.edit'),
    });

    const estimate = presentPetition(
      planWith({
        signatures: {
          ...base.signatures,
          required: { value: 1200, meta: { ...PROOF, confidence: 'low' } },
        },
        petition: { ...base.petition, collected: 61, due: null },
      }),
      t,
      ctx(),
    );
    expect(estimate.label).toBe('61 of about 1,200 signatures collected.');
    expect(estimate.needed).toEqual({ text: '1,200', about: true });
    expect(estimate.dueLine).toBeNull();

    const unknown = presentPetition(
      planWith({
        signatures: { ...base.signatures, required: { value: null, meta: null } },
        petition: { ...base.petition, collected: null, due },
      }),
      t,
      ctx(),
    );
    expect(unknown.neededCount).toBeNull();
    expect(unknown.needed.text).toBeNull();
    expect(unknown.collected).toBe(0);
    expect(unknown.label).toBe(
      '0 signatures collected. The number needed is not known yet. Due Fri, Nov 27.',
    );
  });

  it('form rows', () => {
    const petition = presentFormRow(
      formWith({ kind: 'petition', sheetsToPrint: 11, preparedOn: '2026-11-09' }),
      t,
      ctx(),
    );
    expect(petition.lines).toEqual(['Official form, checked Nov 9, 2026', 'Print 11 sheets']);
    expect(petition.action).toBe('fill');
    expect(
      presentFormRow(formWith({ kind: 'petition', sheetsToPrint: 1 }), t, ctx()).lines[1],
    ).toBe('Print 1 sheet');
    // Only a petition says its sheets.
    expect(
      presentFormRow(formWith({ kind: 'declaration', sheetsToPrint: 11 }), t, ctx()).lines,
    ).toHaveLength(1);
    expect(presentFormRow(formWith({ status: 'link_only' }), t, ctx()).action).toBe('open');
    expect(presentFormRow(formWith({ fieldMap: null }), t, ctx()).action).toBe('open');
  });

  it('the votes to win source line', () => {
    expect(
      winSourceText(
        { url: 'https://www.example.test/elections', checkedAt: '2026-11-09T15:00:00.000Z' },
        t,
        ctx(),
      ),
    ).toBe('example.test. Checked Nov 9.');
    expect(
      winSourceText({ url: 'https://www.example.test/elections', checkedAt: null }, t, ctx()),
    ).toBe('example.test');
  });

  it('form fields and values', () => {
    const fields = formFields(
      fieldMap([field('name', 40), field('address', null), field('name', 30)]),
    );
    expect(fields).toEqual([
      { source: 'name', maxLength: 30 },
      { source: 'address', maxLength: null },
    ]);
    expect(
      toFillValues(
        {
          name: '  Dana Fixture ',
          address: '   ',
          office: 'Not asked for',
          district: '',
          election_date: '',
          party: '',
        },
        fields,
      ),
    ).toEqual({
      name: 'Dana Fixture',
      address: null,
      office: null,
      district: null,
      election_date: null,
      party: null,
    });

    const data = planData();
    const opened = formInitialValues(
      {
        fields: [
          { source: 'name' },
          { source: 'address' },
          { source: 'office' },
          { source: 'district' },
          { source: 'election_date' },
        ],
        data: {
          ...data,
          plan: planWith({
            election:
              data.plan.election === null
                ? null
                : { ...data.plan.election, electionDate: '2027-03-02' },
          }),
        },
        remembered: {
          name: 'Dana Fixture',
          address: '1 Fixture Lane',
          office: null,
          district: null,
          election_date: null,
          party: null,
        },
      },
      t,
      ctx(),
    );
    expect(opened).toEqual({
      name: 'Dana Fixture',
      address: '1 Fixture Lane',
      office: data.declaration.office.title,
      district: data.declaration.office.district.name,
      election_date: 'March 2, 2027',
      party: '',
    });
  });

  it("a holder's track as facts", () => {
    const track = planData().plan.track;
    if (track === null) {
      throw new Error('the fixture has no track');
    }
    const facts = presentTrackFacts(
      {
        ...track,
        opensOn: null,
        closesOn: '2026-11-27',
        closesTime: '12:00',
        timezone: ZONE,
        feeCents: 0,
        signatures: 1200,
        fieldMeta: {
          closesOn: PROOF,
          feeCents: PROOF,
          signatures: { ...PROOF, confidence: 'low' },
        },
      },
      t,
      ctx(),
    );
    expect(facts.map((fact) => [fact.label, fact.value.text, fact.value.about])).toEqual([
      [t('run:track.opens'), null, false],
      [t('run:track.closes'), 'Fri, Nov 27 at 12:00 noon Eastern', false],
      [t('run:track.fee'), t('office:filing.noFee'), false],
      [t('run:track.signatures'), '1,200', true],
    ]);
  });

  it('the deadline the plan counts to', () => {
    const data = planData();
    expect(planDeadline({ ...data, plan: planWith({ election: null }) })).toBeNull();
    const own = planDeadline(data);
    expect(own?.window.closesOn).toBe(data.plan.track?.closesOn);
    expect(own?.conflict).toBe(data.plan.deadlineConflict);
    // With no track of its own the plan counts to the election's window.
    const headline = planDeadline({ ...data, plan: planWith({ track: null }) });
    expect(headline?.window.closesOn).toBe(data.plan.election?.filingDeadline?.date ?? null);
  });

  it('counts days to file only while filing is open on its line, and closes at its hour', () => {
    const base = planData();
    const { track } = base.plan;
    if (track === null) throw new Error('the fixture has no track');
    const dates = { closesOn: '2027-01-07', closesTime: '17:00', timezone: ZONE };
    const on = (over: Partial<typeof track>) => ({
      ...base,
      plan: planWith({ phase: 'open', track: { ...track, ...dates, ...over } }),
    });
    const opens = on({ opensOn: '2027-01-05', openingBasis: null });
    const noon = new Date('2027-01-03T17:00:00.000Z');
    expect(planFilingOpen(opens, noon)).toBe(false);
    expect(planFilingOpen(opens, new Date('2027-01-05T05:00:00.000Z'))).toBe(true);
    // No opening day: only a law that sets none opens the line.
    expect(planFilingOpen(on({ opensOn: null, openingBasis: null }), noon)).toBe(false);
    expect(planFilingOpen(on({ opensOn: null, openingBasis: 'not_set_by_law' }), noon)).toBe(true);

    expect(planPhase(opens, new Date('2027-01-07T21:59:59.000Z'))).toBe('open');
    expect(planPhase(opens, new Date('2027-01-07T22:00:00.000Z'))).toBe('closed');
    expect(planFilingOpen(opens, new Date('2027-01-07T22:00:00.000Z'))).toBe(false);
  });

  it('names every day of the plan that can pass while it is open', () => {
    const deadline = { date: '2027-01-02', time: '16:00', timezone: ZONE };
    const data = {
      ...planData(),
      plan: planWith({ steps: [step({ deadline }), step({ deadline: null })] }),
    };
    expect(planWindows(data)).toEqual([
      planDeadline(data)?.window,
      { opensOn: null, closesOn: '2027-01-02', closesTime: '16:00', zone: ZONE },
    ]);
  });

  it('the assumptions of the estimate', () => {
    const says = (key: string, value: number | null, unit: string): string | null =>
      assumptionSentence({ key, value, unit }, t, ctx());
    expect(says('conversations_per_vote', 3, 'count')).toBe('3 conversations for each vote needed');
    expect(says('dollars_floor', 150000, 'cents')).toBe('At least $1,500 in all');
    expect(says('filing_fee', 2500, 'cents')).toBe('Filing fee: $25');
    // The fee's own fact says a fee nobody knows; an assumption with no words is left out.
    expect(says('filing_fee', null, 'cents')).toBeNull();
    expect(says('a_new_assumption', 4, 'count')).toBeNull();
  });
});
