import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  LIST_WATCH_DAILY_CADENCE_DAYS,
  LIST_WATCH_DEFAULT_CADENCE_DAYS,
  evaluateListWatchSchedule,
  loadFormsListWatchCsv,
  parseFormsListWatchCsv,
  planListPageWatches,
} from './list-watch.ts';

describe('evaluateListWatchSchedule', () => {
  it('defaults to weekly outside the 30-day pre-window through close span', () => {
    const decision = evaluateListWatchSchedule({
      today: '2027-01-15',
      lastCheckedOn: '2027-01-10',
      windowOpensOn: '2027-03-01',
      windowClosesOn: '2027-03-15',
    });
    expect(decision).toEqual({
      cadence: 'weekly',
      cadenceDays: LIST_WATCH_DEFAULT_CADENCE_DAYS,
      nextCheckOn: '2027-01-17',
      due: false,
      dailyWindowActive: false,
    });

    const weeklyDue = evaluateListWatchSchedule({
      today: '2027-01-17',
      lastCheckedOn: '2027-01-10',
      windowOpensOn: '2027-03-01',
      windowClosesOn: '2027-03-15',
    });
    expect(weeklyDue.due).toBe(true);
    expect(weeklyDue.cadence).toBe('weekly');
  });

  it('switches to daily when today >= windowOpensOn - 30d and today <= windowClosesOn', () => {
    // 2027-03-01 minus 30 days = 2027-01-30
    const atLeadBoundary = evaluateListWatchSchedule({
      today: '2027-01-30',
      lastCheckedOn: '2027-01-29',
      windowOpensOn: '2027-03-01',
      windowClosesOn: '2027-03-15',
    });
    expect(atLeadBoundary).toEqual({
      cadence: 'daily',
      cadenceDays: LIST_WATCH_DAILY_CADENCE_DAYS,
      nextCheckOn: '2027-01-30',
      due: true,
      dailyWindowActive: true,
    });

    // On closing day itself: still daily
    const onCloseDay = evaluateListWatchSchedule({
      today: '2027-03-15',
      lastCheckedOn: '2027-03-15',
      windowOpensOn: '2027-03-01',
      windowClosesOn: '2027-03-15',
    });
    expect(onCloseDay).toEqual({
      cadence: 'daily',
      cadenceDays: 1,
      nextCheckOn: '2027-03-16',
      due: false,
      dailyWindowActive: true,
    });

    // Day after close: reverts to weekly
    const afterClose = evaluateListWatchSchedule({
      today: '2027-03-16',
      lastCheckedOn: '2027-03-15',
      windowOpensOn: '2027-03-01',
      windowClosesOn: '2027-03-15',
    });
    expect(afterClose.cadence).toBe('weekly');
    expect(afterClose.nextCheckOn).toBe('2027-03-22');
    expect(afterClose.due).toBe(false);
  });
});

describe('parseFormsListWatchCsv & loadFormsListWatchCsv', () => {
  const sampleCsv = [
    'state,form_id,title,source_url,page_that_lists_it,window_opens_on,window_closes_on,next_election_year',
    'WI,wi-el-169,"Nomination Paper, Nonpartisan",https://elections.example.gov/el-169.pdf,https://elections.example.gov/forms,2027-01-01,2027-01-15,2027',
    'MI,mi-affidavit,Affidavit of Identity,https://mi.example.gov/affidavit.pdf,https://mi.example.gov/candidate-forms,2027-04-01,2027-04-20,2027',
    'XX,invalid-state,Ignored,,https://invalid.example.gov/forms,,,',
    'OK,ok-missing-list,Ignored,https://ok.example.gov/form.pdf,,,,2027',
  ].join('\n');

  it('parses forms.csv with page_that_lists_it and skips rows without valid state or list URL', () => {
    const rows = parseFormsListWatchCsv(sampleCsv);
    expect(rows).toEqual([
      {
        state: 'WI',
        formId: 'wi-el-169',
        title: 'Nomination Paper, Nonpartisan',
        sourceUrl: 'https://elections.example.gov/el-169.pdf',
        listPageUrl: 'https://elections.example.gov/forms',
        windowOpensOn: '2027-01-01',
        windowClosesOn: '2027-01-15',
        nextElectionYear: 2027,
      },
      {
        state: 'MI',
        formId: 'mi-affidavit',
        title: 'Affidavit of Identity',
        sourceUrl: 'https://mi.example.gov/affidavit.pdf',
        listPageUrl: 'https://mi.example.gov/candidate-forms',
        windowOpensOn: '2027-04-01',
        windowClosesOn: '2027-04-20',
        nextElectionYear: 2027,
      },
    ]);
  });

  it('loads from disk and returns null cleanly when the optional CSV path does not exist', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'forms-list-watch-'));
    const csvPath = join(dir, 'forms.csv');
    writeFileSync(csvPath, sampleCsv, 'utf8');
    expect(await loadFormsListWatchCsv(csvPath)).toHaveLength(2);
    expect(await loadFormsListWatchCsv(join(dir, 'absent.csv'))).toBeNull();
  });

  it('plans deduplicated list-page watches from FormEntry.list_page_url and CSV rows', () => {
    const csvRows = parseFormsListWatchCsv(sampleCsv);
    const planned = planListPageWatches({
      today: '2027-01-05',
      entries: [
        {
          state: 'WI',
          entry: {
            id: 'wi-el-162',
            list_page_url: 'https://elections.example.gov/forms',
          },
          windowOpensOn: '2027-01-01',
          windowClosesOn: '2027-01-15',
        },
      ],
      csvRows,
      lastCheckedByUrl: new Map([
        ['https://elections.example.gov/forms', '2027-01-04'],
        ['https://mi.example.gov/candidate-forms', '2027-01-03'],
      ]),
    });

    expect(planned).toHaveLength(2);
    // WI is in daily window and due (last checked 2027-01-04, today 2027-01-05); deduplicated forms.
    expect(planned[0]).toMatchObject({
      state: 'WI',
      listPageUrl: 'https://elections.example.gov/forms',
      formIds: ['wi-el-162', 'wi-el-169'],
      cadence: 'daily',
      due: true,
    });
    // MI is outside pre-window and checked 2 days ago -> weekly, not due yet.
    expect(planned[1]).toMatchObject({
      state: 'MI',
      listPageUrl: 'https://mi.example.gov/candidate-forms',
      formIds: ['mi-affidavit'],
      cadence: 'weekly',
      due: false,
      nextCheckOn: '2027-01-10',
    });
  });
});
