import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { localFiles } from './__fixtures__/local/zz-local.ts';
import { stageHarness } from './__fixtures__/local/zz-local-stage.ts';
import {
  AGREED_TEXT,
  DOCUMENT_URL,
  OPTIONS,
  answer,
  item,
} from './__fixtures__/minutes/zz-minutes.ts';
import { assembleMinutes } from './minutes-assemble.ts';
import { minutesBodiesKey, minutesIndexKey, readMinutesIndex } from './minutes-index.ts';
import type { MinutesBody } from './minutes-index.ts';
import { linkMinutesName } from './minutes-people.ts';
import { buildMinutesBodyRows } from './minutes-rows.ts';
import {
  MINUTES_DEFAULT_BUDGET_MS,
  MINUTES_STAGE,
  MinutesCursorSchema,
  bodyHolders,
  checkMinutesBody,
  minutesCursorKey,
  readMinutesOutput,
  rotateStatesAfterCursor,
  runRecordsMinutes,
} from './minutes.ts';
import { buildPeopleFacts } from './own-words-people.ts';
import type { PeopleFacts } from './own-words-people.ts';

const JURISDICTION = 'census:999006';
const OTHER_JURISDICTION = 'census:999007';

const BODY: MinutesBody = {
  key: 'legistar:minutes-fixture-town-zz-city-council',
  jurisdiction_key: JURISDICTION,
  name: 'Fixture Town City Council',
  office_type_ids: ['city-council'],
  minutes_url: 'https://fixture-town.example.test/minutes',
  official_hosts: ['fixture-town.example.test'],
  discovered_on: '2026-03-01',
};

