import type { BJurisdiction } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import type { BodyOffice } from '../../stages/local/bodies.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import {
  HI_MAUI_COUNCIL,
  HI_MAUI_COUNCIL_URL,
  hiMauiCouncilTitle,
  parseHiMauiCouncilHtml,
  parseHiMauiMemberResidencyHtml,
  readHiMauiCouncil,
} from './hi-maui-council.ts';

function mockContext(
  responses: Readonly<Record<string, { status: number; body: string }>>,
): RunContext {
  const bytesByKey = new Map<string, Uint8Array>();
  return {
    today: '2026-12-23',
    now: new Date('2026-12-23T12:00:00.000Z'),
    bucket: {
      getBytes: (key: string) => Promise.resolve(bytesByKey.get(key) ?? null),
    },
    fetcher: {
      fetch: (req: { url: string }) => {
        const match = responses[req.url];
        if (match === undefined) return Promise.resolve({ kind: 'error', status: 404 });
        const key = `mock:${req.url}`;
        bytesByKey.set(key, new TextEncoder().encode(match.body));
        return Promise.resolve({
          kind: 'ok',
          finalUrl: req.url,
          cacheKey: key,
          contentType: 'text/html',
        });
      },
    },
  } as unknown as RunContext;
}

describe('Hawaii Maui County Council adapter', () => {
  it('parses sitting councilmembers with Chair/Vice-Chair roles and skips In Memoriam entries', () => {
    const html = `
      <div id="content">
        <ul>
          <li><a href="https://mauicounty.us/mercer/">Jordan Mercer, Council Chair</a></li>
          <li><a href="https://mauicounty.us/vance/">Casey Vance, Vice-Chair</a></li>
          <li><a href="https://mauicounty.us/brooks/">Taylor Brooks (In Memoriam)</a></li>
          <li><a href="https://mauicounty.us/quinn/">Avery Uʻu-Quinn, Councilmember</a></li>
        </ul>
      </div>
    `;
    const parsed = parseHiMauiCouncilHtml(
      html,
      { sourceUrl: HI_MAUI_COUNCIL_URL, readOn: '2026-12-23' },
      3,
    );
    expect(parsed).not.toBeNull();
    expect(
      parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.role, r.holder?.full, r.termYears]),
    ).toEqual([
      ['Maui County', 'Councilmember', null, 'Avery Uʻu-Quinn', 2],
      ['Maui County', 'Councilmember', 'Vice-Chair', 'Casey Vance', 2],
      ['Maui County', 'Councilmember', 'Chair', 'Jordan Mercer', 2],
    ]);
    expect(parsed?.unread).toEqual(['Taylor Brooks (In Memoriam)']);
  });

  it('fails closed when fewer than the minimum expected members are present', async () => {
    const html = `<div id="content"><a href="https://mauicounty.us/mercer/">Jordan Mercer, Council Chair</a></div>`;
    const ctx = mockContext({ [HI_MAUI_COUNCIL_URL]: { status: 200, body: html } });
    expect(await readHiMauiCouncil(ctx)).toEqual({
      kind: 'format',
      directory: HI_MAUI_COUNCIL.key,
      url: HI_MAUI_COUNCIL_URL,
    });
  });

  it('extracts residency areas from member profile pages and places all 9 Maui residency seats', async () => {
    const members: readonly [string, string, string, string][] = [
      [
        'mercer',
        'Jordan Mercer, Council Chair',
        'Wailuku-Waiheʻe-Waikapū',
        'Wailuku-Waihee-Waikapu Residency Seat',
      ],
      ['vance', 'Casey Vance, Vice-Chair', 'Upcountry', 'Upcountry Residency Seat'],
      ['brooks', 'Taylor Brooks, Councilmember', 'Kahului', 'Kahului Residency Seat'],
      ['quinn', 'Avery Quinn, Councilmember', 'South Maui', 'South Maui Residency Seat'],
      ['lane', 'Morgan Lane, Councilmember', 'Lānaʻi', 'Lanai Residency Seat'],
      ['reed', 'Riley Reed, Councilmember', 'West Maui', 'West Maui Residency Seat'],
      ['hale', 'Devon Hale, Councilmember', 'Molokaʻi', 'Molokai Residency Seat'],
      ['cruz', 'Jamie Cruz, Councilmember', 'East Maui', 'East Maui Residency Seat'],
      [
        'park',
        'Robin Park, Councilmember',
        'Makawao-Haʻikū-Pāʻia',
        'Makawao-Haiku-Paia Residency Seat',
      ],
    ];

    const directoryHtml = `<div id="content"><ul>${members
      .map(([slug, label]) => `<li><a href="https://mauicounty.us/${slug}/">${label}</a></li>`)
      .join('')}</ul></div>`;

    const responses: Record<string, { status: number; body: string }> = {
      [HI_MAUI_COUNCIL_URL]: { status: 200, body: directoryHtml },
    };
    for (const [slug, , areaText] of members) {
      const profileHtml = `<div id="content"><p>Residency Area:</p><p>${areaText}</p></div>`;
      expect(parseHiMauiMemberResidencyHtml(profileHtml)).not.toBeNull();
      responses[`https://mauicounty.us/${slug}/`] = { status: 200, body: profileHtml };
    }

    const read = await readHiMauiCouncil(mockContext(responses));
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows).toHaveLength(9);

    const unit = {
      source_key: 'tiger:county:15009',
      kind: 'county',
      name: 'Maui County',
      state: 'HI',
    } as BJurisdiction;

    const offices: BodyOffice[] = members.map(([slug]) => ({
      slug: `hi-maui-${slug}`,
      jurisdictionKey: 'tiger:county:15009',
      officeTypeId: 'county-commission',
      seats: 1,
      label: null,
      jurisdictionDistrictLabel: false,
    }));
    const records = new Map<string, { title: string; placeholder: boolean }>(
      members.map(([slug, , , seat]) => [
        `hi-maui-${slug}`,
        { title: `Maui County Council Member, ${seat}`, placeholder: false },
      ]),
    );

    expect(
      hiMauiCouncilTitle('Maui County', 'Councilmember', 'Wailuku-Waihee-Waikapu Residency Seat'),
    ).toBe('Maui County Council Member, Wailuku-Waihee-Waikapu Residency Seat');

    const placed = placeDirectoryRows({
      rows: read.rows.map(directoryHolderOf),
      units: [unit],
      offices,
      records,
      checkedAt: '2026-12-27T12:00:00.000Z',
      today: '2026-12-27',
    });

    expect(placed.holdings).toHaveLength(9);
    expect(placed.listed).toEqual([]);
  });
});
