import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import { executiveActionsFromBillActions } from '../records/executive-states.ts';
import {
  GOVERNOR_2,
  GOVERNOR_NC_OFFICE,
  fixtureHolderIndex,
} from '../records/__fixtures__/executive/full/zz-full.ts';
import {
  WiVetoFeedParseError,
  parseWiVetoMessagesFeed,
  readWiVetoMessages,
  wiVetoMessagesToStateActions,
  wiVetoMessagesUrl,
} from './wi-veto-messages.ts';

const FIXTURE = join(
  import.meta.dirname,
  '__fixtures__',
  'wi-veto-messages',
  '2025-veto-messages.xml',
);

async function savedXml(): Promise<string> {
  const { bytes } = await readSavedSample(FIXTURE);
  return Buffer.from(bytes).toString('utf8');
}

describe('Wisconsin veto messages RSS feed', () => {
  it('parses the saved live 2025 veto_messages RSS feed distinguishing full and partial vetoes', async () => {
    const messages = parseWiVetoMessagesFeed(await savedXml(), 2025);
    expect(messages.length).toBeGreaterThan(10);

    const fullVeto = messages.find((m) => m.billCode === 'AB1027');
    expect(fullVeto).toMatchObject({
      billIdentifier: 'AB 1027',
      billCode: 'AB1027',
      actLabel: null,
      isPartialVeto: false,
      vetoDate: '2026-04-13',
      url: 'https://docs.legis.wisconsin.gov/document/vetomessages/2025/AB1027',
      sessionYear: 2025,
    });

    const partialVeto = messages.find((m) => m.billCode === 'AB1034');
    expect(partialVeto).toMatchObject({
      billIdentifier: 'AB 1034',
      billCode: 'AB1034',
      actLabel: '2025 Wisconsin Act 203',
      isPartialVeto: true,
      vetoDate: '2026-04-13',
      url: 'https://docs.legis.wisconsin.gov/document/vetomessages/2025/AB1034',
    });

    expect(() => parseWiVetoMessagesFeed('<html>not rss</html>')).toThrow(WiVetoFeedParseError);
  });

  it('converts Wisconsin veto messages into executive actions through executiveActionsFromBillActions', async () => {
    const messages = parseWiVetoMessagesFeed(await savedXml(), 2025);
    const fullBillId = 'ocd-bill/11111111-1111-4111-8111-111111111027';
    const partialBillId = 'ocd-bill/11111111-1111-4111-8111-111111111034';
    const actions = wiVetoMessagesToStateActions(
      messages,
      new Map([
        ['AB 1027', fullBillId],
        ['AB 1034', partialBillId],
      ]),
    );
    expect(actions).toHaveLength(2);
    expect(actions.map((a) => a.classification)).toEqual([
      ['executive-veto'],
      ['executive-veto-line-item'],
    ]);

    const { output } = executiveActionsFromBillActions(
      'NC',
      new Map([
        [
          fullBillId,
          {
            identifier: 'AB 1027',
            title: 'Assembly Bill 1027',
            sourceUrl: 'https://docs.legis.wisconsin.gov/2025/proposals/ab1027',
          },
        ],
        [
          partialBillId,
          {
            identifier: 'AB 1034',
            title: 'Assembly Bill 1034',
            sourceUrl: 'https://docs.legis.wisconsin.gov/2025/proposals/ab1034',
          },
        ],
      ]),
      actions,
      fixtureHolderIndex(),
      GOVERNOR_NC_OFFICE,
      '2026-04-14T12:00:00.000Z',
    );
    expect(output.rows.map((r) => [r.kind, r.action_date, r.person_key])).toEqual([
      ['bill_line_item_veto', '2026-04-13', GOVERNOR_2],
      ['bill_vetoed', '2026-04-13', GOVERNOR_2],
    ]);
  });

  it('reads the live feed URL through the fetcher and distinguishes refusals from outages', async () => {
    const xml = await savedXml();
    const url = wiVetoMessagesUrl(2025);
    expect(url).toBe('https://docs.legis.wisconsin.gov/feed/2025/related/veto_messages');

    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [url]: { body: xml, contentType: 'application/rss+xml; charset=utf-8' },
    });
    const read = await readWiVetoMessages(
      fixtureContext({ bucket, fetcher, now: new Date('2026-04-14T12:00:00Z') }),
      2025,
    );
    expect(read.status).toBe('ok');
    if (read.status === 'ok') {
      expect(read.messages.length).toBeGreaterThan(10);
    }

    const bucket2 = createMemoryBucket();
    const refused = await readWiVetoMessages(
      fixtureContext({
        bucket: bucket2,
        fetcher: fakeFetcher(bucket2, {
          [url]: { kind: 'error', status: 403, reason: 'http_status' },
        }),
        now: new Date('2026-04-14T12:00:00Z'),
      }),
      2025,
    );
    expect(refused).toEqual({ status: 'refused' });
  });
});