function person(n: number): string {
  return `openstates:ocd-person/00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
}

describe('bodyHolders with current and former council members', () => {
  it('includes pastOffices with until so pre-handover votes still link after a member leaves', () => {
    const leaving = person(1);
    const successor = person(2);
    const outsider = person(3);
    const mayor = person(4);

    const facts = buildPeopleFacts({
      fullVersion: 'fixture',
      people: [
        {
          source_key: leaving,
          name: 'Fixture Alpha',
          last_name: 'Alpha',
          party: null,
          website: null,
        },
        {
          source_key: successor,
          name: 'Fixture Bravo',
          last_name: 'Bravo',
          party: null,
          website: null,
        },
        {
          source_key: outsider,
          name: 'Fixture Charlie',
          last_name: 'Charlie',
          party: null,
          website: null,
        },
        {
          source_key: mayor,
          name: 'Fixture Delta',
          last_name: 'Delta',
          party: null,
          website: null,
        },
      ],
      offices: [
        {
          source_key: 'fixture-city-council-1',
          office_type_id: 'city-council',
          jurisdiction_key: JURISDICTION,
        },
        {
          source_key: 'other-city-council-1',
          office_type_id: 'city-council',
          jurisdiction_key: OTHER_JURISDICTION,
        },
        {
          source_key: 'fixture-city-mayor',
          office_type_id: 'mayor',
          jurisdiction_key: JURISDICTION,
        },
      ],
      officeholders: [
        {
          person_key: leaving,
          office_key: 'fixture-city-council-1',
          since: '2023-01-01',
          until: '2026-12-31',
        },
        {
          person_key: successor,
          office_key: 'fixture-city-council-1',
          since: '2027-01-01',
          until: null,
        },
        {
          person_key: outsider,
          office_key: 'other-city-council-1',
          since: '2023-01-01',
          until: '2026-12-31',
        },
        {
          person_key: mayor,
          office_key: 'fixture-city-mayor',
          since: '2023-01-01',
          until: '2026-12-31',
        },
      ],
    });

    const holders = bodyHolders(facts, BODY, 'ZZ');
    expect(holders).toEqual([
      {
        person: leaving,
        office: 'fixture-city-council-1',
        name: 'Fixture Alpha',
        lastName: 'Alpha',
        since: '2023-01-01',
        until: '2026-12-31',
      },
      {
        person: successor,
        office: 'fixture-city-council-1',
        name: 'Fixture Bravo',
        lastName: 'Bravo',
        since: '2027-01-01',
        until: null,
      },
    ]);

    // A council vote on 1 December 2026 still links to the member who left on 31 December 2026.
    expect(
      linkMinutesName({
        name: 'Councilmember Alpha',
        meetingDate: '2026-12-01',
        today: '2027-01-15',
        holders,
        aliases: null,
      }),
    ).toEqual({ kind: 'linked', person: leaving, basis: 'minutes_unique_surname' });

    // On the last day in office, the departing member still links; the incoming successor does not.
    expect(
      linkMinutesName({
        name: 'Councilmember Alpha',
        meetingDate: '2026-12-31',
        today: '2027-01-15',
        holders,
        aliases: null,
      }),
    ).toEqual({ kind: 'linked', person: leaving, basis: 'minutes_unique_surname' });
    expect(
      linkMinutesName({
        name: 'Councilmember Bravo',
        meetingDate: '2026-12-31',
        today: '2027-01-15',
        holders,
        aliases: null,
      }),
    ).toEqual({ kind: 'queued', reason: 'no_holder' });

    // After until (1 January 2027), the departed member no longer links and the successor does.
    expect(
      linkMinutesName({
        name: 'Councilmember Alpha',
        meetingDate: '2027-01-01',
        today: '2027-01-15',
        holders,
        aliases: null,
      }),
    ).toEqual({ kind: 'queued', reason: 'no_holder' });
    expect(
      linkMinutesName({
        name: 'Councilmember Bravo',
        meetingDate: '2027-01-01',
        today: '2027-01-15',
        holders,
        aliases: null,
      }),
    ).toEqual({ kind: 'linked', person: successor, basis: 'minutes_unique_surname' });
  });

  it('links across a handover when outgoing and incoming members share a family name', () => {
    const outgoing = person(1);
    const incoming = person(2);
    const facts = buildPeopleFacts({
      fullVersion: 'fixture',
      people: [
        {
          source_key: outgoing,
          name: 'Alice Alpha',
          last_name: 'Alpha',
          party: null,
          website: null,
        },
        { source_key: incoming, name: 'Bob Alpha', last_name: 'Alpha', party: null, website: null },
      ],
      offices: [
        {
          source_key: 'fixture-city-council-1',
          office_type_id: 'city-council',
          jurisdiction_key: JURISDICTION,
        },
      ],
      officeholders: [
        {
          person_key: outgoing,
          office_key: 'fixture-city-council-1',
          since: '2023-01-01',
          until: '2026-12-31',
        },
        {
          person_key: incoming,
          office_key: 'fixture-city-council-1',
          since: '2027-01-01',
          until: null,
        },
      ],
    });

    const holders = bodyHolders(facts, BODY, 'ZZ');
    expect(
      linkMinutesName({
        name: 'Councilmember Alpha',
        meetingDate: '2026-12-01',
        today: '2027-01-15',
        holders,
        aliases: null,
      }),
    ).toEqual({ kind: 'linked', person: outgoing, basis: 'minutes_unique_surname' });
    expect(
      linkMinutesName({
        name: 'Councilmember Alpha',
        meetingDate: '2027-01-01',
        today: '2027-01-15',
        holders,
        aliases: null,
      }),
    ).toEqual({ kind: 'linked', person: incoming, basis: 'minutes_unique_surname' });
  });

  it('keeps both windows when one person moves between seats in the same body', () => {
    const member = person(1);
    const facts = buildPeopleFacts({
      fullVersion: 'fixture',
      people: [
        {
          source_key: member,
          name: 'Fixture Alpha',
          last_name: 'Alpha',
          party: null,
          website: null,
        },
      ],
      offices: [
        {
          source_key: 'fixture-city-council-1',
          office_type_id: 'city-council',
          jurisdiction_key: JURISDICTION,
        },
        {
          source_key: 'fixture-city-council-2',
          office_type_id: 'city-council',
          jurisdiction_key: JURISDICTION,
        },
      ],
      officeholders: [
        {
          person_key: member,
          office_key: 'fixture-city-council-1',
          since: '2023-01-01',
          until: '2026-12-31',
        },
        {
          person_key: member,
          office_key: 'fixture-city-council-2',
          since: '2027-01-01',
          until: null,
        },
      ],
    });

    const holders = bodyHolders(facts, BODY, 'ZZ');
    expect(holders).toHaveLength(2);
    expect(
      linkMinutesName({
        name: 'Fixture Alpha',
        meetingDate: '2026-12-01',
        today: '2027-01-15',
        holders,
        aliases: null,
      }),
    ).toEqual({ kind: 'linked', person: member, basis: 'minutes_unique_surname' });
    expect(
      linkMinutesName({
        name: 'Fixture Alpha',
        meetingDate: '2027-01-15',
        today: '2027-01-15',
        holders,
        aliases: null,
      }),
    ).toEqual({ kind: 'linked', person: member, basis: 'minutes_unique_surname' });
  });

  it('handles PeopleFacts without office on pastOffices safely when building minutes rows', () => {
    const leaving = person(1);
    const facts: PeopleFacts = {
      fullVersion: 'fixture',
      known: new Set([leaving]),
      partyOf: () => null,
      websiteOf: () => null,
      nameOf: (key) => (key === leaving ? 'Fixture Alpha' : null),
      lastNameOf: (key) => (key === leaving ? 'Alpha' : null),
      currentOffices: () => new Map(),
      currentSince: () => null,
      pastOffices: () => new Map([[leaving, { from: '2023-01-01', to: '2026-12-31' }]]),
    };

    const holders = bodyHolders(facts, BODY, 'ZZ');
    expect(holders).toEqual([
      {
        person: leaving,
        office: null,
        name: 'Fixture Alpha',
        lastName: 'Alpha',
        since: '2023-01-01',
        until: '2026-12-31',
      },
    ]);

    const pass = answer([item()]);
    const [assembled] = assembleMinutes(AGREED_TEXT, pass, pass, OPTIONS).items;
    if (!assembled) throw new Error('missing fixture item');

    const dec2026 = {
      ...assembled,
      meetingDate: '2026-12-01',
      votes: [{ name: 'Fixture Alpha', option: 'yes' as const }],
    };
    const linkedOut = buildMinutesBodyRows({
      bodyKey: BODY.key,
      scope: 'ZZ',
      units: [{ textSha256: '1'.repeat(64), documentUrl: DOCUMENT_URL, items: [dec2026] }],
      holders,
      aliases: null,
      salience: [],
      checkedAt: '2027-01-15T12:00:00.000Z',
      today: '2027-01-15',
    });
    expect(linkedOut.memberVotes).toMatchObject([{ person_key: leaving, option: 'yes' }]);

    const jan2027 = {
      ...assembled,
      meetingDate: '2027-01-05',
      votes: [{ name: 'Fixture Alpha', option: 'yes' as const }],
    };
    const unlinkedOut = buildMinutesBodyRows({
      bodyKey: BODY.key,
      scope: 'ZZ',
      units: [{ textSha256: '2'.repeat(64), documentUrl: DOCUMENT_URL, items: [jan2027] }],
      holders,
      aliases: null,
      salience: [],
      checkedAt: '2027-01-15T12:00:00.000Z',
      today: '2027-01-15',
    });
    expect(unlinkedOut.memberVotes).toEqual([]);
    expect(unlinkedOut.personMatches).toMatchObject([
      { source_name: 'Fixture Alpha', candidates: [] },
    ]);
  });
});

describe('per-state checkpointing, cursor rotation, and soft time budget', () => {
  it('rotates states to resume immediately after the persisted cursor and wraps cleanly', () => {
    expect(MINUTES_DEFAULT_BUDGET_MS).toBe(90 * 60 * 1000);
    expect(rotateStatesAfterCursor(['AL', 'CA', 'NY', 'PA'], null)).toEqual([
      'AL',
      'CA',
      'NY',
      'PA',
    ]);
    expect(rotateStatesAfterCursor(['AL', 'CA', 'NY', 'PA'], 'CA')).toEqual([
      'NY',
      'PA',
      'AL',
      'CA',
    ]);
    expect(rotateStatesAfterCursor(['AL', 'CA', 'NY', 'PA'], 'PA')).toEqual([
      'AL',
      'CA',
      'NY',
      'PA',
    ]);
    expect(rotateStatesAfterCursor(['AL', 'CA', 'NY', 'PA'], 'ZZ')).toEqual([
      'AL',
      'CA',
      'NY',
      'PA',
    ]);
  });

  it('commits each state output, index, and cursor immediately on completion and resumes on the next state after budget stop', async () => {
    const bucket = createMemoryBucket();
    const files = localFiles();
    const makeBodies = (state: string, host: string) => ({
      version: 1,
      state,
      completed_on: '2026-03-01',
      pass: null,
      bodies: [
        {
          key: `legistar:minutes-fixture-${state.toLowerCase()}-council`,
          jurisdiction_key: `census:990${String(state.charCodeAt(0))}${String(state.charCodeAt(1))}`,
          name: `Fixture ${state} City Council`,
          office_type_ids: ['city-council'],
          minutes_url: `https://${host}/minutes`,
          official_hosts: [host],
          discovered_on: '2026-03-01',
        },
      ],
    });
    for (const [state, host] of [
      ['CA', 'ca-fixture.example.test'],
      ['NY', 'ny-fixture.example.test'],
      ['WA', 'wa-fixture.example.test'],
    ] as const) {
      await bucket.putBytes(
        minutesBodiesKey(state),
        Buffer.from(JSON.stringify(makeBodies(state, host)), 'utf8'),
        'application/json',
      );
    }

    // Track exact order of fetch vs checkpoint writes.
    const events: string[] = [];
    const trackedBucket = new Proxy(bucket, {
      get(target, prop, receiver) {
        const value: unknown = Reflect.get(target, prop, receiver);
        if ((prop === 'putBytes' || prop === 'putJson') && typeof value === 'function') {
          return (...args: unknown[]) => {
            const key = typeof args[0] === 'string' ? args[0] : '';
            if (key === bucketKeys.stageMeta(MINUTES_STAGE, 'CA')) events.push('commit:CA');
            if (key === minutesIndexKey('CA')) events.push('index:CA');
            if (key === bucketKeys.stageMeta(MINUTES_STAGE, 'NY')) events.push('commit:NY');
            if (key === minutesIndexKey('NY')) events.push('index:NY');
            if (key === bucketKeys.stageMeta(MINUTES_STAGE, 'WA')) events.push('commit:WA');
            if (key === minutesIndexKey('WA')) events.push('index:WA');
            return (value as (...a: unknown[]) => unknown).apply(target, args);
          };
        }
        return typeof value === 'function'
          ? (value as (...a: unknown[]) => unknown).bind(target)
          : value;
      },
    });

    // Night 1: clock advances 60 min per fetch; 90-min budget commits CA (60m) and NY (120m),
    // then stops cleanly before WA.
    let clockMs = 0;
    const h1 = stageHarness(
      trackedBucket,
      (url) => {
        const code = url.hostname.slice(0, 2).toUpperCase();
        events.push(`fetch:${code}`);
        clockMs += 60 * 60 * 1000;
        return {
          body: '<html><body><h1>Minutes</h1></body></html>',
          contentType: 'text/html; charset=utf-8',
        };
      },
      '2026-03-02T16:17:00.000Z',
    );
    const run1 = await runRecordsMinutes(h1.ctx, {
      states: 'all',
      files,
      budgetMs: 90 * 60 * 1000,
      nowMs: () => clockMs,
    });
    expect(run1.checks.map((c) => c.name)).toEqual(['minutes_output:CA', 'minutes_output:NY']);
    // CA committed its stage output and index BEFORE NY even started fetching!
    expect(events.indexOf('commit:CA')).toBeLessThan(events.indexOf('fetch:NY'));
    expect(events.indexOf('index:CA')).toBeLessThan(events.indexOf('fetch:NY'));
    expect(events).not.toContain('fetch:WA');
    expect(await readMinutesOutput(h1.ctx, 'CA')).not.toBeNull();
    expect(await readMinutesOutput(h1.ctx, 'NY')).not.toBeNull();
    expect(await readMinutesOutput(h1.ctx, 'WA')).toBeNull();
    expect((await readMinutesIndex(bucket, 'CA')).size).toBe(1);
    expect((await readMinutesIndex(bucket, 'NY')).size).toBe(1);
    expect(await bucket.getJson(minutesCursorKey(), MinutesCursorSchema)).toEqual({
      last_state: 'NY',
      updated_on: '2026-03-02',
    });

    // Night 2: resumes immediately after NY -> starts on WA first!
    const night2Order: string[] = [];
    let clock2Ms = 0;
    const h2 = stageHarness(
      bucket,
      (url) => {
        if (url.pathname === '/minutes') {
          night2Order.push(url.hostname.slice(0, 2).toUpperCase());
        }
        clock2Ms += 1000;
        return {
          body: '<html><body><h1>Minutes</h1></body></html>',
          contentType: 'text/html; charset=utf-8',
        };
      },
      '2026-06-03T16:17:00.000Z',
    );
    const run2 = await runRecordsMinutes(h2.ctx, {
      states: 'all',
      files,
      budgetMs: 90 * 60 * 1000,
      nowMs: () => clock2Ms,
    });
    expect(night2Order).toEqual(['WA', 'CA', 'NY']);
    expect(run2.checks.map((c) => c.name)).toEqual([
      'minutes_output:WA',
      'minutes_output:CA',
      'minutes_output:NY',
    ]);
    expect(await readMinutesOutput(h2.ctx, 'WA')).not.toBeNull();
  });

  it('refuses Municode Meetings hosts before fetching and extracts Granicus Peak MinutesViewer links in checkMinutesBody', async () => {
    const bucket = createMemoryBucket();
    const requested: string[] = [];
    const viewUrl = 'https://samplecity.granicus.com/ViewPublisher.php?view_id=2';
    const minutesViewerUrl =
      'https://samplecity.granicus.com/MinutesViewer.php?view_id=2&clip_id=501';
    const granicusHtml = `<html><body>
      <table><tbody>
        <tr>
          <td headers="Name">City Council Regular Meeting</td>
          <td headers="Date">Jan 12, 2027 - 6:00 PM</td>
          <td><a href="/MinutesViewer.php?view_id=2&amp;clip_id=501">Minutes</a></td>
        </tr>
      </tbody></table>
    </body></html>`;

    const h = stageHarness(
      bucket,
      (url) => {
        requested.push(url.href);
        if (url.href === viewUrl) {
          return { body: granicusHtml, contentType: 'text/html; charset=utf-8' };
        }
        if (url.href === minutesViewerUrl) {
          return {
            body: '<html><body><p>City Council Minutes January 12, 2027. Motion passed unanimously.</p></body></html>',
            contentType: 'text/html; charset=utf-8',
          };
        }
        return undefined;
      },
      '2027-01-15T12:00:00.000Z',
    );

    const municodeBody: MinutesBody = {
      key: 'legistar:minutes-blocked-municode-council',
      jurisdiction_key: 'census:888001',
      name: 'Blocked City Council',
      office_type_ids: ['city-council'],
      minutes_url: 'https://blocked.municodemeetings.com/',
      official_hosts: ['blocked.municodemeetings.com'],
      discovered_on: '2027-01-01',
    };
    const refused = await checkMinutesBody(h.ctx, 'OR', municodeBody, undefined);
    expect(refused.checked).toBe('refused');
    expect(refused.row.refused).toBe('blocked_host');
    expect(requested).toEqual([]);

    const granicusBody: MinutesBody = {
      key: 'legistar:minutes-samplecity-or-city-council',
      jurisdiction_key: 'census:888002',
      name: 'Sample City Council',
      office_type_ids: ['city-council'],
      minutes_url: viewUrl,
      official_hosts: ['samplecity.granicus.com'],
      discovered_on: '2027-01-01',
    };
    const checked = await checkMinutesBody(h.ctx, 'OR', granicusBody, undefined);
    expect(checked.checked).toBe('changed');
    expect(requested).toEqual([viewUrl, minutesViewerUrl]);
    expect(checked.row.documents).toHaveLength(1);
    expect(checked.row.documents[0]?.url).toBe(minutesViewerUrl);
  });
});
