import { describe, expect, it } from 'vitest';
import {
  OPENSTATES_PULLS_PER_PAGE,
  OPENSTATES_PULLS_URL,
  classifyPullFile,
  corroborateWithOpenStatesPulls,
  loadOpenStatesPullSignals,
  openStatesPullFilesUrl,
  parseOpenStatesPullFilesPage,
  parseOpenStatesPullsPage,
  summarizeOpenStatesPullSignals,
} from './openstates-pulls.ts';
import { scriptedRun } from './dataset.fixtures.ts';
import type { Answer } from './dataset.fixtures.ts';

describe('classifyPullFile', () => {
  it('classifies added, retired, modified, and removed state legislator files without retaining names', () => {
    expect(
      classifyPullFile({
        filename: 'data/ny/legislature/Fixture-Person-11111111-1111-1111-1111-111111111111.yml',
        status: 'added',
      }),
    ).toEqual({ state: 'NY', kind: 'new_member' });

    expect(
      classifyPullFile({
        filename: 'data/ny/retired/Fixture-Person-22222222-2222-2222-2222-222222222222.yml',
        previous_filename:
          'data/ny/legislature/Fixture-Person-22222222-2222-2222-2222-222222222222.yml',
        status: 'renamed',
      }),
    ).toEqual({ state: 'NY', kind: 'retired_member' });

    expect(
      classifyPullFile({
        filename: 'data/co/legislature/Fixture-Return-33333333-3333-3333-3333-333333333333.yml',
        previous_filename:
          'data/co/retired/Fixture-Return-33333333-3333-3333-3333-333333333333.yml',
        status: 'renamed',
      }),
    ).toEqual({ state: 'CO', kind: 'new_member' });

    expect(
      classifyPullFile({
        filename: 'data/tx/legislature/Fixture-Edit-44444444-4444-4444-4444-444444444444.yml',
        status: 'modified',
      }),
    ).toEqual({ state: 'TX', kind: 'modified_member' });

    // Federal (`us`) files and non-legislature folders are ignored.
    expect(
      classifyPullFile({
        filename: 'data/us/legislature/Fixture-Federal-55555555-5555-5555-5555-555555555555.yml',
        status: 'added',
      }),
    ).toBeNull();
    expect(
      classifyPullFile({
        filename: 'data/ny/committees/upper-Finance-66666666-6666-6666-6666-666666666666.yml',
        status: 'modified',
      }),
    ).toBeNull();
  });
});

describe('parseOpenStatesPullsPage and parseOpenStatesPullFilesPage', () => {
  it('parses pull metadata and strips titles, filenames, and person ids', () => {
    const pulls = parseOpenStatesPullsPage(
      JSON.stringify([
        {
          number: 9812,
          title: 'NY scrape: Fixture Person',
          updated_at: '2026-12-17T08:00:00Z',
          draft: false,
          user: { login: 'bot-user' },
        },
      ]),
    );
    expect(pulls).toEqual([{ number: 9812, updatedAt: '2026-12-17T08:00:00Z', draft: false }]);

    const files = parseOpenStatesPullFilesPage(
      JSON.stringify([
        {
          filename: 'data/ny/legislature/Fixture-Person-11111111-1111-1111-1111-111111111111.yml',
          status: 'added',
        },
        { filename: 'README.md', status: 'modified' },
      ]),
      { number: 9812, updatedAt: '2026-12-17T08:00:00Z' },
    );
    expect(files).toEqual({
      signals: [
        {
          pullNumber: 9812,
          updatedAt: '2026-12-17T08:00:00Z',
          state: 'NY',
          kind: 'new_member',
          secondRecordOnly: true,
        },
      ],
      rawCount: 2,
    });
    expect(JSON.stringify(files)).not.toContain('Fixture-Person');
    expect(JSON.stringify(files)).not.toContain('11111111');
  });
});

