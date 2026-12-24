import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  AR_ARACD_MEETINGS,
  AR_ARACD_MEETINGS_URL,
  parseArArcdMeetings,
  readArArcdMeetings,
} from './ar-aracd-meetings.ts';

const DAY = '2026-12-22';

function scheduleHtml(
  rows: ReadonlyArray<{
    district: string;
    city: string;
    date: string;
    time: string;
    location: string;
  }>,
): string {
  const trs = rows
    .map(
      (r) =>
        `<tr><td>${r.district}</td><td>${r.city}</td><td>${r.date}</td><td>${r.time}</td><td>${r.location}</td></tr>`,
    )
    .join('');
  return `<!doctype html><html><body><table><tr><td>District</td><td>Office Location</td><td>Meeting Date</td><td>Time</td><td>Location</td></tr>${trs}</table></body></html>`;
}

describe('Arkansas ARACD conservation district meetings adapter', () => {
  it('parses district meeting schedules and excludes venue locations', () => {
    const html = scheduleHtml([
      {
        district: 'Arkansas County',
        city: 'Dewitt',
        date: 'First Thursday',
        time: '8:00 a.m.',
        location: '100 Main St Suite 2',
      },
      {
        district: 'Cossatot',
        city: 'De Queen',
        date: 'Second Monday',
        time: '5:30 p.m.',
        location: 'District Office',
      },
      {
        district: 'Misissippi County',
        city: 'Blytheville',
        date: 'Third Tuesday',
        time: '1:00 p.m.',
        location: 'District Office',
      },
      {
        district: 'Ashley County',
        city: 'Hamburg',
        date: 'TBA',
        time: '9:00 a.m.',
        location: 'District Office',
      },
    ]);
    const result = parseArArcdMeetings(html, DAY);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.counts.droppedContact).toBe(0);
    expect(result.counts.unread).toBe(1);
    expect(result.rows).toHaveLength(3);
    expect(
      result.rows.map((r) => ({
        name: r.unit.name,
        county: r.unit.county,
        schedule: r.meetingSchedule,
      })),
    ).toEqual([
      {
        name: 'Arkansas County Conservation District',
        county: 'Arkansas',
        schedule: 'First Thursday at 8:00 a.m.',
      },
      {
        name: 'Cossatot Conservation District',
        county: null,
        schedule: 'Second Monday at 5:30 p.m.',
      },
      {
        name: 'Mississippi County Conservation District',
        county: 'Mississippi',
        schedule: 'Third Tuesday at 1:00 p.m.',
      },
    ]);
  });

  it('rejects pages without a schedule table', () => {
    expect(parseArArcdMeetings('<html><body>empty</body></html>', DAY).kind).toBe('format');
  });

  it('reads via fetcher', async () => {
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [AR_ARACD_MEETINGS_URL]: {
        body: scheduleHtml([
          {
            district: 'Benton County',
            city: 'Bentonville',
            date: 'Second Tuesday',
            time: '11:00 a.m.',
            location: 'District Office',
          },
        ]),
        contentType: 'text/html; charset=utf-8',
      },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date(DAY) });
    const result = await readArArcdMeetings(ctx);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.directory).toBe(AR_ARACD_MEETINGS.key);
    expect(result.rows).toHaveLength(1);
  });
});
