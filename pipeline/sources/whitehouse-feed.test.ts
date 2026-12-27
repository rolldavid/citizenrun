import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import {
  joinWhiteHouseWithFederalRegister,
  normalizePresidentialTitle,
  parsePresidentialDocumentsPage,
  presidentialDocumentsUrl,
} from './federal-register.ts';
import {
  WHITEHOUSE_ACTIONS_STATE_KEY,
  WHITEHOUSE_FEED_URL,
  WhiteHouseActionsSnapshotSchema,
  WhiteHouseFeedParseError,
  easternCalendarDate,
  extractWhiteHouseSigningDate,
  parseWhiteHouseFeed,
  readWhiteHouseFeed,
  writeWhiteHouseSnapshot,
} from './whitehouse-feed.ts';

const FIXTURE = join(
  import.meta.dirname,
  '__fixtures__',
  'whitehouse-feed',
  'presidential-actions-excerpt.xml',
);

async function savedXml(): Promise<string> {
  const { bytes } = await readSavedSample(FIXTURE);
  return Buffer.from(bytes).toString('utf8');
}

describe('White House presidential actions RSS feed and Federal Register join', () => {
  it('parses executive orders, memoranda, proclamations, and nominations from the saved RSS excerpt', async () => {
    const actions = parseWhiteHouseFeed(await savedXml());
    expect(actions).toHaveLength(6);

    const kinds = actions.map((a) => a.kind);
    expect(kinds).toEqual([
      'memorandum',
      'executive_order',
      'proclamation',
      'executive_order',
      'executive_order',
      'nomination',
    ]);

    // Order with explicit "THE WHITE HOUSE, December 23, 2026." signing block
    const snapOrder = actions[1];
    const lateEveningOrder = actions[4];
    if (snapOrder === undefined || lateEveningOrder === undefined) {
      throw new Error('missing expected parsed actions');
    }
    expect(snapOrder).toMatchObject({
      kind: 'executive_order',
      title: 'PROTECTING THE INTEGRITY OF THE SUPPLEMENTAL NUTRITION ASSISTANCE PROGRAM',
      signingDate: '2026-12-23',
      publishedDate: '2026-12-23',
    });

    // Late-evening order posted Sat 05 Dec 2026 01:40:31 +0000 -> Eastern calendar date 2026-12-04!
    expect(lateEveningOrder.publishedAt).toBe('2026-12-05T01:40:31.000Z');
    expect(lateEveningOrder.publishedDate).toBe('2026-12-04');
    expect(easternCalendarDate(new Date('2026-12-05T01:40:31.000Z'))).toBe('2026-12-04');

    // Memorandum and nomination are both preserved in the single-request read.
    expect(actions[0]).toMatchObject({
      kind: 'memorandum',
      title: 'Protecting American Workers from the Corporate Offshoring of White-Collar Jobs',
      signingDate: '2026-12-24',
    });
    expect(actions[5]).toMatchObject({
      kind: 'nomination',
      title: 'Nominations Sent to the Senate',
      signingDate: '2026-12-03',
    });

    expect(
      extractWhiteHouseSigningDate('DONALD J. TRUMP THE WHITE HOUSE, December 23, 2026.'),
    ).toBe('2026-12-23');
    expect(() => parseWhiteHouseFeed('<html>Access Denied</html>')).toThrow(
      WhiteHouseFeedParseError,
    );
  });

  it('joins White House orders and memoranda to Federal Register documents by case-insensitive title within 3 days (accounting for 1-day post-date lag)', async () => {
    const actions = parseWhiteHouseFeed(await savedXml());
    expect(
      normalizePresidentialTitle(
        'PROTECTING THE INTEGRITY OF THE SUPPLEMENTAL NUTRITION ASSISTANCE PROGRAM',
      ),
    ).toBe('protecting the integrity of the supplemental nutrition assistance program');

    const frPage = JSON.stringify({
      count: 2,
      next_page_url: null,
      results: [
        {
          document_number: '2026-29001',
          executive_order_number: '14450',
          subtype: 'Executive Order',
          // Title case in Federal Register vs ALL CAPS in White House feed; signed 1 day before WH post!
          title: 'Protecting the Integrity of the Supplemental Nutrition Assistance Program',
          signing_date: '2026-12-22',
          publication_date: '2026-12-29',
          president: { name: 'Donald Trump' },
          html_url: 'https://www.federalregister.gov/documents/2026/12/29/2026-29001/snap',
          raw_text_url: null,
          citation: '91 FR 60100',
        },
        {
          document_number: '2026-29002',
          executive_order_number: null,
          subtype: 'Memorandum',
          title: 'Protecting American Workers from the Corporate Offshoring of White-Collar Jobs',
          signing_date: '2026-12-23',
          publication_date: '2026-12-30',
          president: { name: 'Donald Trump' },
          html_url: 'https://www.federalregister.gov/documents/2026/12/30/2026-29002/offshoring',
          raw_text_url: null,
          citation: '91 FR 60200',
        },
      ],
    });
    const parsedFr = parsePresidentialDocumentsPage(frPage);
    expect(parsedFr.documents).toHaveLength(2);
    expect(parsedFr.documents[1]?.orderNumber).toBeNull();
    expect(parsedFr.documents[1]?.documentNumber).toBe('2026-29002');

    const url = new URL(presidentialDocumentsUrl({ publishedSince: '2026-12-20' }));
    expect(url.searchParams.getAll('conditions[presidential_document_type][]')).toEqual([
      'executive_order',
      'memorandum',
    ]);

    const joined = joinWhiteHouseWithFederalRegister(actions, parsedFr.documents);
    expect(joined.matched).toHaveLength(2);
    expect(joined.matched.map((m) => m.official.documentNumber).sort()).toEqual([
      '2026-29001',
      '2026-29002',
    ]);
    expect(joined.pending).toHaveLength(4);

    // A Federal Register document with the same title but >3 days away must NOT join.
    const snapOrder = actions[1];
    if (snapOrder === undefined) throw new Error('missing snap order');
    const farApart = joinWhiteHouseWithFederalRegister(
      [snapOrder],
      [{ title: snapOrder.title, signingDate: '2026-12-18' }],
    );
    expect(farApart.matched).toHaveLength(0);
    expect(farApart.pending).toHaveLength(1);
  });

  it('fetches the White House feed in one request and persists the full snapshot', async () => {
    const xml = await savedXml();
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [WHITEHOUSE_FEED_URL]: { body: xml, contentType: 'application/rss+xml; charset=UTF-8' },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-24T19:00:00Z') });
    const read = await readWhiteHouseFeed(ctx);

    expect(fetcher.requests).toHaveLength(1);
    expect(fetcher.requests[0]?.url).toBe(WHITEHOUSE_FEED_URL);
    expect(read.status).toBe('ok');
    if (read.status !== 'ok') return;
    await writeWhiteHouseSnapshot(ctx, read.actions);
    const snapshot = await bucket.getJson(
      WHITEHOUSE_ACTIONS_STATE_KEY,
      WhiteHouseActionsSnapshotSchema,
    );
    expect(snapshot?.actions).toHaveLength(6);
  });
});
