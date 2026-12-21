import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { harness } from '../crawlers/discover.fixtures.ts';
import type { FetchRequest } from '../lib/fetch/types.ts';
import { coopTargets, dueTargets, readTarget } from './coop-elections.ts';
import type { ElectionRegisters } from './coop-elections.ts';
import { coopSiteLead, withCoopSites } from './coop-sites.ts';
import { parseCoopReturn } from './irs990.ts';

const today = '2026-12-20';
const checked = '2026-12-18T00:00:00.000Z';
const source =
  'https://apps.irs.gov/pub/epostcard/990/xml/2026/2026_TEOS_XML_01A.zip#123_public.xml';
const unit = {
  jurisdictionKey: 'coop:1',
  state: 'CO',
  name: 'Fixture Valley Elec Co-op',
  website: null,
};
const root = 'https://www.fixture-valley.coop/';
const xml = `<Return><ReturnHeader><ReturnTypeCd>990</ReturnTypeCd>
<TaxPeriodBeginDt>2025-01-01</TaxPeriodBeginDt><TaxPeriodEndDt>2025-12-31</TaxPeriodEndDt>
<Filer><EIN>123456789</EIN><BusinessName><BusinessNameLine1Txt>Fixture Valley Electric</BusinessNameLine1Txt>
<BusinessNameLine2Txt>Cooperative Inc</BusinessNameLine2Txt></BusinessName>
<USAddress><StateAbbreviationCd>CO</StateAbbreviationCd></USAddress></Filer>
</ReturnHeader><ReturnData><IRS990><Organization501cInd organization501cTypeTxt="12">X</Organization501cInd>
<WebsiteAddressTxt>www.fixture-valley.coop</WebsiteAddressTxt></IRS990></ReturnData></Return>`;
function candidate(raw = xml, at = checked, day = today, url = source) {
  const board = parseCoopReturn(raw);
  if (board === 'not_990') throw new Error('fixture');
  return coopSiteLead(unit, board, url, at, day);
}
function fixture() {
  const lead = candidate();
  if (!lead) throw new Error('fixture lead');
  return lead;
}

describe('private Form 990 home leads', () => {
  it('matches complete normalized name, state, period and public archive URL only', () => {
    expect(candidate()).toEqual({
      jurisdiction_key: unit.jurisdictionKey,
      state: 'CO',
      org_name: 'fixture valley electric cooperative',
      url: root,
      source_url: source,
      period_end: '2025-12-31',
      checked_at: checked,
    });
    for (const bad of [
      xml.replace('Valley', 'Hills'),
      xml.replace('>CO<', '>IL<'),
      xml.replace('>CO<', '>CO</StateAbbreviationCd><StateAbbreviationCd>CO<'),
      xml.replace('</IRS990>', '<WebsiteAddressTxt>other.coop</WebsiteAddressTxt></IRS990>'),
      xml.replace('2025-01-01', '2022-01-01'),
      xml.replace('"12"', '"11"'),
    ])
      expect(candidate(bad)).toBeNull();
    expect(candidate(xml, '2024-01-01T00:00:00.000Z')).toBeNull();
    expect(candidate(xml, checked, '2028-01-01')).toBeNull();
    expect(candidate(xml, checked, '2026-12-17')).toBeNull();
    expect(candidate(xml, checked, today, 'https://example.org/')).toBeNull();
  });
  it.each([
    'http://user@bad.coop',
    'http://10.0.0.1',
    'fixture.coop:443',
    'https://fixture.coop/sign-in',
    'fixture.coop?ref=test',
    'fixture.coop#bad',
    'localhost',
    'http://tenant.host.coop',
    'fixture.coop/../',
    'javascript:alert(1)',
  ])('rejects unsafe or ambiguous home %s', (value) => {
    expect(candidate(xml.replace('www.fixture-valley.coop', value))).toBeNull();
  });
  it('does not overwrite listed sites or accept reused evidence, hosts, old inputs, ambiguous keys or stale joins', () => {
    const lead = fixture();
    expect(withCoopSites([unit], [lead], today)).toEqual([
      { ...unit, website: root, fromReturn: true },
    ]);
    expect(withCoopSites([unit], [lead], '2028-01-01')).toEqual([unit]);
    expect(withCoopSites([unit, unit], [lead], today)).toEqual([unit, unit]);
    const listed = { ...unit, website: 'https://example.org/' };
    expect(withCoopSites([listed], [lead], today)).toEqual([listed]);
    for (const list of [
      [],
      [lead, lead],
      [{ ...lead, state: 'IL' }],
      [{ ...lead, org_name: 'other' }],
      [{ ...lead, url: root + 'portal' }],
      [lead, { ...lead, jurisdiction_key: 'coop:2', url: 'https://other.coop/' }],
      [
        lead,
        {
          ...lead,
          jurisdiction_key: 'coop:2',
          url: root.replace('www.', ''),
          source_url: source.replace('#123', '#456'),
        },
      ],
    ]) {
      expect(withCoopSites([unit], list, today)).toEqual([unit]);
    }
  });
});