describe('corroborateWithOpenStatesPulls', () => {
  it('never corroborates or seats from an open PR alone when primary changes are zero', () => {
    const summary = summarizeOpenStatesPullSignals(
      [
        {
          pullNumber: 9850,
          updatedAt: '2026-12-17T08:00:00Z',
          state: 'NY',
          kind: 'retired_member',
          secondRecordOnly: true,
        },
      ],
      { newestPullNumber: 9850, inspectedPulls: 1, truncatedPulls: [] },
    );

    const alone = corroborateWithOpenStatesPulls('NY', 0, summary);
    expect(alone).toEqual({
      pullSignals: 1,
      newestPullNumber: 9850,
      corroborated: false,
      canSeatAlone: false,
    });

    const withOfficial = corroborateWithOpenStatesPulls('NY', 2, summary);
    expect(withOfficial).toEqual({
      pullSignals: 1,
      newestPullNumber: 9850,
      corroborated: true,
      canSeatAlone: false,
    });
  });
});

describe('loadOpenStatesPullSignals', () => {
  it('paginates PR file lists past the 100-file page limit and aggregates state counts', async () => {
    const page1Files = Array.from({ length: OPENSTATES_PULLS_PER_PAGE }, (_, i) => ({
      filename: `data/ny/legislature/Fixture-${String(i).padStart(3, '0')}.yml`,
      status: 'added',
    }));
    const page2Files = [
      {
        filename: 'data/ny/retired/Fixture-Ret-1.yml',
        previous_filename: 'data/ny/legislature/Fixture-Ret-1.yml',
        status: 'renamed',
      },
      {
        filename: 'data/co/legislature/Fixture-Co-1.yml',
        status: 'modified',
      },
    ];
    const answers: Record<string, Answer> = {
      [OPENSTATES_PULLS_URL]: {
        kind: 'body',
        contentType: 'application/json',
        body: JSON.stringify([
          { number: 9901, updated_at: '2026-12-17T08:00:00Z', draft: false },
          { number: 9902, updated_at: '2026-12-18T08:00:00Z', draft: true },
        ]),
      },
      [openStatesPullFilesUrl(9901, 1)]: {
        kind: 'body',
        contentType: 'application/json',
        body: JSON.stringify(page1Files),
      },
      [openStatesPullFilesUrl(9901, 2)]: {
        kind: 'body',
        contentType: 'application/json',
        body: JSON.stringify(page2Files),
      },
    };
    const { ctx, fetcher } = scriptedRun((url) => answers[url]);
    const summary = await loadOpenStatesPullSignals(ctx);
    expect(summary).not.toBeNull();
    expect(summary?.newestPullNumber).toBe(9902);
    expect(summary?.inspectedPulls).toBe(1);
    expect(summary?.byState.get('NY')).toEqual({
      state: 'NY',
      openPullNumbers: [9901],
      newestPullNumber: 9901,
      newMember: 100,
      retiredMember: 1,
      modifiedMember: 0,
      removedMember: 0,
      totalSignals: 101,
    });
    expect(summary?.byState.get('CO')).toEqual({
      state: 'CO',
      openPullNumbers: [9901],
      newestPullNumber: 9901,
      newMember: 0,
      retiredMember: 0,
      modifiedMember: 1,
      removedMember: 0,
      totalSignals: 1,
    });
    expect(fetcher.requests.map((r) => r.url)).toEqual([
      OPENSTATES_PULLS_URL,
      openStatesPullFilesUrl(9901, 1),
      openStatesPullFilesUrl(9901, 2),
    ]);
    // Every request uses the `api` fetch class.
    expect(fetcher.requests.every((r) => r.req.class === 'api')).toBe(true);
  });

  it('returns null without throwing when GitHub API is rate-limited or unavailable', async () => {
    const { ctx } = scriptedRun(() => ({ kind: 'error', status: 403, reason: 'http_status' }));
    expect(await loadOpenStatesPullSignals(ctx)).toBeNull();
  });
});
