import { describe, expect, it } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { harness } from '../../crawlers/discover.fixtures.ts';
import {
  isNoNoticeOnFile,
  noticeName,
  noticeSigningDay,
  noticeUrl,
  parseCoNotice,
  parseCoNoticeLinks,
  personOf,
  readCoPage,
} from '../../sources/state-local-rosters/co-notices.ts';
import { mergeRosterHolders, withoutContactData } from '../s09-local.ts';
import {
  CO_DIRECT_NOTICE_SEEDS,
  CO_NOTICE_BATCH,
  CO_NOTICE_NAME_ALIASES,
  coNoticeBodySha256,
  coNoticeRefreshDays,
  collidingCoNoticeHashes,
  coloradoNotices,
  coloradoTargets,
  matchDirectNoticeTargets,
} from './co-notices.ts';
import { rosterSnapshotKey, rosterStateKey } from './state.ts';

const name = 'Example Metropolitan District No. 4';
const link = { name, id: 'A'.repeat(18) };
const today = '2026-12-20';
const at = today + 'T10:00:00.000Z';
const unit = jurisdiction('census:990104', {
  kind: 'special_district',
  state: 'CO',
  name,
  census_active: true,
  parent_key: 'tiger:county:08001',
});
const board = office('co-example-board', {
  jurisdiction_key: unit.source_key,
  district_key: 'county_approx:' + unit.source_key,
  title: name + ' Board of Directors',
  seats: 5,
  body_size: 5,
  office_type_id: 'special-district-other',
});
const ref = officeRef(board.slug, {
  jurisdiction_kind: 'special_district',
  jurisdiction_key: unit.source_key,
  county_geoid: '08001',
  district_key: board.district_key,
  office_type_id: board.office_type_id,
  template_key: 'metropolitan-district-board',
  schedule: 'co_district_regular',
  seats: 5,
  body_size: 5,
  template_seats: 5,
  elected_in_part: true,
});
const input = { units: [unit], refs: [ref], offices: [board], blocked: new Set<string>() };
const index = (rows: string) => '<h1>Find Your District</h1>' + rows;
const entry = (id: string, title: string) =>
  '<div class="SDACO-Directory_row"><a href="/transparency-notice?notice=' +
  id +
  '">' +
  title +
  '</a></div>';
const match = entry(link.id, link.name);
const large = index(
  match +
    Array.from({ length: 1002 }, (_, i) =>
      entry(String(i).padStart(18, 'B'), 'Other District ' + String(i)),
    ).join(''),
);
const card = (label: string, body: string) =>
  '<div class="SDACO-Notice_card"><h2>' + label + '</h2>' + body + '</div>';
const row = (label: string, v: string) =>
  '<div class="SDACO-Notice_row"><div class="SDACO-Notice_label">' +
  label +
  '</div><div class="SDACO-Notice_value">' +
  v +
  '</div></div>';
const seat = (n: string, i: number) =>
  '<div class="SDACO-Notice_seat"><h3>' +
  (i === 0 ? 'Board President' : 'Board Member ' + String(i + 1)) +
  '</h3>' +
  row('Name', n) +
  row('Contact', 'omit@example.test') +
  row(
    'Election',
    i === 1
      ? 'No, this office will not be on the next regular election ballot'
      : i === 2
        ? 'Unknown'
        : 'Yes, this office will be on the next regular election ballot',
  ) +
  '</div>';
const notice =
  '<h1 class="SDACO-Notice_title">' +
  name +
  '</h1>' +
  card("District's Physical Location", row('Counties', 'Adams and Weld Counties')) +
  card('Notice Completed By', row('Dated', '01/14/2026') + row('Name', 'Staff Example')) +
  card('Date of Next Regular Election', row('Date', '05/04/2027')) +
  card(
    'Names of District Board Members',
    ['Avery Example', 'Drew Sample', 'Jamie Baker', 'Riley Wilson', 'Vacant', '']
      .map(seat)
      .join(''),
  );
function page(html: string) {
  const read: typeof readCoPage = (_, id) =>
    Promise.resolve({ kind: 'ok', html: id === undefined ? large : html });
  return read;
}

