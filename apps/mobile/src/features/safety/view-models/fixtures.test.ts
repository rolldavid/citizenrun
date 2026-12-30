import { describe, expect, it } from 'vitest';

import type { BlockFlow, ReportFlow, ShareMenuViewModel } from '@/lib/view-models/common.types';

import * as fixtures from './safety.fixtures';

const REPORT = [
  'reportClosed',
  'reportChoosingPost',
  'reportChoosingComment',
  'reportChoosingUser',
  'reportChoosingPerson',
  'reportChoosingDeclaration',
  'reportSending',
  'reportSent',
  'reportError',
  'reportRateLimited',
] as const;
const BLOCK = [
  'blockClosed',
  'blockOpen',
  'blockSending',
  'blockError',
  'blockDone',
  'blockShared',
  'blockSharedLeave',
] as const;
const SHARE = [
  'shareClosed',
  'shareOpenPhone',
  'shareOpenWeb',
  'shareOpenCopyOnly',
  'shareCopied',
  'shareFailed',
] as const;

// Each name is typed as its flow, so a fixture that stops satisfying its type fails the type check.
const reports: Record<(typeof REPORT)[number], ReportFlow> = fixtures;
const blocks: Record<(typeof BLOCK)[number], BlockFlow> = fixtures;
const shares: Record<(typeof SHARE)[number], ShareMenuViewModel> = fixtures;

describe('safety fixtures', () => {
  it("the safety fixtures are the overlays' states", () => {
    expect(Object.keys(fixtures).sort()).toEqual([...REPORT, ...BLOCK, ...SHARE].sort());

    for (const name of REPORT) {
      const flow = reports[name];
      expect(['idle', 'sending', 'sent', 'error'], name).toContain(flow.status);
      expect(flow.status === 'error', name).toBe(flow.errorCode !== null);
      expect(flow.target === null, name).toBe(name === 'reportClosed');
    }
    expect(
      REPORT.filter((name) => name.startsWith('reportChoosing')).map(
        (name) => reports[name].target?.type,
      ),
    ).toEqual(['post', 'comment', 'user', 'person', 'declaration']);
    expect(reports.reportError.errorCode).toBe('unavailable');
    expect(reports.reportRateLimited.errorCode).toBe('rate_limited');

    expect(BLOCK.map((name) => blocks[name].status)).toEqual([
      'idle',
      'idle',
      'sending',
      'error',
      'done',
      'idle',
      'idle',
    ]);
    expect(blocks.blockOpen.target?.handle).toBe('test_bell');
    expect(blocks.blockClosed.target).toBeNull();
    expect(blocks.blockDone.target).toBeNull();

    expect(shares.shareClosed.open).toBe(false);
    expect(shares.shareOpenPhone.items).toEqual(['shareLink']);
    expect(shares.shareOpenWeb.items).toEqual(['shareLink', 'copyLink']);
    expect(shares.shareOpenCopyOnly.items).toEqual(['copyLink']);
    expect(shares.shareCopied.notice?.kind).toBe('copied');
    expect(shares.shareFailed.notice?.kind).toBe('failed');
  });
});
