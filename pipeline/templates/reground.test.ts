import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import type { ChangeEvent } from '../crawl/change-events.ts';
import type { CrawlPage } from '../crawl/change.ts';
import { loadReferenceIds } from '../stages/shared/reference.ts';
import { repoRoot } from '../stages/shared/repo.ts';
import { ZZ_RULES } from './__fixtures__/zz-rules.ts';
import { quoteSha256 } from './checked.ts';
import type { TemplateChecksFile, TemplateNodeCheck } from './checked.ts';
import { citedNodes } from './cited.ts';
import type { GroundedMark } from './ground.ts';
import { readTemplateFile } from './load.ts';
import type { TemplateOutput } from './output.ts';
import { nodeLocation, regroundNodes, templateUrls } from './reground.ts';
import type { CrawlObservations, RegroundInput } from './reground.ts';
import type { StateTemplate } from './schema.ts';
import { validateTemplateText } from './validate.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__');
const OWN = '2026-12-01T20:00:00.000Z';
const NOW = new Date('2026-12-03T06:00:00.000Z');
const SINCE = '2026-12-02';
const OLD_SHA = '0'.repeat(64);
const SHA_A = 'a'.repeat(64);
const SHA_B = 'b'.repeat(64);
const SHA_C = 'c'.repeat(64);

const URL_A = 'https://example.test/zz/sheriff';
const URL_B = 'https://example.test/zz/commission';
const URL_C = 'https://example.test/zz/executive';
const URL_D = 'https://example.test/zz/elections';
const CALENDAR = 'https://example.test/zz/calendar';

const SHERIFF_TERM = 'Fixture text: the sheriff serves a term of four years.';
const COMMISSION_TERM = 'Fixture text: commissioners serve staggered terms of four years.';
const GOVERNOR_SEAT =
  'Fixture text: the executive power is vested in a governor elected by the voters of the state.';
const SHERIFF_SEAT = 'Fixture text: each county elects one sheriff.';

let base: StateTemplate;

beforeAll(async () => {
  const reference = await loadReferenceIds(repoRoot());
  const result = validateTemplateText(await readTemplateFile(join(FIXTURES, 'zz-template.yaml')), {
    state: 'ZZ',
    officeTypeIds: reference.officeTypeIds,
    powerIds: reference.powerIds,
    rules: ZZ_RULES,
    isFixture: true,
  });
  if (!result.ok) {
    throw new Error('the fixture template does not validate');
  }
  base = result.template;
});

/** The first cited node with this quote. */
function pathOf(template: StateTemplate, quote: string): string {
  const found = citedNodes(template).find(({ node }) => node.quote === quote);
  if (found === undefined) {
    throw new Error('no node holds the quote');
  }
  return found.path;
}

/** The fixture template with the node of each quote moved to its own page. */
function template(): StateTemplate {
  const copy = structuredClone(base);
  for (const [quote, url] of [
    [SHERIFF_TERM, URL_A],
    [COMMISSION_TERM, URL_B],
    [GOVERNOR_SEAT, URL_C],
    [SHERIFF_SEAT, URL_D],
  ] as const) {
    let value: unknown = copy;
    for (const segment of pathOf(copy, quote).split('.')) {
      value = (value as Record<string, unknown>)[segment];
    }
    (value as { source_url: string }).source_url = url;
  }
  return copy;
}

function output(
  tpl: StateTemplate,
  marks: (path: string) => GroundedMark = () => ({
    grounded: true,
    checked_at: OWN,
    text_sha256: OLD_SHA,
    reason: 'grounded',
  }),
): TemplateOutput {
  const grounded: Record<string, GroundedMark> = {};
  for (const { path } of citedNodes(tpl)) {
    grounded[path] = marks(path);
  }
  return { schema_version: 1, state: 'ZZ', template: tpl, grounded, checked_at: OWN };
}