describe('Colorado transparency notices', () => {
  it('matches only a unique same-name district and a direct notice', () => {
    expect(parseCoNoticeLinks(index(match))).toEqual([link]);
    expect(parseCoNoticeLinks(index(match + entry(link.id, 'Other District')))).toEqual([]);
    expect(
      parseCoNoticeLinks(index(match + entry('B'.repeat(18), name.replace('No. ', '#')))),
    ).toEqual([]);
    expect(
      parseCoNoticeLinks(index(match.replace('/transparency', 'https://example.org/transparency'))),
    ).toEqual([]);
    expect(() => noticeUrl(link.id + '&next=1')).toThrow();
    expect(noticeName('District #4.2')).not.toBe(noticeName('District No. 42'));
    expect(noticeName('District 4 & 5')).not.toBe(noticeName('District 4'));
    expect(noticeName('St. Sample Metro Dist 1')).toBe(
      noticeName('Saint Sample Metropolitan District 1'),
    );
    expect(noticeName('Mt. Example Water District')).toBe(
      noticeName('Mount Example Water District'),
    );
    expect(noticeName('Ft. Fixture Fire Protection District')).toBe(
      noticeName('Fort Fixture Fire Protection District'),
    );
  });
  it('checks a terminal short form against the unique inventory, directory and dated notice', async () => {
    const short = 'Example Metro. Dist. #4';
    for (const other of [
      short,
      'Example Metropolitan Dist 4',
      'Example Metro District Number 4',
      'The Example Metro District 4',
      'The Example Metropolitan District No. 4 (EXMD4)',
    ])
      expect(noticeName(other)).toBe(noticeName(name));
    for (const other of [
      'Example Metro District 04',
      'Example Metro Districts 4',
      'Example Metro District 4A',
      'Example Metro Dist 4.0',
      'Example Dist 4',
      'Example Metro District 4 & 5',
    ])
      expect(noticeName(other)).not.toBe(noticeName(name));
    expect(noticeName('Metro Park District')).toBe(noticeName('Metropolitan Park District'));
    expect(noticeName('Castle Pines Town Ctr. Metro. Dist. #1')).toBe(
      noticeName('Castle Pines Town Center Metropolitan District 1'),
    );
    expect(noticeName('Canon City Area FPD')).toBe(
      noticeName('Canon City Area Fire Protection District'),
    );
    expect(noticeName('Clear Creek Valley Water & San District')).toBe(
      noticeName('Clear Creek Valley Water and Sanitation District'),
    );
    expect(noticeName('Eagle-vail Metropolitan District')).toBe(
      noticeName('Eagle Vail Metropolitan District'),
    );
    expect(noticeName('Example Dist 4 West')).not.toBe(noticeName('Example District 4 West'));
    expect(parseCoNoticeLinks(index(match + entry('B'.repeat(18), short)))).toEqual([]);
    expect(
      coloradoTargets({
        ...input,
        units: [unit, { ...unit, name: short, source_key: 'census:990105' }],
      }).size,
    ).toBe(0);
    const { ctx } = harness({}, new Date(at));
    const read: typeof readCoPage = (_, id) =>
      Promise.resolve({ kind: 'ok', html: id === undefined ? large.replace(name, short) : notice });
    const checked = await coloradoNotices(ctx, input, false, read);
    expect(checked.counts).toMatchObject({ checked: 1, offices: 1, holders: 4 });
    expect(checked.holdings[0]?.proof.quote).toContain(name);
    const later = { ...ctx, now: new Date('2026-12-20T15:00:00Z') };
    expect((await coloradoNotices(later, input, true, page(''))).counts).toMatchObject({
      checked: 0,
      prior: 1,
      holders: 4,
    });
    const collision: typeof readCoPage = () =>
      Promise.resolve({ kind: 'ok', html: large + entry('C'.repeat(18), short) });
    expect((await coloradoNotices(ctx, input, true, collision)).holdings).toEqual([]);
    expect(parseCoNotice(notice, { ...link, name: short }, 'Douglas', today).kind).not.toBe('ok');
    expect(parseCoNotice(notice.replace(name, short + 'A'), link, 'Adams', today).kind).not.toBe(
      'ok',
    );
  });
  it('refuses ambiguous or occupied boards, incorrect counties and template drift', () => {
    expect(coloradoTargets(input).size).toBe(1);
    for (const change of [
      { blocked: new Set([board.slug]) },
      { units: [unit, { ...unit, source_key: 'census:990103', name: name.replace('No. ', '') }] },
      { units: [{ ...unit, census_active: false }] },
      { refs: [{ ...ref, county_geoid: '08003' }] },
      { refs: [{ ...ref, template_key: 'other' }] },
      { refs: [{ ...ref, elected_in_part: undefined }] },
      { refs: [ref, ref] },
      { offices: [{ ...board, placeholder: true }] },
      { offices: [{ ...board, body_size: 7 }] },
      { offices: [board, board] },
    ])
      expect(coloradoTargets({ ...input, ...change }).size).toBe(0);

    // Restored Census-inactive Colorado district marked Active in DOLA passes when in `reactivated`.
    expect(
      coloradoTargets({
        ...input,
        units: [{ ...unit, census_active: false }],
        reactivated: new Set([unit.source_key]),
      }).size,
    ).toBe(1);
  });
  it('admits five named or explicitly vacant positions, refuses bad dates/scopes/extra seats, and skips unreadable seats individually', () => {
    const result = parseCoNotice(notice, link, 'Adams', today);
    if (result.kind !== 'ok') throw new Error(result.kind);
    expect(result.data.vacancies).toBe(1);
    expect(result.data.signedOn).toBe('2026-01-14');
    expect(noticeSigningDay(result.data)).toBe('2026-01-14');
    const suffixed = parseCoNotice(
      notice.replace('Avery Example', 'Avery "Ace" Example, V'),
      link,
      'Adams',
      today,
    );
    expect(suffixed.kind).toBe('ok');
    expect(result.data.members.map((m) => m.up)).toEqual([true, false, null, true]);
    expect(JSON.stringify(result.data)).not.toMatch(/Staff|omit|example.test/u);
    expect(parseCoNotice(notice, link, 'Weld', today).kind).toBe('ok');
    expect(
      parseCoNotice(
        notice.replace('Adams and Weld Counties', 'City and County of Denver'),
        link,
        'Denver',
        today,
      ).kind,
    ).toBe('ok');
    expect(parseCoNotice(notice, link, 'Eagle', today).kind).not.toBe('ok');
    for (const bad of [
      notice.replace(name, name + 'A'),
      notice.replace('05/04/2027', '05/05/2027'),
      notice.replace('01/14/2026', '02/31/2026'),
      notice.replace('01/14/2026', '12/21/2026'),
      notice.replace('01/14/2026', '04/30/2025'),
      notice.replace(seat('', 5), seat('Dale Parker', 5)),
      notice.replace('Board Member 2', 'Board Member 3'),
    ])
      expect(parseCoNotice(bad, link, 'Adams', today).kind).not.toBe('ok');
    expect(parseCoNotice(notice, link, 'Adams', '2029-05-09').kind).not.toBe('ok');

    // Open Seat / No Officer are treated as explicit vacancies; blank, duplicate, or PII cells
    // are skipped seat-by-seat without discarding the remaining valid seats or leaking PII.
    for (const openLabel of ['Open Seat', 'Open Position', 'No Officer', 'Unfilled']) {
      const openRes = parseCoNotice(notice.replace('Vacant', openLabel), link, 'Adams', today);
      expect(openRes.kind, openLabel).toBe('ok');
      if (openRes.kind === 'ok') {
        expect(openRes.data.members).toHaveLength(4);
        expect(openRes.data.vacancies).toBe(1);
      }
    }

    const withBlank = parseCoNotice(notice.replace('Vacant', ''), link, 'Adams', today);
    expect(withBlank.kind).toBe('ok');
    if (withBlank.kind === 'ok') {
      expect(withBlank.data.members).toHaveLength(4);
      expect(withBlank.data.skippedSeats).toBe(1);
    }

    const withDup = parseCoNotice(notice.replace('Vacant', 'Avery Example'), link, 'Adams', today);
    expect(withDup.kind).toBe('ok');
    if (withDup.kind === 'ok') {
      expect(withDup.data.members.map((m) => m.name)).toEqual([
        'Avery Example',
        'Drew Sample',
        'Jamie Baker',
        'Riley Wilson',
      ]);
      expect(withDup.data.skippedSeats).toBe(1);
    }

    const withEmail = parseCoNotice(
      notice.replace('Drew Sample', 'Drew Sample omit@example.test'),
      link,
      'Adams',
      today,
    );
    expect(withEmail.kind).toBe('ok');
    if (withEmail.kind === 'ok') {
      expect(withEmail.data.members.map((m) => m.name)).toEqual([
        'Avery Example',
        'Jamie Baker',
        'Riley Wilson',
      ]);
      expect(withEmail.data.skippedSeats).toBe(1);
      expect(JSON.stringify(withEmail.data)).not.toContain('omit@example.test');
    }

    // A board with zero readable members is still refused.
    const allBad = notice
      .replace('Avery Example', 'Bad, Name')
      .replace('Drew Sample', 'Drew Sample, JD')
      .replace('Jamie Baker', 'Jamie Baker (Acting Chair)')
      .replace('Riley Wilson', '');
    expect(parseCoNotice(allBad, link, 'Adams', today).kind).toBe('identity');
  });
  it('keeps the original role and suffix evidence but only the name as holder, also on a cached read', async () => {
    const { ctx } = harness({}, new Date(at));
    const marked = notice
      .replace('Avery Example', 'Avery Example, President')
      .replace('Drew Sample', 'Drew Sample Jr. (Vice President)')
      .replace('Jamie Baker', 'Jamie Baker, II')
      .replace('Riley Wilson', 'Riley Wilson (Treasurer)');
    const { holdings } = await coloradoNotices(ctx, input, false, page(marked));
    expect(holdings.map((h) => h.name)).toEqual([
      'Avery Example',
      'Drew Sample Jr.',
      'Jamie Baker, II',
      'Riley Wilson',
    ]);
    expect(holdings.map((h) => h.suffix)).toEqual([null, 'jr', 'ii', null]);
    expect(holdings[0]?.proof.quote).toContain('Avery Example, President');
    expect(holdings[1]?.proof.quote).toContain('Drew Sample Jr. (Vice President)');
    expect(holdings[2]?.proof.quote).toContain('Jamie Baker, II');
    expect(holdings[3]?.proof.quote).toContain('Riley Wilson (Treasurer)');
    const cached = await coloradoNotices(
      { ...ctx, today: '2026-12-22', now: new Date('2026-12-22T12:00:00Z') },
      input,
      true,
      page(''),
    );
    expect(cached.holdings).toEqual(holdings);
    const first = holdings[0];
    if (!first) throw new Error('missing holder');
    const other = 'co-separate-example-board';
    const distinct = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: [first, { ...first, officeKey: other }],
      seats: new Map([
        [board.slug, 5],
        [other, 5],
      ]),
      derived: [],
    });
    expect(new Set(distinct.officeholders.map((r) => r.person_key)).size).toBe(2);
  });
  it('refuses ambiguous individual seats while keeping the other seats on the board and recognizing board titles', () => {
    for (const who of [
      'Sample, Drew',
      'Drew Sample, President-elect',
      'Drew Sample, Former President',
      'Drew Sample (Acting Chair)',
      'Drew Sample, Secretary, Director',
      'Drew Sample (Chair) (Treasurer)',
      'Drew Sample And Alex Baker, Director',
      'Vacant, Director',
      'No Officer (President)',
      'Drew Sample, Director omit@example.test',
      'Drew Sample, JD',
      'Drew Sample (Treasurer, exp. 2027)',
    ]) {
      expect(personOf(who), who).toBeNull();
      const parsed = parseCoNotice(notice.replace('Drew Sample', who), link, 'Adams', today);
      expect(parsed.kind, who).toBe('ok');
      if (parsed.kind === 'ok') {
        expect(parsed.data.members.map((m) => m.name)).toEqual([
          'Avery Example',
          'Jamie Baker',
          'Riley Wilson',
        ]);
        expect(parsed.data.skippedSeats).toBe(1);
      }
    }
    // Duplicate person in another seat (even with a role/suffix) keeps only the first occurrence.
    for (const dup of [
      'Avery Example (Chair)',
      'Avery Example, Jr.',
      'Avery Example, III, Treasurer',
    ]) {
      const parsed = parseCoNotice(notice.replace('Drew Sample', dup), link, 'Adams', today);
      expect(parsed.kind, dup).toBe('ok');
      if (parsed.kind === 'ok') {
        expect(parsed.data.members.map((m) => m.name)).toEqual([
          'Avery Example',
          'Jamie Baker',
          'Riley Wilson',
        ]);
      }
    }
    const marked = notice.replace('Drew Sample', 'Drew Sample, Secretary');
    expect(parseCoNotice(marked, link, 'Eagle', today).kind).not.toBe('ok');
    expect(parseCoNotice(marked, link, 'Adams', '2029-05-09').kind).not.toBe('ok');
    for (const valid of [
      'Drew Sample, Chairman',
      'Drew Sample, Vice-Chair',
      'Drew Sample, Secretary/Treasurer',
      'Drew Sample, Secretary / Treasurer',
      'Drew Sample (Secretary/Treasurer)',
      'Drew Sample, Board Member',
      'Drew Sample - Treasurer',
    ]) {
      const parsed = parseCoNotice(notice.replace('Drew Sample', valid), link, 'Adams', today);
      expect(parsed.kind, valid).toBe('ok');
      if (parsed.kind === 'ok') {
        expect(parsed.data.members).toHaveLength(4);
      }
    }
  });
  it('passes explicit ballot claims with their citation through the shared roster merge', async () => {
    const { ctx, bucket } = harness({}, new Date(at));
    const { counts, holdings } = await coloradoNotices(ctx, input, true, page(notice));
    expect(counts).toMatchObject({ matched: 1, checked: 1, offices: 1, next: 3, holders: 4 });
    expect(bucket.keys()).toEqual([]);
    const { officeholders } = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings,
      seats: new Map([[board.slug, 5]]),
      derived: [],
    });
    expect(officeholders).toHaveLength(4);
    expect(officeholders.map((h) => h.seat_up_next)).toEqual([true, false, null, true]);
    for (const h of officeholders) {
      expect(h.field_meta.person).toMatchObject({
        checked_at: at,
        source_url: noticeUrl(link.id),
      });
      expect(h.seat_label).toBeNull();
      if (h.seat_up_next !== null) expect(h.field_meta.person?.quote).toContain('office will');
    }
    const first = holdings[0];
    if (!first) throw new Error('missing director');
    expect(
      withoutContactData({
        ...first,
        proof: { ...first.proof, quote: first.name + ' omit@example.test' },
      }),
    ).toBeNull();
  });
  it('reuses dated reads without refreshing their clock and drops withdrawn notices', async () => {
    const { ctx, bucket } = harness({}, new Date(at));
    await coloradoNotices(ctx, input, false, page(notice));
    expect(bucket.keys()).toEqual([
      rosterSnapshotKey('2026-12', 'CO', 'co_notices'),
      rosterStateKey('CO', 'co_notices'),
    ]);
    const later = (day: string) => ({ ...ctx, today: day, now: new Date(day + 'T10:00:00.000Z') });
    const cached = await coloradoNotices(later('2026-12-26'), input, false, page(''));
    expect(cached.counts).toMatchObject({ attempted: 0, prior: 1, holders: 4 });
    expect(cached.holdings[0]?.proof.checked_at).toBe(at);
    const due = await coloradoNotices(
      later('2026-12-27'),
      input,
      false,
      page('<html>Unavailable</html>'),
    );
    expect(due.counts).toMatchObject({ attempted: 1, layout: 1, prior: 1, holders: 4 });
    const stop: typeof readCoPage = () => Promise.resolve({ kind: 'stop' });
    expect((await coloradoNotices(later('2026-12-28'), input, false, stop)).counts.holders).toBe(4);
    expect((await coloradoNotices(later('2026-12-30'), input, false, stop)).counts.holders).toBe(0);
    const gone: typeof readCoPage = (_, id) =>
      Promise.resolve(id ? { kind: 'missing' } : { kind: 'ok', html: large });
    expect((await coloradoNotices(later('2026-12-31'), input, false, gone)).counts.missing).toBe(1);
    expect(
      (await coloradoNotices(later('2027-01-01'), input, false, page(notice))).counts,
    ).toMatchObject({ attempted: 0, holders: 0 });
  });
  it('resumes a large serial sweep after its budget or batch without repeating negative checks', async () => {
    const { ctx } = harness({}, new Date(at));
    const items = Array.from({ length: 1002 }, (_, i) => {
      const key = 'census:' + String(100000 + i);
      const title = 'Other District ' + String(i);
      const slug = 'co-board-' + String(i);
      const common = { jurisdiction_key: key, district_key: 'county_approx:' + key, slug };
      return {
        unit: { ...unit, name: title, source_key: key },
        ref: { ...ref, ...common },
        board: { ...board, ...common, source_key: slug, title: title + ' Board of Directors' },
      };
    });
    const many = {
      ...input,
      units: items.map((r) => r.unit),
      refs: items.map((r) => r.ref),
      offices: items.map((r) => r.board),
    };
    const hits = new Set<string>();
    const read: typeof readCoPage = (_, id) => {
      if (!id) return Promise.resolve({ kind: 'ok', html: large });
      expect(hits.has(id)).toBe(false);
      hits.add(id);
      return Promise.resolve({ kind: 'missing' });
    };
    let tick = 0;
    const first = await coloradoNotices(ctx, many, false, read, () => tick++ * 21 * 60_000);
    expect(first.counts).toMatchObject({ attempted: 1, checked: 1, remaining: 1001 });
    const next = await coloradoNotices(ctx, many, false, read);
    expect(next.counts).toMatchObject({ attempted: CO_NOTICE_BATCH, checked: 900, remaining: 101 });
    expect((await coloradoNotices(ctx, many, false, read)).counts).toMatchObject({
      attempted: 101,
      remaining: 0,
    });
    expect(hits.size).toBe(1002);
  });
  it('does not retry unreadable notices or host stops on same-day follow-up passes', async () => {
    const { ctx } = harness({}, new Date(at));
    const layout = await coloradoNotices(ctx, input, false, page('<html>Unavailable</html>'));
    expect(layout.counts.layout).toBe(1);
    const retry = await coloradoNotices(ctx, input, false, page(notice));
    expect(retry.counts).toMatchObject({ attempted: 0, cooling: 1, holders: 0 });
    const stop: typeof readCoPage = () => Promise.resolve({ kind: 'stop' });
    await coloradoNotices(ctx, input, false, stop);
    const held = await coloradoNotices(ctx, input, false, () => {
      throw Error('retried a refused host');
    });
    expect(held.counts.stopped).toBe(1);
    const tomorrow = { ...ctx, today: '2026-12-21', now: new Date('2026-12-21T12:00:00.000Z') };
    expect((await coloradoNotices(tomorrow, input, false, page(notice))).counts.holders).toBe(4);
  });
  it('requests transient streams, with no redirects or ordinary cache entry', async () => {
    const { ctx } = harness({}, new Date(at));
    let called = false;
    const result = await readCoPage(
      {
        ...ctx,
        fetcher: {
          ...ctx.fetcher,
          stream(req) {
            called = true;
            expect(req.transientStream).toBe(true);
            expect(req.followRedirect?.('https://example.org')).toBe(false);
            expect(req.url).toBe(noticeUrl(link.id));
            return Promise.resolve({ kind: 'challenge' as const, status: 403 });
          },
        },
      },
      link.id,
    );
    expect(called).toBe(true);
    expect(result.kind).toBe('stop');
  });

  it('keeps regular meeting day/time classes while dropping TBD, no regular meetings, and as-needed placeholders', async () => {
    const withEveningMeeting =
      notice +
      card(
        'Date and Time of Regular Board Meetings',
        row('Day(s)', 'Second Tuesday of each month') + row('Time', '6:00 PM'),
      );
    const parsedEvening = parseCoNotice(withEveningMeeting, link, 'Adams', today);
    expect(parsedEvening.kind).toBe('ok');
    if (parsedEvening.kind !== 'ok') throw new Error('expected ok');
    expect(parsedEvening.data.meetingTimes).toEqual(['evenings']);
    expect(parsedEvening.data.meetingSchedule).toBe('Second Tuesday of each month, 6:00 PM');

    const withDaytimeMeeting =
      notice +
      card(
        'Regular Board Meetings',
        row('Schedule', 'Third Wednesday of each month at 10:00 a.m.'),
      );
    const parsedDaytime = parseCoNotice(withDaytimeMeeting, link, 'Adams', today);
    expect(parsedDaytime.kind).toBe('ok');
    if (parsedDaytime.kind !== 'ok') throw new Error('expected ok');
    expect(parsedDaytime.data.meetingTimes).toEqual(['daytime']);

    for (const placeholder of ['TBD', 'No regular meetings', 'As needed', 'On call / varies']) {
      const withPlaceholder =
        notice + card('Regular Board Meetings', row('Date and Time', placeholder));
      const res = parseCoNotice(withPlaceholder, link, 'Adams', today);
      expect(res.kind).toBe('ok');
      if (res.kind !== 'ok') throw new Error('expected ok');
      expect(res.data.meetingTimes).toBeUndefined();
      expect(res.data.meetingSchedule).toBeUndefined();
    }

    const { ctx } = harness({}, new Date(at));
    const run = await coloradoNotices(ctx, input, false, page(withEveningMeeting));
    expect(run.counts.meetings).toBe(1);
    expect(run.facts).toHaveLength(1);
    expect(run.facts[0]).toMatchObject({
      table: 'offices',
      key: board.slug,
      field: 'meeting_times',
      value: ['evenings'],
      evidence: {
        source_url: noticeUrl(link.id),
      },
    });
  });

  it('keeps board members past the January rollover, May 4 2027 election, June 2027 hold, and through May 8 2029 for continuing seats', async () => {
    const runOn = async (day: string, html = notice) => {
      const { ctx } = harness({}, new Date(day + 'T10:00:00.000Z'));
      return coloradoNotices(ctx, input, true, page(html));
    };

    // January 2027 (> 366 days after 2026-01-14): no cliff drops sitting board members.
    const jan2027 = await runOn('2027-01-20');
    expect(jan2027.counts).toMatchObject({ ok: 1, offices: 1, holders: 4 });
    expect(jan2027.holdings.map((h) => [h.name, h.termEnd, h.termEndedOn ?? null])).toEqual([
      ['Avery Example', '2027-05-04', null],
      ['Drew Sample', '2029-05-08', null],
      ['Jamie Baker', null, null],
      ['Riley Wilson', '2027-05-04', null],
    ]);

    // May 4, 2027 (election day): notice and all seats remain current.
    const may2027 = await runOn('2027-05-04');
    expect(may2027.counts).toMatchObject({ ok: 1, offices: 1, holders: 4 });
    expect(may2027.holdings.every((h) => h.termEndedOn === undefined)).toBe(true);

    // June 3, 2027 (no blanket cutoff): Yes seats are in the 60-day hold; No seat stays current.
    const june2027 = await runOn('2027-06-03');
    expect(june2027.counts).toMatchObject({ ok: 1, offices: 1, holders: 4 });
    expect(june2027.holdings.map((h) => [h.name, h.termEnd, h.termEndedOn ?? null])).toEqual([
      ['Avery Example', '2027-05-04', '2027-05-04'],
      ['Drew Sample', '2029-05-08', null],
      ['Jamie Baker', null, '2027-05-04'],
      ['Riley Wilson', '2027-05-04', '2027-05-04'],
    ]);

    // July 4, 2027 (61 days after May 4): Yes and Unknown seats expire, while No seat stays current.
    const july2027 = await runOn('2027-07-04');
    expect(july2027.counts).toMatchObject({ ok: 1, offices: 1, holders: 1 });
    expect(july2027.holdings.map((h) => [h.name, h.termEnd, h.termEndedOn ?? null])).toEqual([
      ['Drew Sample', '2029-05-08', null],
    ]);

    // A notice whose seats are all up in May 2027 expires once the 60-day hold ends.
    const allYesNotice = notice
      .replace(
        'No, this office will not be on the next regular election ballot',
        'Yes, this office will be on the next regular election ballot',
      )
      .replace('Unknown', 'Yes, this office will be on the next regular election ballot');
    expect(parseCoNotice(allYesNotice, link, 'Adams', '2027-07-03').kind).toBe('ok');
    expect(parseCoNotice(allYesNotice, link, 'Adams', '2027-07-04').kind).toBe('dates');

    // May 8, 2029: continuing No seat stays current through the following regular election, then expires.
    const may2029 = await runOn('2029-05-08');
    expect(may2029.counts).toMatchObject({ ok: 1, offices: 1, holders: 1 });
    expect(may2029.holdings.map((h) => [h.name, h.termEnd])).toEqual([
      ['Drew Sample', '2029-05-08'],
    ]);
    const afterMay2029 = await runOn('2029-05-09');
    expect(afterMay2029.counts).toMatchObject({ dates: 1, offices: 0, holders: 0 });
  });

  it('keeps the last good board when a renewed notice cannot be parsed and keeps four seats on a one-seat typo', async () => {
    const { ctx } = harness({}, new Date('2027-01-08T10:00:00.000Z'));
    const initial = await coloradoNotices(ctx, input, false, page(notice));
    expect(initial.counts).toMatchObject({ ok: 1, offices: 1, holders: 4 });

    // On Jan 15, a renewed notice arrives with an unreadable election date (refused as `dates`).
    // Prior valid evidence must NOT be overwritten with null.
    const jan15 = { ...ctx, today: '2027-01-15', now: new Date('2027-01-15T10:00:00.000Z') };
    const brokenRenewed = notice.replace('05/04/2027', '05/05/2027');
    const preserved = await coloradoNotices(jan15, input, false, page(brokenRenewed));
    expect(preserved.counts).toMatchObject({
      attempted: 1,
      dates: 1,
      refusals: 1,
      preserved: 1,
      offices: 1,
      holders: 4,
    });
    expect(preserved.holdings.map((h) => h.name)).toEqual([
      'Avery Example',
      'Drew Sample',
      'Jamie Baker',
      'Riley Wilson',
    ]);
    // Original fetch timestamp is preserved on the kept proof.
    expect(preserved.holdings[0]?.proof.checked_at).toBe('2027-01-08T10:00:00.000Z');

    // On Jan 23, a renewed notice arrives with one typing error on seat 2: keeps the other 4 seats!
    const jan23 = { ...ctx, today: '2027-01-23', now: new Date('2027-01-23T10:00:00.000Z') };
    const oneTypoNotice = notice
      .replace('01/14/2026', '01/15/2027')
      .replace('Vacant', 'Taylor Morgan')
      .replace('Drew Sample', 'Sample, Drew');
    const renewed = await coloradoNotices(jan23, input, false, page(oneTypoNotice));
    expect(renewed.counts).toMatchObject({
      ok: 1,
      skippedSeats: 1,
      offices: 1,
      holders: 4,
    });
    expect(renewed.holdings.map((h) => h.name)).toEqual([
      'Avery Example',
      'Jamie Baker',
      'Riley Wilson',
      'Taylor Morgan',
    ]);
  });

  it('registers all 214 alias pairs, refuses no-notice-on-file entries, and accepts Assistant Secretary / Asst. board titles', async () => {
    expect(Object.keys(CO_NOTICE_NAME_ALIASES)).toHaveLength(214);

    // Never join an entry that states no notice is on file.
    expect(isNoNoticeOnFile('Example Metropolitan District No. 4 (No Notice on File)')).toBe(true);
    expect(noticeName('Example Metropolitan District No. 4 (No Notice on File)')).toBe('');
    expect(
      parseCoNoticeLinks(
        index(entry('C'.repeat(18), 'Example Metropolitan District No. 4 (No Notice on File)')),
      ),
    ).toEqual([]);

    // Assistant Secretary, Assistant Secretary and Treasurer, and Asst. titles cut before assistant guard.
    for (const valid of [
      'Avery Example, Assistant Secretary',
      'Drew Sample - Assistant Secretary and Treasurer',
      'Jamie Baker (Assistant Secretary/Treasurer)',
      'Riley Wilson, Asst. Secretary',
      'Taylor Morgan (Asst. Secretary & Treasurer)',
      'Morgan Clark, Asst.',
    ]) {
      expect(personOf(valid), valid).not.toBeNull();
    }
    expect(personOf('Assistant Avery Example')).toBeNull();

    // Alias-keyed district (Roman numeral II -> No. 2) joins cleanly with county guard enforced.
    const aliasUnit = jurisdiction('census:215679', {
      kind: 'special_district',
      state: 'CO',
      name: 'Canterberry Crossing Metropolitan District II',
      census_active: true,
      parent_key: 'tiger:county:08035',
    });
    const aliasBoard = office('co-canterberry-crossing-ii-board', {
      jurisdiction_key: aliasUnit.source_key,
      district_key: 'county_approx:' + aliasUnit.source_key,
      title: aliasUnit.name + ' Board of Directors',
      seats: 5,
      body_size: 5,
      office_type_id: 'special-district-other',
    });
    const aliasRef = officeRef(aliasBoard.slug, {
      jurisdiction_kind: 'special_district',
      jurisdiction_key: aliasUnit.source_key,
      county_geoid: '08035',
      district_key: aliasBoard.district_key,
      office_type_id: aliasBoard.office_type_id,
      template_key: 'metropolitan-district-board',
      schedule: 'co_district_regular',
      seats: 5,
      body_size: 5,
      template_seats: 5,
      elected_in_part: true,
    });
    const aliasInput = {
      units: [aliasUnit],
      refs: [aliasRef],
      offices: [aliasBoard],
      blocked: new Set<string>(),
    };
    const assocName = 'Canterberry Crossing Metropolitan District No. 2';
    const aliasId = 'D'.repeat(18);
    const aliasIndex = index(
      entry(aliasId, assocName) +
        Array.from({ length: 1002 }, (_, i) =>
          entry(String(i).padStart(18, 'E'), 'Other District ' + String(i)),
        ).join(''),
    );
    const aliasNotice = notice
      .replace(name, assocName)
      .replace('Adams and Weld Counties', 'Douglas County')
      .replace('Drew Sample', 'Drew Sample, Assistant Secretary and Treasurer');
    const { ctx } = harness({}, new Date(at));
    const read: typeof readCoPage = (_, id) =>
      Promise.resolve({ kind: 'ok', html: id === undefined ? aliasIndex : aliasNotice });
    const out = await coloradoNotices(ctx, aliasInput, false, read);
    expect(out.counts).toMatchObject({ matched: 1, checked: 1, ok: 1, offices: 1, holders: 4 });
    expect(out.holdings.map((h) => h.name)).toContain('Drew Sample');
  });

  it('keeps names on a January typed-old-year slip while refusing truly old elections and non-January dates', () => {
    // Clerk signed in Jan 2026 and accidentally typed 01/14/2025 with the valid May 4, 2027 election.
    const janOldYearSlip = notice.replace('01/14/2026', '01/14/2025');
    const parsedSlip = parseCoNotice(janOldYearSlip, link, 'Adams', '2026-12-20');
    expect(parsedSlip.kind).toBe('ok');
    if (parsedSlip.kind !== 'ok') throw new Error('expected ok');
    expect(parsedSlip.data.datedUnsure).toBe(true);
    expect(noticeSigningDay(parsedSlip.data)).toBeNull();
    expect(parsedSlip.data.members.map((m) => m.name)).toEqual([
      'Avery Example',
      'Drew Sample',
      'Jamie Baker',
      'Riley Wilson',
    ]);

    // Truly old notices (May 2023 or May 2025 election) are NOT accepted via the year-slip rule.
    const old2025Notice = notice
      .replace('01/14/2026', '01/14/2023')
      .replace('05/04/2027', '05/06/2025');
    expect(parseCoNotice(old2025Notice, link, 'Adams', '2026-12-20').kind).toBe('dates');

    const old2023Notice = notice
      .replace('01/14/2026', '01/14/2022')
      .replace('05/04/2027', '05/02/2023');
    expect(parseCoNotice(old2023Notice, link, 'Adams', '2026-12-20').kind).toBe('dates');

    // Non-January mismatch (04/30/2025 with 05/04/2027) remains rejected.
    expect(
      parseCoNotice(notice.replace('01/14/2026', '04/30/2025'), link, 'Adams', today).kind,
    ).toBe('dates');
  });

  it('marks a one-year-old typed date as unsure with the read day when notice text changes in January and refreshes every 3 nights Jan 5-31', async () => {
    expect(coNoticeRefreshDays('2026-12-20')).toBe(7);
    expect(coNoticeRefreshDays('2027-01-04')).toBe(7);
    expect(coNoticeRefreshDays('2027-01-05')).toBe(3);
    expect(coNoticeRefreshDays('2027-01-15')).toBe(3);
    expect(coNoticeRefreshDays('2027-01-31')).toBe(3);
    expect(coNoticeRefreshDays('2027-02-01')).toBe(7);

    const { ctx, bucket } = harness({}, new Date('2027-01-08T10:00:00.000Z'));
    const first = await coloradoNotices(ctx, input, false, page(notice));
    expect(first.counts).toMatchObject({ ok: 1, holders: 4 });

    // Two days later inside Jan 5-31: still within 3-day cadence, not re-fetched.
    const jan10 = { ...ctx, today: '2027-01-10', now: new Date('2027-01-10T10:00:00.000Z') };
    const cached = await coloradoNotices(jan10, input, false, page(''));
    expect(cached.counts).toMatchObject({ attempted: 0, prior: 1, holders: 4 });

    // Three days later (Jan 11): renewed notice changes board member text while keeping old 01/14/2026 date.
    const jan11 = { ...ctx, today: '2027-01-11', now: new Date('2027-01-11T10:00:00.000Z') };
    const renewedWrongYear = notice.replace('Vacant', 'Morgan Quinn');
    const renewed = await coloradoNotices(jan11, input, false, page(renewedWrongYear));
    expect(renewed.counts).toMatchObject({ attempted: 1, ok: 1, holders: 5 });
    expect(renewed.holdings.map((h) => h.name)).toContain('Morgan Quinn');

    // Stored state marks the typed date unsure and records the read day (2027-01-11) as contentDay.
    const rawState = await bucket.getBytes(rosterStateKey('CO', 'co_notices'));
    expect(rawState).not.toBeNull();
    const savedState = JSON.parse(new TextDecoder().decode(rawState ?? new Uint8Array())) as {
      payload: {
        entries: Array<{ contentDay: string | null; evidence: { datedUnsure?: boolean } | null }>;
      };
    };
    expect(savedState.payload.entries[0]?.contentDay).toBe('2027-01-11');
    expect(savedState.payload.entries[0]?.evidence?.datedUnsure).toBe(true);
  });

  it('resolves newly added Colorado district aliases with county guard enforced', async () => {
    const newAliasUnit = jurisdiction('census:218079', {
      kind: 'special_district',
      state: 'CO',
      name: 'Sterling Crossing Residential Metropolitan District',
      census_active: true,
      parent_key: 'tiger:county:08039',
    });
    const newAliasBoard = office('co-sterling-crossing-res-board', {
      jurisdiction_key: newAliasUnit.source_key,
      district_key: 'county_approx:' + newAliasUnit.source_key,
      title: newAliasUnit.name + ' Board of Directors',
      seats: 5,
      body_size: 5,
      office_type_id: 'special-district-other',
    });
    const newAliasRef = officeRef(newAliasBoard.slug, {
      jurisdiction_kind: 'special_district',
      jurisdiction_key: newAliasUnit.source_key,
      county_geoid: '08039',
      district_key: newAliasBoard.district_key,
      office_type_id: newAliasBoard.office_type_id,
      template_key: 'metropolitan-district-board',
      schedule: 'co_district_regular',
      seats: 5,
      body_size: 5,
      template_seats: 5,
      elected_in_part: true,
    });
    const assocName = 'Elora Metropolitan District';
    const aliasId = 'F'.repeat(18);
    const aliasIndex = index(
      entry(aliasId, assocName) +
        Array.from({ length: 1002 }, (_, i) =>
          entry(String(i).padStart(18, 'G'), 'Other District ' + String(i)),
        ).join(''),
    );
    const aliasNotice = notice
      .replace(name, assocName)
      .replace('Adams and Weld Counties', 'Elbert County');
    const { ctx } = harness({}, new Date(at));
    const read: typeof readCoPage = (_, id) =>
      Promise.resolve({ kind: 'ok', html: id === undefined ? aliasIndex : aliasNotice });
    const out = await coloradoNotices(
      ctx,
      {
        units: [newAliasUnit],
        refs: [newAliasRef],
        offices: [newAliasBoard],
        blocked: new Set<string>(),
      },
      false,
      read,
    );
    expect(out.counts).toMatchObject({ matched: 1, checked: 1, ok: 1, offices: 1, holders: 4 });
    // Wrong county is still rejected even when alias matches.
    const wrongCountyNotice = aliasNotice.replace('Elbert County', 'Douglas County');
    expect(
      parseCoNotice(wrongCountyNotice, { id: aliasId, name: assocName }, 'Elbert', today).kind,
    ).toBe('dates');
  });

  it('flags identical-SHA-256 notice payloads shared across distinct Colorado districts', () => {
    const shared = coNoticeBodySha256('<html>shared-attachment-bytes</html>');
    const unique = coNoticeBodySha256('<html>unique-district-bytes</html>');
    const collisions = collidingCoNoticeHashes([
      { unit: 'census:222923', bodySha256: shared },
      { unit: 'census:247889', bodySha256: shared },
      { unit: 'census:215823', bodySha256: unique },
    ]);
    expect(collisions.has(shared)).toBe(true);
    expect(collisions.has(unique)).toBe(false);
  });

  it('strips leading "County of ", supports 7-seat and 1-seat forms, preserves printed vacancies, and loads 29 direct notice seeds', async () => {
    // 1. "Town of Bennett, County of Adams" passes county verification.
    const countyOfNotice = notice.replace(
      'Adams and Weld Counties',
      'Town of Bennett, County of Adams',
    );
    const countyOfParsed = parseCoNotice(countyOfNotice, link, 'Adams', today);
    expect(countyOfParsed.kind).toBe('ok');
    if (countyOfParsed.kind === 'ok') {
      expect(countyOfParsed.data.vacancies).toBe(1);
    }

    // 2. Printed vacant chairs are retained as explicit VacancyRow records, while missing/unreadable
    // names (skippedSeats) are NEVER equated with vacancies.
    const { ctx } = harness({}, new Date(at));
    const twoVacantOneBlank =
      '<h1 class="SDACO-Notice_title">' +
      name +
      '</h1>' +
      card("District's Physical Location", row('Counties', 'Town of Bennett, County of Adams')) +
      card('Notice Completed By', row('Dated', '01/14/2026') + row('Name', 'Staff Example')) +
      card('Date of Next Regular Election', row('Date', '05/04/2027')) +
      card(
        'Names of District Board Members',
        ['Avery Example', 'Drew Sample', 'Vacant', 'Vacant', ''].map(seat).join(''),
      );
    const vacRun = await coloradoNotices(ctx, input, true, page(twoVacantOneBlank));
    expect(vacRun.counts).toMatchObject({
      ok: 1,
      offices: 1,
      holders: 2,
      vacancies: 2,
      skippedSeats: 1,
    });
    expect(vacRun.vacancies).toHaveLength(2);
    for (const v of vacRun.vacancies) {
      expect(v).toMatchObject({
        office_key: board.slug,
        seat_label: null,
        start: '2026-01-14',
        end: null,
        source_url: noticeUrl(link.id),
        checked_at: at,
      });
      expect(v.quote).toContain('2 vacant seats printed');
    }

    // 3. 7-seat transparency notice form is accepted (with 5 named + 2 printed vacant chairs).
    const sevenSeatNotice =
      '<h1 class="SDACO-Notice_title">' +
      name +
      '</h1>' +
      card("District's Physical Location", row('Counties', 'Adams County')) +
      card('Notice Completed By', row('Dated', '01/14/2026')) +
      card('Date of Next Regular Election', row('Date', '05/04/2027')) +
      card(
        'Names of District Board Members',
        [
          'Avery Example',
          'Drew Sample',
          'Jamie Baker',
          'Riley Wilson',
          'Taylor Morgan',
          'Casey Brooks',
          'Vacant',
        ]
          .map(seat)
          .join(''),
      );
    const sevenParsed = parseCoNotice(sevenSeatNotice, link, 'Adams', today);
    expect(sevenParsed.kind).toBe('ok');
    if (sevenParsed.kind === 'ok') {
      expect(sevenParsed.data.boardSize).toBe(7);
      expect(sevenParsed.data.members).toHaveLength(6);
      expect(sevenParsed.data.vacancies).toBe(1);
    }
    const sevenInput = {
      ...input,
      refs: [{ ...ref, seats: 7, body_size: 7, template_seats: 7 }],
      offices: [{ ...board, seats: 7, body_size: 7 }],
    };
    const sevenRun = await coloradoNotices(ctx, sevenInput, true, page(sevenSeatNotice));
    expect(sevenRun.counts).toMatchObject({ ok: 1, offices: 1, holders: 6, vacancies: 1 });

    // 4. 1-seat transparency notice form is accepted.
    const oneSeatNotice =
      '<h1 class="SDACO-Notice_title">' +
      name +
      '</h1>' +
      card("District's Physical Location", row('Counties', 'County of Adams')) +
      card('Notice Completed By', row('Dated', '01/14/2026')) +
      card('Date of Next Regular Election', row('Date', '05/04/2027')) +
      card('Names of District Board Members', ['Avery Example'].map(seat).join(''));
    const oneParsed = parseCoNotice(oneSeatNotice, link, 'Adams', today);
    expect(oneParsed.kind).toBe('ok');
    if (oneParsed.kind === 'ok') {
      expect(oneParsed.data.boardSize).toBe(1);
      expect(oneParsed.data.members).toHaveLength(1);
      expect(oneParsed.data.vacancies).toBe(0);
    }

    // 5. All 29 no-route Colorado district notice URLs load automatically and match missing targets.
    expect(CO_DIRECT_NOTICE_SEEDS).toHaveLength(29);
    const lanternsUnit = jurisdiction('census:215982', {
      kind: 'special_district',
      state: 'CO',
      name: 'Lanterns Metropolitan District',
      census_active: true,
      parent_key: 'tiger:county:08035',
    });
    const lanternsBoard = office('co-lanterns-board', {
      jurisdiction_key: lanternsUnit.source_key,
      district_key: 'county_approx:' + lanternsUnit.source_key,
      title: lanternsUnit.name + ' Board of Directors',
      seats: 5,
      body_size: 5,
      office_type_id: 'special-district-other',
    });
    const lanternsRef = officeRef(lanternsBoard.slug, {
      jurisdiction_kind: 'special_district',
      jurisdiction_key: lanternsUnit.source_key,
      county_geoid: '08035',
      district_key: lanternsBoard.district_key,
      office_type_id: lanternsBoard.office_type_id,
      template_key: 'metropolitan-district-board',
      schedule: 'co_district_regular',
      seats: 5,
      body_size: 5,
      template_seats: 5,
      elected_in_part: true,
    });
    const lanternsTargets = coloradoTargets({
      units: [lanternsUnit],
      refs: [lanternsRef],
      offices: [lanternsBoard],
      blocked: new Set(),
    });
    const directMatches = matchDirectNoticeTargets(lanternsTargets, new Set());
    expect(directMatches).toHaveLength(1);
    expect(directMatches[0]?.seed.unit_key).toBe('census:215982');
    expect(directMatches[0]?.seed.url).toContain('lanternsmetrodistrict.org');

    const directRun = await coloradoNotices(
      ctx,
      {
        units: [lanternsUnit],
        refs: [lanternsRef],
        offices: [lanternsBoard],
        blocked: new Set(),
      },
      true,
      page(notice),
    );
    expect(directRun.counts.directSeedMatched).toBe(1);
    expect(directRun.directNoticeTargets).toHaveLength(1);
  });
});
