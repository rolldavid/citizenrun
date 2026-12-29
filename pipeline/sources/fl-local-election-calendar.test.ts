import { describe, expect, it } from 'vitest';
import type { RunContext } from '../lib/runner.ts';
import {
  FL_LOCAL_ELECTION_CALENDAR_URL,
  buildFlCalendarFormBody,
  classifyFlCalendarKind,
  diffFlLocalCalendar,
  joinFlCalendarToCities,
  loadFlCityVoteDays,
  parseFlCalendarDate,
  parseFlLocalCalendarHtml,
  readFlLocalElectionCalendar,
} from './fl-local-election-calendar.ts';
import type { FlCalendarCityRef } from './fl-local-election-calendar.ts';

const SAMPLE_2026_HTML = `<!doctype html><html><body><table>
  <tr><th>Election Date</th><th>Municipality / District</th><th>Election Type</th><th>County</th></tr>
  <tr><td>03/10/2026</td><td>Belle Isle</td><td>Municipal</td><td>Orange</td></tr>
  <tr><td>03/10/2026</td><td>Maitland</td><td>Municipal</td><td>Orange</td></tr>
  <tr><td>02/03/2026</td><td>Naples</td><td>Municipal</td><td>Collier</td></tr>
  <tr><td>11/03/2026</td><td>Belleair</td><td>Referendum</td><td>Pinellas</td></tr>
  <tr><td>11/17/2026</td><td>Bal Harbour</td><td>Runoff</td><td>Miami-Dade</td></tr>
</table></body></html>`;

const SAMPLE_2027_HTML = `<!doctype html><html><body><table>
  <tr><th>Election Date</th><th>Municipality / District</th><th>Election Type</th><th>County</th></tr>
  <tr><td>02/02/2027</td><td>Naples</td><td>Special Election</td><td>Collier</td></tr>
  <tr><td>03/02/2027</td><td>Tampa</td><td>Municipal</td><td>Hillsborough</td></tr>
  <tr><td>04/27/2027</td><td>Tampa</td><td>Runoff</td><td>Hillsborough</td></tr>
  <tr><td>03/09/2027</td><td>Jacksonville</td><td>Municipal</td><td>Duval</td></tr>
  <tr><td>05/18/2027</td><td>Jacksonville</td><td>Municipal</td><td>Duval</td></tr>
  <tr><td>04/13/2027</td><td>Belle Isle</td><td>Runoff</td><td>Orange</td></tr>
  <tr><td>04/13/2027</td><td>Maitland</td><td>Runoff</td><td>Orange</td></tr>
  <tr><td>04/13/2027</td><td>Ocoee</td><td>Runoff</td><td>Orange</td></tr>
  <tr><td>11/02/2027</td><td>Orlando</td><td>Municipal</td><td>Orange</td></tr>
  <tr><td>12/07/2027</td><td>Orlando</td><td>Runoff</td><td>Orange</td></tr>
  <tr><td>03/09/2027</td><td>Palm Beach County Municipalities</td><td>Municipal</td><td>Palm Beach</td></tr>
</table></body></html>`;

const SAMPLE_CITIES: readonly FlCalendarCityRef[] = [
  { unitKey: 'census:207658', name: 'Naples city', county: 'Collier County' },
  { unitKey: 'census:161633', name: 'Tampa city', county: 'Hillsborough County' },
  { unitKey: 'census:101942', name: 'Jacksonville city', county: 'Duval County' },
  { unitKey: 'census:161663', name: 'Belle Isle city', county: 'Orange County' },
  { unitKey: 'census:124270', name: 'Maitland city', county: 'Orange County' },
  { unitKey: 'census:161664', name: 'Ocoee city', county: 'Orange County' },
  { unitKey: 'census:161665', name: 'Orlando city', county: 'Orange County' },
  { unitKey: 'census:207683', name: 'Belleair town', county: 'Pinellas County' },
  { unitKey: 'census:161603', name: 'Bal Harbour village', county: 'Miami-Dade County' },
];

