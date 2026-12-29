import { describe, expect, it } from 'vitest';
import {
  fakeFetcher,
  fixtureContext,
  type FakeAnswer,
} from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  BIA_ALLOWED_OUT_FIELDS,
  SOURCE_IDS,
  buildBiaTribalLeadersQueryUrl,
  hashBiaTribalLeaders,
  parseBiaTribalDate,
  parseBiaTribalLeaderFeature,
  readBiaTribalLeaders,
  readWeeklyTribalLeadership,
} from './bia-tribal-leaders.ts';

const TEST_TODAY = '2026-12-28';

describe('bia-tribal-leaders', () => {
  it('requests strictly non-contact outFields from the BIA ArcGIS FeatureServer', () => {
    expect(SOURCE_IDS).toEqual(['bia-tribal-leaders']);
    const url = buildBiaTribalLeadersQueryUrl(0, 2000);
    const parsed = new URL(url);
    const fields = (parsed.searchParams.get('outFields') ?? '').split(',');
    expect(fields).toEqual([...BIA_ALLOWED_OUT_FIELDS]);
    for (const forbidden of [
      'phone',
      'fax',
      'email',
      'physicaladdress',
      'mailingaddress',
      'mailingaddresscity',
      'mailingaddressstate',
      'mailingaddresszipcode',
    ]) {
      expect(fields).not.toContain(forbidden);
    }
  });

  it('parses ISO, US, epoch, and month-only word dates while dropping past nextelection values', () => {
    expect(parseBiaTribalDate('2027-06-15')).toEqual({ value: '2027-06-15', precision: 'day' });
    expect(parseBiaTribalDate('7/4/2027')).toEqual({ value: '2027-07-04', precision: 'day' });
    expect(parseBiaTribalDate('July 2027')).toEqual({ value: '2027-07', precision: 'month' });
    expect(parseBiaTribalDate(Date.UTC(2027, 4, 10))).toEqual({
      value: '2027-05-10',
      precision: 'day',
    });

    // Future month-only word date stays published with month precision
    const futureMonth = parseBiaTribalLeaderFeature(
      {
        OBJECTID: 101,
        tribefullname: 'Cedar Valley Nation',
        state: 'WA',
        firstname: 'Jordan',
        lastname: 'Rivera',
        jobtitle: 'Chairperson',
        website: 'https://cedarvalley-nsn.example.invalid/',
        dateelected: '2024-07-01',
        nextelection: 'July 2027',
        notes: 'Elected to a 3 year term; annual meeting in July',
      },
      TEST_TODAY,
    );
    expect(futureMonth).toMatchObject({
      sourceKey: 'bia:101',
      nextElection: '2027-07',
      nextElectionPrecision: 'month',
      nextElectionDerivedFromRule: false,
      pastElectionDate: null,
      termYears: 3,
      leaderHeld: false,
      holdReason: null,
    });

    // Past nextelection is NEVER surfaced as next; holds leader and computes next date from rule
    const pastWithRule = parseBiaTribalLeaderFeature(
      {
        OBJECTID: 102,
        tribefullname: 'Pine Ridge Sample Tribe',
        state: 'AK',
        firstname: 'Taylor',
        lastname: 'Morgan',
        jobtitle: 'President',
        website: 'https://pineridge-sample.example.invalid/',
        dateelected: '2022-06-07',
        nextelection: '2026-06-02',
        notes: '1st Tuesday in June, odd numbered years; elections every two years',
      },
      TEST_TODAY,
    );
    expect(pastWithRule).toMatchObject({
      sourceKey: 'bia:102',
      pastElectionDate: '2026-06-02',
      leaderHeld: true,
      holdReason: 'past_election',
      nextElection: '2027-06-01',
      nextElectionPrecision: 'day',
      nextElectionDerivedFromRule: true,
      // "every two years" is election cadence, NOT leader term length
      termYears: null,
    });

    // Ambiguous rules ("every other year", "every three years") leave nextElection empty
    const ambiguous = parseBiaTribalLeaderFeature(
      {
        OBJECTID: 103,
        tribefullname: 'Willow Creek Band',
        tribalcomponentname: 'Willow Creek Sub-Band',
        state: 'CA',
        firstname: 'Alex',
        lastname: 'Chen',
        jobtitle: 'Chairman',
        dateelected: '1980-01-01',
        nextelection: '2025-11-01',
        notes: 'Every other year in November',
      },
      TEST_TODAY,
    );
    expect(ambiguous).toMatchObject({
      isBand: true,
      bandName: 'Willow Creek Sub-Band',
      nextElection: null,
      pastElectionDate: '2025-11-01',
      leaderHeld: true,
      // Never derive termYears from dateelected vs nextelection gap (45 years!)
      termYears: null,
    });
  });

  it('produces a stable content hash independent of record order', () => {
    const a = parseBiaTribalLeaderFeature(
      {
        OBJECTID: 1,
        tribefullname: 'Alpha Nation',
        firstname: 'Sam',
        lastname: 'Hill',
        nextelection: '2027-10-01',
      },
      TEST_TODAY,
    );
    const b = parseBiaTribalLeaderFeature(
      {
        OBJECTID: 2,
        tribefullname: 'Beta Nation',
        firstname: 'Pat',
        lastname: 'Stone',
        nextelection: '2028-05-01',
      },
      TEST_TODAY,
    );
    expect(a).not.toBeNull();
    expect(b).not.toBeNull();
    if (a && b) {
      expect(hashBiaTribalLeaders([a, b])).toBe(hashBiaTribalLeaders([b, a]));
    }
  });

  it('orchestrates weekly BIA + council crawl, releasing held leaders only on verified post-election pages and holding conflicting heads', async () => {
    const biaUrl = buildBiaTribalLeadersQueryUrl(0, 2000);
    const biaPayload = {
      features: [
        // 1. Held leader (election passed 2026-06-01), tribe council page modified AFTER election
        //    with same full name as HEAD -> council proven AND held leader RELEASED.
        {
          attributes: {
            OBJECTID: 201,
            tribefullname: 'North Star Tribe',
            state: 'WA',
            firstname: 'Morgan',
            lastname: 'Brooks',
            jobtitle: 'Chairman',
            website: 'https://northstar.example.invalid/',
            dateelected: '2023-06-01',
            nextelection: '2026-06-01',
            notes: '3 year term',
          },
        },
        // 2. Held leader (election passed 2026-11-10), tribe council page modified BEFORE election
        //    (Seneca-style stale page) -> council proven, held leader STAYS HELD.
        {
          attributes: {
            OBJECTID: 202,
            tribefullname: 'Red River Nation',
            state: 'NY',
            firstname: 'Casey',
            lastname: 'Palmer',
            jobtitle: 'President',
            website: 'https://redriver.example.invalid/',
            dateelected: '2024-11-10',
            nextelection: '2026-11-10',
            notes: '2 year term',
          },
        },
        // 3. Federal leader appears on council page as Secretary while another person is Chairman
        //    -> council loaded, head HELD.
        {
          attributes: {
            OBJECTID: 203,
            tribefullname: 'Silver Pine Tribe',
            state: 'CA',
            firstname: 'Jamie',
            lastname: 'Vargas',
            jobtitle: 'Chairperson',
            website: 'https://silverpine.example.invalid/',
            dateelected: '2025-05-01',
            nextelection: '2027-05-01',
            notes: '2 year term',
          },
        },
        // 4. Known bad OID 577 -> rejected immediately without fetching.
        {
          attributes: {
            OBJECTID: 577,
            tribefullname: 'Rejected Association Pointer Tribe',
            state: 'AZ',
            firstname: 'Robin',
            lastname: 'Grant',
            jobtitle: 'Chairman',
            website: 'https://assoc.example.invalid/',
            nextelection: '2027-11-01',
          },
        },
      ],
    };

    const routes: Record<string, FakeAnswer> = {
      [biaUrl]: { body: JSON.stringify(biaPayload), contentType: 'application/json' },
      'https://northstar.example.invalid/': {
        body: '<html><body><a href="/tribal-council">Tribal Council Members</a></body></html>',
        contentType: 'text/html',
      },
      'https://northstar.example.invalid/tribal-council': {
        body: `<html><head><meta property="article:modified_time" content="2026-11-15T10:00:00Z"/></head>
            <body><h1>Tribal Council</h1>
              <p>Chairman</p><p>Morgan Brooks</p>
              <p>Vice Chairman</p><p>Avery Foster</p>
              <p>Secretary</p><p>Riley Bennett</p>
              <p>Council Member</p><p>Quinn Sanders</p>
            </body></html>`,
        contentType: 'text/html',
      },
      'https://redriver.example.invalid/': {
        body: `<html><head><meta property="article:modified_time" content="2026-03-09T10:00:00Z"/></head>
            <body><h1>Tribal Council</h1>
              <p>President</p><p>Casey Palmer</p>
              <p>Treasurer</p><p>Drew Wallace</p>
              <p>Council Member</p><p>Taylor Reed</p>
              <p>Council Member</p><p>Jordan Hayes</p>
            </body></html>`,
        contentType: 'text/html',
      },
      'https://silverpine.example.invalid/': {
        body: `<html><head><meta property="article:modified_time" content="2026-12-01T10:00:00Z"/></head>
            <body><h1>Tribal Council</h1>
              <p>Chairman</p><p>Devon Carter</p>
              <p>Secretary</p><p>Jamie Vargas</p>
              <p>Treasurer</p><p>Skyler Cruz</p>
              <p>Council Member</p><p>Harper Diaz</p>
            </body></html>`,
        contentType: 'text/html',
      },
    };

    const bucket = createMemoryBucket();
    const ctx = fixtureContext({
      bucket,
      fetcher: fakeFetcher(bucket, routes),
      now: new Date(`${TEST_TODAY}T12:00:00Z`),
    });
    const biaOnly = await readBiaTribalLeaders(ctx, { minExpectedRows: 4 });
    expect(biaOnly.kind).toBe('ok');
    if (biaOnly.kind !== 'ok') return;
    expect(biaOnly.shortReadAlarm).toBe(false);
    expect(biaOnly.termLengthCount).toBe(3);

    const weekly = await readWeeklyTribalLeadership(ctx, { minExpectedBiaRows: 4 });
    expect(weekly.kind).toBe('ok');
    if (weekly.kind !== 'ok') return;

    expect(weekly.councilsProvenCount).toBe(3);
    expect(weekly.heldLeadersReleasedCount).toBe(1);

    const byOid = new Map(weekly.nations.map((n) => [n.leader.oid, n]));

    // 201: held leader released, 4 council members loaded
    expect(byOid.get(201)?.heldLeaderReleased).toBe(true);
    expect(byOid.get(201)?.publishLeader).toBe(true);
    expect(byOid.get(201)?.council?.members).toHaveLength(4);

    // 202: stale page modified before election -> leader remains held
    expect(byOid.get(202)?.heldLeaderReleased).toBe(false);
    expect(byOid.get(202)?.publishLeader).toBe(false);
    expect(byOid.get(202)?.council?.status).toBe('proven');

    // 203: another person is Chairman -> council loaded, head held
    expect(byOid.get(203)?.council?.status).toBe('proven');
    expect(byOid.get(203)?.council?.headHeld).toBe(true);
    expect(byOid.get(203)?.council?.headHoldReason).toBe('conflicting_head');
    expect(byOid.get(203)?.publishLeader).toBe(false);

    // 577: bad OID rejected
    expect(byOid.get(577)?.council?.status).toBe('rejected_bad_page');
  });
});