function event(url: string, at: string, changes: Partial<ChangeEvent> = {}): ChangeEvent {
  return {
    url,
    host: 'example.test',
    state: 'ZZ',
    site_key: 'election_authority:zz-fixture',
    category: 'election_authority',
    page_kind: 'statute',
    kind: 'changed',
    previous_change_sha256: 'e'.repeat(64),
    change_sha256: 'f'.repeat(64),
    previous_text_sha256: null,
    text_sha256: SHA_A,
    observed_at: at,
    previous_checked_at: '2026-12-01T04:30:00.000Z',
    ...changes,
  };
}

function page(url: string, checkedAt: string | null, changes: Partial<CrawlPage> = {}): CrawlPage {
  return {
    url,
    host: 'example.test',
    site_key: 'election_authority:zz-fixture',
    state: 'ZZ',
    category: 'election_authority',
    page_kind: 'statute',
    etag: null,
    last_modified: null,
    change_sha256: 'f'.repeat(64),
    text_sha256: OLD_SHA,
    checked_at: checkedAt,
    last_changed_at: '2026-11-20T04:30:00.000Z',
    consecutive_failures: 0,
    last_status: 200,
    ...changes,
  };
}

function observations(events: ChangeEvent[], pages: CrawlPage[]): CrawlObservations {
  return {
    events: new Map(events.map((item) => [item.url, item])),
    pages: new Map(pages.map((item) => [item.url, item])),
  };
}

const TEXTS: Readonly<Record<string, string>> = {
  [SHA_A]: `Chapter 7\n${SHERIFF_TERM}\nThe fee schedule was amended in 2026.`,
  [SHA_B]: 'Chapter 2\nFixture text: commissioners serve terms of six years.',
  [SHA_C]: 'Chapter 12\nThe executive article was repealed.',
};

function input(changes: Partial<RegroundInput>): RegroundInput {
  return {
    state: 'ZZ',
    output: output(template()),
    previous: null,
    observations: observations([], []),
    since: SINCE,
    now: NOW,
    textOf: (sha) => Promise.resolve(TEXTS[sha] ?? null),
    ...changes,
  };
}

function check(url: string, quote: string, changes: Partial<TemplateNodeCheck>): TemplateNodeCheck {
  return {
    source_url: url,
    quote_sha256: quoteSha256(quote),
    checked_at: '2026-11-25T04:30:00.000Z',
    source_changed: false,
    text_sha256: OLD_SHA,
    ...changes,
  };
}

function previous(nodes: Record<string, TemplateNodeCheck>): TemplateChecksFile {
  return {
    schema_version: 1,
    state: 'ZZ',
    written_at: '2026-11-25T06:00:00.000Z',
    pages: {},
    nodes,
  };
}