const registers: ElectionRegisters = { excludedHosts: new Set(), termsDecisions: new Map() };
const home =
  '<title>Fixture Valley Electric Cooperative | Home</title><a href="/terms">Terms of Use</a><a href="/annual-meeting">Annual Meeting</a><a href="https://other.coop/election">Board election</a>';
function setup(front = home, terms = 'Public notices are available here.', redirect?: string) {
  const target = coopTargets(withCoopSites([unit], [fixture()], today), 'all')[0];
  if (!target) throw new Error('fixture target');
  const { ctx, bucket, fetcher } = harness({}, new Date(today));
  const calls: FetchRequest[] = [];
  fetcher.stream = async (req, consume) => {
    calls.push(req);
    const body = Buffer.from(
      req.url === root
        ? front
        : '<main><p>' +
            (req.url === root + 'terms'
              ? terms
              : 'The annual meeting of members will be held on June 3, 2027.') +
            '</p></main>',
    );
    const result = await consume(Readable.from([body]), {
      contentType: 'text/html',
      status: 200,
      contentLength: body.length,
      contentRange: null,
      lastModified: null,
      etag: null,
    });
    return {
      kind: 'streamed',
      finalUrl: redirect ?? req.url,
      status: 200,
      bytes: body.length,
      aborted: result === 'abort',
    };
  };
  return { ctx, target, bucket, calls };
}

describe('dates only from independently corroborated utility sites', () => {
  it('walks the checked host transiently and obeys terms and redirects', async () => {
    const { ctx, target, bucket, calls } = setup();
    const { row } = await readTarget(ctx, target, registers);
    expect(row.outcome).toBe('read');
    expect(row.events.map((e) => e.date)).toContain('2027-06-03');
    expect(calls.map((r) => r.url)).toEqual([root, root + 'terms', root + 'annual-meeting']);
    expect(calls.every((r) => r.transientStream && r.class === 'crawl')).toBe(true);
    expect(bucket.keys()).toEqual([]);
    const follow = calls[0]?.followRedirect;
    expect(follow?.(root.replace('www.', ''))).toBe(true);
    for (const url of [
      'https://other.coop/',
      root + '?ref=test',
      root + 'login',
      root.replace('www.', 'portal.'),
      'http://fixture-valley.coop/',
    ])
      expect(follow?.(url)).toBe(false);
  });
  it('holds unrelated sites, foreign terms, cross-site responses and refusals without walking links', async () => {
    for (const site of [
      setup(home.replace(' Electric Cooperative', ' School Board')),
      setup(home.replace('/terms', 'https://other.coop/terms')),
      setup(home, '', 'https://other.coop/'),
    ]) {
      expect((await readTarget(site.ctx, site.target, registers)).row.events).toEqual([]);
      expect(site.calls).toHaveLength(1);
    }
    const generic = setup();
    expect(
      (
        await readTarget(
          generic.ctx,
          {
            ...generic.target,
            names: ['Electric Cooperative'],
            nameWords: ['electric', 'cooperative'],
          },
          registers,
        )
      ).row.outcome,
    ).toBe('not_named');
    expect(generic.calls).toEqual([]);
    const denied = setup();
    await readTarget(denied.ctx, denied.target, {
      ...registers,
      termsDecisions: new Map([['fixture-valley.coop', 'refuse']]),
    });
    expect(denied.calls).toEqual([]);
    const held = setup(home, 'Automated collection of content from this site is prohibited.');
    const { row } = await readTarget(held.ctx, held.target, registers);
    expect(row.outcome).toBe('terms_held');
    expect(held.calls).toHaveLength(2);
    for (const outcome of ['terms_held', 'challenged', 'blocked', 'terms_refused'] as const) {
      expect(dueTargets([held.target], [{ ...row, outcome }], '2027-01-10')).toEqual([]);
    }
  });
});