describe('Florida Division of Elections local election calendar reader', () => {
  it('builds the required form POST body and parses calendar date formats', () => {
    expect(buildFlCalendarFormBody(2027)).toBe(
      'county=ALL&year=2027&FormsButton1=List+Election+Dates',
    );
    expect(parseFlCalendarDate('03/09/2027')).toBe('2027-03-09');
    expect(parseFlCalendarDate('2027-02-02')).toBe('2027-02-02');
    expect(parseFlCalendarDate('March 2, 2027')).toBe('2027-03-02');
    expect(parseFlCalendarDate('not a date')).toBeNull();
  });

  it('classifies Municipal, General, Special, Runoff, and Referendum kinds properly', () => {
    expect(classifyFlCalendarKind('Municipal')).toEqual({
      category: 'election',
      electionKind: 'general',
    });
    expect(classifyFlCalendarKind('General Election')).toEqual({
      category: 'election',
      electionKind: 'general',
    });
    expect(classifyFlCalendarKind('Special Election')).toEqual({
      category: 'election',
      electionKind: 'special',
    });
    expect(classifyFlCalendarKind('Runoff')).toEqual({
      category: 'runoff',
      electionKind: null,
    });
    expect(classifyFlCalendarKind('Mail Ballot Referendum')).toEqual({
      category: 'referendum',
      electionKind: null,
    });
  });

  it('joins 2026 and 2027 rows to cities, stores last vote days, and holds runoff-only cities', () => {
    const rows = [
      ...parseFlLocalCalendarHtml(SAMPLE_2026_HTML),
      ...parseFlLocalCalendarHtml(SAMPLE_2027_HTML),
    ];
    const joined = joinFlCalendarToCities(rows, SAMPLE_CITIES, '2026-12-29');

    const byKey = new Map(joined.matched.map((c) => [c.unitKey, c]));
    expect(byKey.get('census:207658')).toMatchObject({
      lastVoteDate: '2026-02-03',
      nextVoteDate: '2027-02-02',
      nextElectionKind: 'special',
      heldRunoffOnly: false,
    });
    expect(byKey.get('census:161633')).toMatchObject({
      nextVoteDate: '2027-03-02',
      nextElectionKind: 'general',
      possibleRunoffDate: '2027-04-27',
      heldRunoffOnly: false,
    });
    expect(byKey.get('census:101942')).toMatchObject({
      nextVoteDate: '2027-03-09',
      nextElectionKind: 'general',
      heldRunoffOnly: false,
    });
    // Belle Isle, Maitland, and Ocoee list only a 2027 runoff -> held with nextVoteDate null!
    for (const heldKey of ['census:161663', 'census:124270', 'census:161664']) {
      expect(byKey.get(heldKey)?.nextVoteDate, heldKey).toBeNull();
      expect(byKey.get(heldKey)?.possibleRunoffDate, heldKey).toBe('2027-04-13');
      expect(byKey.get(heldKey)?.heldRunoffOnly, heldKey).toBe(true);
    }
    // Referendum-only city gets neither nextVoteDate nor lastVoteDate.
    expect(byKey.get('census:207683')).toMatchObject({
      lastVoteDate: null,
      nextVoteDate: null,
      heldRunoffOnly: false,
    });
    // Past runoff records lastVoteDate for stale-holder gating.
    expect(byKey.get('census:161603')).toMatchObject({
      lastVoteDate: '2026-11-17',
      nextVoteDate: null,
    });
    // Countywide aggregate Palm Beach row stays unmatched rather than misjoining a single town.
    expect(joined.unmatchedRows.map((r) => r.place)).toEqual(['Palm Beach County Municipalities']);
  });

  it('fetches current and next year via POST and logs newly added and removed calendar rows', async () => {
    const logged: { event: string; payload: Record<string, unknown> }[] = [];
    const requests: { url: string; body: string }[] = [];

    const ctx = {
      today: '2026-12-29',
      now: new Date('2026-12-29T12:00:00.000Z'),
      log: {
        info: (event: string, payload: Record<string, unknown>) => {
          logged.push({ event, payload });
        },
      },
      fetcher: {
        stream: async (
          req: { url: string; body?: Uint8Array },
          onBody: (
            body: AsyncIterable<Buffer>,
            meta: { contentType: string | null },
          ) => Promise<'done' | 'abort'>,
        ) => {
          const bodyStr = req.body ? new TextDecoder().decode(req.body) : '';
          requests.push({ url: req.url, body: bodyStr });
          const html = bodyStr.includes('year=2026') ? SAMPLE_2026_HTML : SAMPLE_2027_HTML;
          async function* chunks() {
            yield await Promise.resolve(Buffer.from(html, 'utf8'));
          }
          const outcome = await onBody(chunks(), { contentType: 'text/html' });
          return {
            kind: 'streamed' as const,
            status: 200,
            finalUrl: FL_LOCAL_ELECTION_CALENDAR_URL,
            aborted: outcome === 'abort',
          };
        },
      },
    } as unknown as RunContext;

    const prior = parseFlLocalCalendarHtml(SAMPLE_2026_HTML);
    const res = await readFlLocalElectionCalendar(ctx, {
      cities: SAMPLE_CITIES,
      previousRows: [
        ...prior,
        {
          date: '2027-03-02',
          place: 'Cancelled Town',
          kind: 'Municipal',
          county: 'Polk',
          category: 'election',
          electionKind: 'general',
        },
      ],
    });

    expect(requests).toEqual([
      {
        url: FL_LOCAL_ELECTION_CALENDAR_URL,
        body: 'county=ALL&year=2026&FormsButton1=List+Election+Dates',
      },
      {
        url: FL_LOCAL_ELECTION_CALENDAR_URL,
        body: 'county=ALL&year=2027&FormsButton1=List+Election+Dates',
      },
    ]);
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.diff?.added).toHaveLength(11);
    expect(res.diff?.removed).toHaveLength(1);
    expect(res.diff?.removed[0]?.place).toBe('Cancelled Town');
    expect(logged).toHaveLength(1);
    expect(logged[0]?.event).toBe('fl_local_calendar.diff');
    expect(logged[0]?.payload).toMatchObject({ added: 11, removed: 1, unchanged: 5 });

    const directDiff = diffFlLocalCalendar(prior, res.rows);
    expect(directDiff.added).toHaveLength(11);
    expect(directDiff.removed).toHaveLength(0);
  });

  it('loads data/fl-city-vote-days.yaml with 213 joined cities, 196 prior 2026 votes, 30 dated 2027 cities, and 3 held runoff-only cities', async () => {
    const file = await loadFlCityVoteDays();
    expect(file.cities).toHaveLength(213);
    expect(file.cities.filter((c) => c.last_vote_date !== null)).toHaveLength(196);
    expect(file.cities.filter((c) => c.next_vote_date !== null)).toHaveLength(30);
    expect(file.cities.filter((c) => c.held_runoff_only)).toHaveLength(3);

    const byKey = new Map(file.cities.map((c) => [c.unit_key, c]));
    expect(byKey.get('census:101942')?.next_vote_date).toBe('2027-03-09');
    expect(byKey.get('census:161633')?.next_vote_date).toBe('2027-03-02');
    expect(byKey.get('census:207658')?.next_vote_date).toBe('2027-02-02');
    expect(byKey.get('census:161663')?.held_runoff_only).toBe(true);
    expect(byKey.get('census:124270')?.held_runoff_only).toBe(true);
    expect(byKey.get('census:161664')?.held_runoff_only).toBe(true);
  });
});