describe('regroundNodes', () => {
  it('a changed page that still holds the quote keeps the value with the new checked_at', async () => {
    const tpl = template();
    const result = await regroundNodes(
      input({
        observations: observations([event(URL_A, '2026-12-03T04:31:00.000Z')], []),
      }),
    );
    expect(result.file.nodes[pathOf(tpl, SHERIFF_TERM)]).toEqual({
      source_url: URL_A,
      quote_sha256: quoteSha256(SHERIFF_TERM),
      checked_at: '2026-12-03T04:31:00.000Z',
      source_changed: false,
      text_sha256: SHA_A,
    });
    expect(result.counts).toMatchObject({ still_grounded: 1, source_changed: 0, pages_changed: 1 });
    expect(result.lines).toEqual([]);
  });

  it('a node whose quote is gone from its changed page is flagged and listed', async () => {
    const tpl = template();
    const path = pathOf(tpl, COMMISSION_TERM);
    const result = await regroundNodes(
      input({
        observations: observations(
          [event(URL_B, '2026-12-03T04:35:00.000Z', { text_sha256: SHA_B })],
          [],
        ),
      }),
    );
    expect(result.file.nodes[path]).toMatchObject({
      checked_at: '2026-12-03T04:35:00.000Z',
      source_changed: true,
      text_sha256: SHA_B,
    });
    expect(result.lines).toEqual([
      {
        state: 'ZZ',
        office_key: 'county-commissioner',
        field: 'term_years',
        url: URL_B,
        observed_at: '2026-12-03T04:35:00.000Z',
      },
    ]);
    expect(JSON.stringify(result.lines)).not.toContain('six years');
    expect(result.counts).toMatchObject({ source_changed: 1, still_grounded: 0 });
  });

  it('a node whose page was re-checked unchanged gets the re-check time', async () => {
    const tpl = template();
    const result = await regroundNodes(
      input({
        observations: observations([], [page(URL_C, '2026-12-03T05:02:00.000Z')]),
      }),
    );
    expect(result.file.nodes[pathOf(tpl, GOVERNOR_SEAT)]).toEqual({
      source_url: URL_C,
      quote_sha256: quoteSha256(GOVERNOR_SEAT),
      checked_at: '2026-12-03T05:02:00.000Z',
      source_changed: false,
      text_sha256: OLD_SHA,
    });
    expect(result.counts).toMatchObject({ rechecked: 1, pages_checked: 1, pages_changed: 0 });
    expect(result.file.pages[URL_C]).toEqual({
      checked_at: '2026-12-03T05:02:00.000Z',
      unchanged: true,
    });
  });

  it('a node whose page was not checked keeps its time', async () => {
    const tpl = template();
    const kept = check(URL_D, SHERIFF_SEAT, { checked_at: '2026-11-28T04:30:00.000Z' });
    const result = await regroundNodes(
      input({
        previous: previous({ [pathOf(tpl, SHERIFF_SEAT)]: kept }),
        // A check before `since` is not a re-check of this run.
        observations: observations([], [page(URL_D, '2026-12-01T23:59:59.999Z')]),
      }),
    );
    expect(result.file.nodes[pathOf(tpl, SHERIFF_SEAT)]).toEqual(kept);
    expect(result.file.nodes[pathOf(tpl, SHERIFF_TERM)]).toBeUndefined();
    expect(result.counts.not_checked).toBe(result.counts.nodes);
  });

  it('an unchanged re-check keeps an earlier source_changed flag', async () => {
    const tpl = template();
    const path = pathOf(tpl, COMMISSION_TERM);
    const flagged = check(URL_B, COMMISSION_TERM, {
      checked_at: '2026-11-25T04:30:00.000Z',
      source_changed: true,
      text_sha256: SHA_B,
    });
    const result = await regroundNodes(
      input({
        output: output(tpl, (p) =>
          p === path
            ? { grounded: false, checked_at: OWN, text_sha256: SHA_B, reason: 'not_found' }
            : { grounded: true, checked_at: OWN, text_sha256: OLD_SHA, reason: 'grounded' },
        ),
        previous: previous({ [path]: flagged }),
        observations: observations(
          [],
          [page(URL_B, '2026-12-03T05:00:00.000Z', { text_sha256: SHA_B })],
        ),
      }),
    );
    expect(result.file.nodes[path]).toEqual({ ...flagged, checked_at: '2026-12-03T05:00:00.000Z' });
    expect(result.lines).toEqual([]);
  });

  it('an unchanged re-check of a text not yet checked grounds the quote first', async () => {
    const tpl = template();
    const result = await regroundNodes(
      input({
        observations: observations(
          [],
          [page(URL_C, '2026-12-03T05:02:00.000Z', { text_sha256: SHA_C })],
        ),
      }),
    );
    expect(result.file.nodes[pathOf(tpl, GOVERNOR_SEAT)]).toMatchObject({
      checked_at: '2026-12-03T05:02:00.000Z',
      source_changed: true,
      text_sha256: SHA_C,
    });
    expect(result.lines).toEqual([
      {
        state: 'ZZ',
        office_key: 'governor',
        field: 'seats.count',
        url: URL_C,
        observed_at: '2026-12-03T05:02:00.000Z',
      },
    ]);
  });

  it('a gone page flags its values', async () => {
    const tpl = template();
    const result = await regroundNodes(
      input({
        observations: observations(
          [
            event(URL_A, '2026-12-03T04:31:00.000Z', {
              kind: 'gone',
              change_sha256: null,
              text_sha256: null,
            }),
          ],
          [],
        ),
      }),
    );
    expect(result.file.nodes[pathOf(tpl, SHERIFF_TERM)]).toMatchObject({
      source_changed: true,
      text_sha256: null,
    });
    expect(result.lines).toHaveLength(1);
  });

  it('an ungrounded quote is neither checked nor listed', async () => {
    const tpl = template();
    const result = await regroundNodes(
      input({
        output: output(tpl, () => ({
          grounded: false,
          checked_at: OWN,
          text_sha256: OLD_SHA,
          reason: 'not_found',
        })),
        observations: observations(
          [event(URL_B, '2026-12-03T04:35:00.000Z', { text_sha256: SHA_B })],
          [],
        ),
      }),
    );
    expect(result.file.nodes).toEqual({});
    expect(result.lines).toEqual([]);
    expect(result.counts.never_grounded).toBe(1);
  });

  it('a value already listed for the same text is not listed again', async () => {
    const tpl = template();
    const path = pathOf(tpl, COMMISSION_TERM);
    const changed = event(URL_B, '2026-12-03T04:35:00.000Z', { text_sha256: SHA_B });
    const first = await regroundNodes(input({ observations: observations([changed], []) }));
    expect(first.lines).toHaveLength(1);
    const second = await regroundNodes(
      input({ previous: first.file, observations: observations([changed], []) }),
    );
    expect(second.file.nodes[path]).toEqual(first.file.nodes[path]);
    expect(second.lines).toEqual([]);
  });

  it('an entry never moves back in time', async () => {
    const tpl = template();
    const path = pathOf(tpl, SHERIFF_TERM);
    const newer = check(URL_A, SHERIFF_TERM, {
      checked_at: '2026-12-03T05:30:00.000Z',
      text_sha256: SHA_A,
    });
    const result = await regroundNodes(
      input({
        previous: previous({ [path]: newer }),
        observations: observations([event(URL_A, '2026-12-03T04:31:00.000Z')], []),
      }),
    );
    expect(result.file.nodes[path]).toEqual(newer);
  });

  it('a later unchanged re-check of the changed text gives its time', async () => {
    const tpl = template();
    const result = await regroundNodes(
      input({
        observations: observations(
          [event(URL_A, '2026-12-02T04:31:00.000Z')],
          [page(URL_A, '2026-12-03T04:40:00.000Z', { text_sha256: SHA_A })],
        ),
      }),
    );
    expect(result.file.nodes[pathOf(tpl, SHERIFF_TERM)]).toMatchObject({
      checked_at: '2026-12-03T04:40:00.000Z',
      source_changed: false,
    });
  });

  it('a text missing from the cache keeps the earlier entry', async () => {
    const tpl = template();
    const path = pathOf(tpl, SHERIFF_TERM);
    const kept = check(URL_A, SHERIFF_TERM, {});
    const result = await regroundNodes(
      input({
        previous: previous({ [path]: kept }),
        observations: observations(
          [event(URL_A, '2026-12-03T04:31:00.000Z', { text_sha256: 'd'.repeat(64) })],
          [],
        ),
      }),
    );
    expect(result.file.nodes[path]).toEqual(kept);
    expect(result.counts.text_missing).toBe(1);
  });

  it('the calendar page is recorded with its re-check', async () => {
    const result = await regroundNodes(
      input({ observations: observations([], [page(CALENDAR, '2026-12-03T05:10:00.000Z')]) }),
    );
    expect(result.file.pages).toEqual({
      [CALENDAR]: { checked_at: '2026-12-03T05:10:00.000Z', unchanged: true },
    });
  });
});

describe('nodeLocation', () => {
  it('names the office and the field', () => {
    const tpl = template();
    expect(nodeLocation(tpl, pathOf(tpl, SHERIFF_TERM))).toEqual({
      office_key: 'sheriff',
      field: 'term_years',
    });
    expect(nodeLocation(tpl, 'government_types.0.elected')).toEqual({
      office_key: null,
      field: 'government_types.0.elected',
    });
  });

  it('the template URLs hold every source and calendar page', () => {
    const urls = templateUrls(template());
    for (const url of [URL_A, URL_B, URL_C, URL_D, CALENDAR, 'https://example.test/zz/code']) {
      expect(urls.has(url)).toBe(true);
    }
  });
});
