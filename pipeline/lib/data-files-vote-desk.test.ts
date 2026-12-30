import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DATA_FILE_LOADERS,
  VOTE_DESK_FILE,
  VoteDeskFileSchema,
  duePapersOn,
  evaluateMissingPaperAlarms,
  indexVoteDesk,
  loadVoteDesk,
  loadVoteDeskSync,
  planSeatDeskEntry,
} from './data-files.ts';
import { DataFileError, parseYamlWith } from './yaml.ts';

function problemsOf(yaml: string): readonly string[] {
  try {
    parseYamlWith(yaml, 'data/vote-desk.yaml', VoteDeskFileSchema);
  } catch (error) {
    if (error instanceof DataFileError) {
      return error.problems;
    }
    throw error;
  }
  return [];
}

describe('data/vote-desk.yaml loader and schema', () => {
  it('loads and validates all three vote-desk tables with exact row counts', async () => {
    const file = await loadVoteDesk();
    expect(file).not.toBeNull();
    if (file === null) {
      throw new Error('Expected committed data/vote-desk.yaml to load');
    }

    const bodyCalendars = file.calendars.filter((entry) => entry.scope === 'body_kind');
    const placeCalendars = file.calendars.filter((entry) => entry.scope === 'place');
    const queuedSeats = file.seats_up.filter((entry) => entry.in_spring_queue);
    const notUpSeats = file.seats_up.filter((entry) => !entry.in_spring_queue);

    expect(file.schema_version).toBe(1);
    expect(file.season).toBe('2027-spring');
    expect(file.calendars).toHaveLength(117);
    expect(bodyCalendars).toHaveLength(40);
    expect(placeCalendars).toHaveLength(77);
    expect(file.papers).toHaveLength(118);
    expect(file.seats_up).toHaveLength(70);
    expect(queuedSeats).toHaveLength(60);
    expect(notUpSeats).toHaveLength(10);

    // Verified Massachusetts spring town elections with early-January / late-December filing.
    const bedford = placeCalendars.find(
      (entry) => entry.state === 'MA' && entry.place_and_offices.startsWith('Bedford:'),
    );
    expect(bedford?.vote_day).toBe('2027-03-13');
    expect(bedford?.filing_first_day).toBe('2027-01-12');
    expect(bedford?.filing_last_day).toBe('2027-01-22 17:00');
    expect(bedford?.verified).toBe(true);

    const freetown = placeCalendars.find(
      (entry) => entry.state === 'MA' && entry.place_and_offices.startsWith('Freetown:'),
    );
    expect(freetown?.vote_day).toBe('2027-04-05');
    expect(freetown?.filing_first_day).toBe('2026-12-28');
    expect(freetown?.filing_last_day).toBe('2027-02-12 17:00');
    expect(freetown?.verified).toBe(true);

    // Arkansas has no May 2027 school election and must not appear in calendars.
    expect(file.calendars.some((entry) => entry.state === 'AR')).toBe(false);

    // Verified Illinois withdrawal deadline is 2027-01-28 (68 days before April 6).
    const ilCalendar = bodyCalendars.find((entry) => entry.calendar_id === 'IL-1');
    expect(ilCalendar?.last_day_to_withdraw).toBe('2027-01-28');

    // Verified Montana school trustee withdrawal deadline matches MCA 20-3-305(3)(b)
    // (same 5 pm closing as filing, while write-in declaration stays 2027-03-01).
    const mt1Calendar = bodyCalendars.find((entry) => entry.calendar_id === 'MT-1');
    const mt2Calendar = bodyCalendars.find((entry) => entry.calendar_id === 'MT-2');
    expect(mt1Calendar?.last_day_to_withdraw).toBe('2027-02-03');
    expect(mt2Calendar?.last_day_to_withdraw).toBe('2027-02-08 5 pm');
    expect(mt2Calendar?.write_in_rule).toBe('2027-03-01');

    // Deeply frozen and registered in DATA_FILE_LOADERS.
    expect(Object.isFrozen(file)).toBe(true);
    expect(Object.isFrozen(file.papers)).toBe(true);
    expect(Object.isFrozen(file.papers[0])).toBe(true);
    expect(loadVoteDeskSync()).toEqual(file);
    expect(DATA_FILE_LOADERS['voteDesk']).toBe(loadVoteDesk);
    expect(VOTE_DESK_FILE).toBe('vote-desk.yaml');
  });

  it('returns null when vote-desk.yaml is absent and loads a custom valid file', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pipeline-vote-desk-'));
    try {
      await expect(loadVoteDesk(dir)).resolves.toBeNull();
      expect(loadVoteDeskSync(dir)).toBeNull();

      await writeFile(
        join(dir, VOTE_DESK_FILE),
        [
          'schema_version: 1',
          "season: '2027-spring'",
          'calendars:',
          '  - scope: body_kind',
          '    calendar_id: ZZ-1',
          '    state: ZZ',
          '    kind_of_body: town board',
          "    vote_day: '2027-03-09'",
          '    unopposed_class: B',
          '    verification: verified_law',
          'papers:',
          '  - state: ZZ',
          '    calendar_id: ZZ-1',
          '    kind_of_body: town board',
          '    paper: who_filed',
          "    first_day: '2027-01-02'",
          "    last_day: '2027-01-12'",
          '    missing_alarm_after_days: 3',
          '    urls:',
          '      - https://example.gov/filings',
          '    rule: Ask weekly; raise county alarm 3 days past close.',
          'seats_up:',
          '  - state: ZZ',
          '    kind_of_body: town supervisor',
          '    in_spring_queue: true',
          '    calendar_id: ZZ-1',
          '    paper_group: town board',
          '    seats_modelled: 300',
          '    open_seats_now: 90',
          '    share_up: 0.33',
          '    share_basis: one third each year',
          '    open_and_up_estimated: 30',
          '    share_papers_can_name: 0.4',
          '    open_seats_filled_estimated: 12',
        ].join('\n'),
      );

      const loaded = await loadVoteDesk(dir);
      expect(loaded?.calendars).toHaveLength(1);
      expect(loaded?.papers).toHaveLength(1);
      expect(loaded?.seats_up).toHaveLength(1);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('rejects broken references, state mismatches, invalid dates, http URLs, and invalid not-up rows', () => {
    const base = [
      'schema_version: 1',
      "season: '2027-spring'",
      'calendars:',
      '  - scope: body_kind',
      '    calendar_id: ZZ-1',
      '    state: ZZ',
      '    kind_of_body: town board',
      "    vote_day: '2027-03-09'",
      '    unopposed_class: B',
      '    verification: verified_law',
      'papers:',
      '  - state: ZZ',
      '    calendar_id: ZZ-1',
      '    kind_of_body: town board',
      '    paper: who_filed',
      "    first_day: '2027-01-02'",
      "    last_day: '2027-01-12'",
      '    missing_alarm_after_days: 3',
      '    urls:',
      '      - https://example.gov/filings',
      '    rule: Ask weekly.',
      'seats_up:',
      '  - state: ZZ',
      '    kind_of_body: town supervisor',
      '    in_spring_queue: true',
      '    calendar_id: ZZ-1',
      '    paper_group: town board',
      '    seats_modelled: 300',
      '    open_seats_now: 90',
      '    share_up: 0.33',
      '    share_basis: one third each year',
      '    open_and_up_estimated: 30',
      '    share_papers_can_name: 0.4',
      '    open_seats_filled_estimated: 12',
    ].join('\n');

    expect(problemsOf(base)).toEqual([]);
    // Calendar prefix mismatch.
    expect(problemsOf(base.replaceAll('ZZ-1', 'YY-1'))).not.toEqual([]);
    // Reversed paper window.
    expect(
      problemsOf(base.replace("last_day: '2027-01-12'", "last_day: '2027-01-01'")),
    ).not.toEqual([]);
    // Non-real calendar date.
    expect(
      problemsOf(base.replace("vote_day: '2027-03-09'", "vote_day: '2027-02-30'")),
    ).not.toEqual([]);
    // HTTP URL rejected.
    expect(problemsOf(base.replace('https://example.gov', 'http://example.gov'))).not.toEqual([]);
    // Unknown calendar_id in papers.
    expect(
      problemsOf(
        base.replace(
          'papers:\n  - state: ZZ\n    calendar_id: ZZ-1',
          'papers:\n  - state: ZZ\n    calendar_id: ZZ-9',
        ),
      ),
    ).not.toEqual([]);
    // Unknown paper_group in seats_up.
    expect(
      problemsOf(base.replace('paper_group: town board', 'paper_group: nonexistent')),
    ).not.toEqual([]);
    // Not-up row with non-zero share_up or non-null calendar_id rejected.
    expect(problemsOf(base.replace('in_spring_queue: true', 'in_spring_queue: false'))).not.toEqual(
      [],
    );
  });
});

describe('vote-desk joins, due windows, and missing-paper alarms', () => {
  it('excludes not-up kinds from the spring queue and joins queued kinds cleanly', async () => {
    const file = await loadVoteDesk();
    expect(file).not.toBeNull();
    if (file === null) {
      throw new Error('Expected committed data/vote-desk.yaml');
    }
    const index = indexVoteDesk(file);

    // Kinds that do not vote in spring 2027 leave the spring queue.
    for (const [state, kindOfBody] of [
      ['KS', 'cemetery district'],
      ['IL', 'township board, clerk, supervisor, road, assessor'],
      ['TX', 'water district'],
      ['WI', 'county board'],
      ['ID', 'fire, cemetery, recreation, soil district; school board'],
    ] as const) {
      const plan = planSeatDeskEntry(index, { state, kindOfBody, asOf: '2027-03-01' });
      expect(plan?.status, `${state} ${kindOfBody}`).toBe('not_up');
      expect(plan?.calendar).toBeNull();
      expect(plan?.papers).toEqual([]);
      expect(plan?.shareIsBoardAverage).toBe(true);
    }

    // Wisconsin WI-1 disambiguates town caucus papers vs city/village/school papers.
    const wiTown = planSeatDeskEntry(index, {
      state: 'WI',
      kindOfBody: 'town board',
      asOf: '2027-01-10',
    });
    expect(wiTown?.status).toBe('queued');
    expect(wiTown?.calendar?.calendar_id).toBe('WI-1');
    expect(wiTown?.papers).toHaveLength(4);
    expect(wiTown?.papers.every((p) => p.kind_of_body === 'town board and officers')).toBe(true);
    expect(wiTown?.activePapers.map((p) => p.paper)).toEqual(['who_filed']);
    expect(wiTown?.shareIsBoardAverage).toBe(true);

    const wiCity = planSeatDeskEntry(index, {
      state: 'WI',
      kindOfBody: 'city and village council',
      asOf: '2027-01-10',
    });
    expect(wiCity?.status).toBe('queued');
    expect(wiCity?.papers.every((p) => p.kind_of_body === 'city, village, school')).toBe(true);

    // Vermont water commissioner uses VT-1 calendar with fire and water district papers.
    const vtWater = planSeatDeskEntry(index, {
      state: 'VT',
      kindOfBody: 'water commissioner',
      asOf: '2027-01-15',
    });
    expect(vtWater?.status).toBe('queued');
    expect(vtWater?.calendar?.calendar_id).toBe('VT-1');
    expect(vtWater?.papers.every((p) => p.kind_of_body === 'fire and water district')).toBe(true);

    // North Dakota school board (ND-2) is queued with its calendar even though no papers exist yet.
    const ndSchool = planSeatDeskEntry(index, {
      state: 'ND',
      kindOfBody: 'school board',
      asOf: '2027-04-10',
    });
    expect(ndSchool?.status).toBe('queued');
    expect(ndSchool?.calendar?.calendar_id).toBe('ND-2');
    expect(ndSchool?.papers).toEqual([]);
  });

  it('finds active due papers on key spring dates', async () => {
    const file = await loadVoteDesk();
    expect(file).not.toBeNull();
    if (file === null) {
      throw new Error('Expected committed data/vote-desk.yaml');
    }

    const jan5 = duePapersOn(file, '2027-01-05');
    expect(
      jan5.some(
        (item) =>
          item.paper.state === 'WI' && item.paper.kind_of_body === 'town board and officers',
      ),
    ).toBe(true);
    expect(jan5.some((item) => item.paper.state === 'MN' && item.paper.paper === 'who_filed')).toBe(
      true,
    );

    const mar10 = duePapersOn(file, '2027-03-10');
    expect(mar10.some((item) => item.paper.state === 'MN' && item.paper.paper === 'result')).toBe(
      true,
    );
    expect(mar10.some((item) => item.paper.state === 'NH' && item.paper.paper === 'result')).toBe(
      true,
    );
  });

  it('raises county missing-paper alarms while holding existing holders', async () => {
    const file = await loadVoteDesk();
    expect(file).not.toBeNull();
    if (file === null) {
      throw new Error('Expected committed data/vote-desk.yaml');
    }

    // MN who_filed closes 2027-01-19; +3 days => alarm fires on 2027-01-22.
    expect(
      evaluateMissingPaperAlarms(
        file,
        [
          {
            countyKey: '27049',
            state: 'MN',
            kindOfBody: 'town supervisor, clerk, treasurer',
            paper: 'who_filed',
            received: false,
          },
        ],
        '2027-01-21',
      ),
    ).toEqual([]);

    const filingAlarms = evaluateMissingPaperAlarms(
      file,
      [
        {
          countyKey: '27049',
          state: 'MN',
          kindOfBody: 'town supervisor, clerk, treasurer',
          paper: 'who_filed',
          received: false,
        },
        {
          countyKey: '27147',
          state: 'MN',
          kindOfBody: 'town supervisor, clerk, treasurer',
          paper: 'who_filed',
          received: true,
        },
      ],
      '2027-01-24',
    );
    expect(filingAlarms).toHaveLength(1);
    expect(filingAlarms[0]).toMatchObject({
      countyKey: '27049',
      state: 'MN',
      calendarId: 'MN-1',
      paper: 'who_filed',
      alarmOn: '2027-01-22',
      overdueDays: 2,
      holdExistingHolder: true,
      escalateToSecondDoor: false,
    });

    // MN result opens 2027-03-10; +21 days => alarm fires on 2027-03-31 with second-door escalation.
    const resultAlarms = evaluateMissingPaperAlarms(
      file,
      [
        {
          countyKey: '27049',
          state: 'MN',
          kindOfBody: 'town supervisor, clerk, treasurer',
          paper: 'result',
          received: false,
        },
      ],
      '2027-04-02',
    );
    expect(resultAlarms).toHaveLength(1);
    expect(resultAlarms[0]).toMatchObject({
      countyKey: '27049',
      state: 'MN',
      calendarId: 'MN-1',
      paper: 'result',
      alarmOn: '2027-03-31',
      overdueDays: 2,
      holdExistingHolder: true,
      escalateToSecondDoor: true,
    });
  });
});
