import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { reconcileScopeReceipts, scopeObligationKey } from './scope-receipts.ts';
import type {
  ScopeObligation,
  ScopeObligationRecord,
  ScopeReceipt,
  StoredBodyRecord,
} from './scope-receipts.ts';

function sha(label: string): string {
  return createHash('sha256').update(label, 'utf8').digest('hex');
}

function makeObligation(overrides: Partial<ScopeObligation> = {}): ScopeObligation {
  return {
    authority: 'state:KY',
    electionId: '2027-05-18-primary',
    office: 'governor',
    subdistrictOrPool: 'statewide',
    track: 'party_primary',
    term: 'regular-4y',
    revision: 'reader-v1',
    ...overrides,
  };
}

describe('scope-bound retrieval receipts', () => {
  it('never closes an uncovered track or office on the same source by latest receipt alone', () => {
    const primaryTrack = makeObligation({ track: 'party_primary' });
    const independentTrack = makeObligation({ track: 'independent_petition' });

    const obligations: ScopeObligationRecord[] = [
      { source: 'ky-sos', obligation: primaryTrack },
      { source: 'ky-sos', obligation: independentTrack },
    ];

    const receipt: ScopeReceipt = {
      receiptId: 'rcpt-001',
      source: 'ky-sos',
      attemptedAt: '2027-01-08T15:00:00.000Z',
      outcome: 'full',
      readerRevision: 'reader-v1',
      bodySha256: sha('ky-primary-only'),
      priorBodySha256: null,
      coverageManifest: [
        {
          obligation: primaryTrack,
          complete: true,
          partition: { tab: 'PartyPrimary', jurisdiction: 'state:KY' },
          rowCount: 14,
        },
      ],
    };

    const result = reconcileScopeReceipts({
      obligations,
      receipts: [receipt],
      storedBodies: new Map(),
    });

    expect(result.closed).toHaveLength(1);
    expect(result.closed[0]?.key).toBe(scopeObligationKey(primaryTrack));
    expect(result.open).toHaveLength(1);
    expect(result.open[0]?.key).toBe(scopeObligationKey(independentTrack));
    expect(result.open[0]?.reason).toBe('missing_coverage_manifest');
  });

  it('allows one single file to satisfy multiple obligations ONLY when every obligation has a positive complete coverage manifest entry', () => {
    const gov = makeObligation({ office: 'governor' });
    const ag = makeObligation({ office: 'attorney-general' });
    const treasurer = makeObligation({ office: 'state-treasurer' });

    const obligations: ScopeObligationRecord[] = [
      { source: 'ky-sos', obligation: gov },
      { source: 'ky-sos', obligation: ag },
      { source: 'ky-sos', obligation: treasurer },
    ];

    const bodySha = sha('ky-combined-workbook');
    const receipt: ScopeReceipt = {
      receiptId: 'rcpt-002',
      source: 'ky-sos',
      attemptedAt: '2027-01-08T16:00:00.000Z',
      outcome: 'full',
      readerRevision: 'reader-v1',
      bodySha256: bodySha,
      priorBodySha256: null,
      coverageManifest: [
        {
          obligation: gov,
          complete: true,
          partition: { tab: 'Constitutional', page: '1' },
          rowCount: 4,
        },
        {
          obligation: ag,
          complete: true,
          partition: { tab: 'Constitutional', page: '2' },
          rowCount: 3,
        },
        // Treasurer partition was truncated (complete: false), so it MUST stay open!
        {
          obligation: treasurer,
          complete: false,
          partition: { tab: 'Constitutional', page: '3' },
          rowCount: 1,
        },
      ],
    };

    const result = reconcileScopeReceipts({
      obligations,
      receipts: [receipt],
      storedBodies: new Map(),
    });

    expect(result.closed.map((c) => c.obligation.office)).toEqual(['attorney-general', 'governor']);
    expect(result.open).toHaveLength(1);
    expect(result.open[0]?.obligation.office).toBe('state-treasurer');
    expect(result.open[0]?.reason).toBe('partial_manifest_entry');
  });

  it('closes an obligation on 304 not_modified ONLY when referencing a complete stored body with identical scope and reader revision', () => {
    const scope = makeObligation({ office: 'governor', revision: 'reader-v1' });
    const bodySha = sha('complete-body-v1');

    const storedBodies = new Map<string, StoredBodyRecord>([
      [
        bodySha,
        {
          bodySha256: bodySha,
          source: 'ky-sos',
          complete: true,
          readerRevision: 'reader-v1',
          fetchedAt: '2027-01-07T09:00:00.000Z',
          coverageManifest: [{ obligation: scope, complete: true, rowCount: 5 }],
        },
      ],
    ]);

    const receipt: ScopeReceipt = {
      receiptId: 'rcpt-304-ok',
      source: 'ky-sos',
      attemptedAt: '2027-01-08T09:00:00.000Z',
      outcome: 'not_modified',
      readerRevision: 'reader-v1',
      bodySha256: null,
      priorBodySha256: bodySha,
      coverageManifest: [],
    };

    const okResult = reconcileScopeReceipts({
      obligations: [{ source: 'ky-sos', obligation: scope }],
      receipts: [receipt],
      storedBodies,
    });

    expect(okResult.closed).toHaveLength(1);
    expect(okResult.closed[0]?.closureMode).toBe('not_modified_verified_body');
    expect(okResult.closed[0]?.bodySha256).toBe(bodySha);
    expect(okResult.open).toEqual([]);
    expect(okResult.reparseRequired).toEqual([]);

    // An incomplete stored body MUST NOT allow 304 to close the obligation.
    const incompleteSha = sha('incomplete-body-v1');
    const incompleteBodies = new Map<string, StoredBodyRecord>([
      [
        incompleteSha,
        {
          bodySha256: incompleteSha,
          source: 'ky-sos',
          complete: false,
          readerRevision: 'reader-v1',
          fetchedAt: '2027-01-07T09:00:00.000Z',
          coverageManifest: [{ obligation: scope, complete: true }],
        },
      ],
    ]);
    const rejected = reconcileScopeReceipts({
      obligations: [{ source: 'ky-sos', obligation: scope }],
      receipts: [{ ...receipt, receiptId: 'rcpt-304-bad', priorBodySha256: incompleteSha }],
      storedBodies: incompleteBodies,
    });
    expect(rejected.closed).toEqual([]);
    expect(rejected.open[0]?.reason).toBe('not_modified_incomplete_prior_body');
  });

  it('refuses to close on 304 not_modified and schedules a reparse of unchanged bytes after a reader revision bump', () => {
    const scopeV1 = makeObligation({ revision: 'reader-v1' });
    const scopeV2 = makeObligation({ revision: 'reader-v2' });
    const unchangedSha = sha('unchanged-upstream-file');

    const storedBodies = new Map<string, StoredBodyRecord>([
      [
        unchangedSha,
        {
          bodySha256: unchangedSha,
          source: 'ky-sos',
          complete: true,
          readerRevision: 'reader-v1',
          fetchedAt: '2027-01-07T09:00:00.000Z',
          coverageManifest: [{ obligation: scopeV1, complete: true, rowCount: 5 }],
        },
      ],
    ]);

    // Server returns HTTP 304 (bytes unchanged), while our reader was fixed and bumped to reader-v2.
    const receipt: ScopeReceipt = {
      receiptId: 'rcpt-304-after-reader-bump',
      source: 'ky-sos',
      attemptedAt: '2027-01-08T10:00:00.000Z',
      outcome: 'not_modified',
      readerRevision: 'reader-v2',
      bodySha256: null,
      priorBodySha256: unchangedSha,
      coverageManifest: [],
    };

    const result = reconcileScopeReceipts({
      obligations: [{ source: 'ky-sos', obligation: scopeV2, requiredReaderRevision: 'reader-v2' }],
      receipts: [receipt],
      storedBodies,
    });

    expect(result.closed).toEqual([]);
    expect(result.open).toHaveLength(1);
    expect(result.open[0]?.status).toBe('reparse_required');
    expect(result.open[0]?.reason).toBe('reader_revision_changed_reparse_required');
    expect(result.reparseRequired).toEqual([
      {
        key: scopeObligationKey(scopeV2),
        source: 'ky-sos',
        obligation: scopeV2,
        receiptId: 'rcpt-304-after-reader-bump',
        priorBodySha256: unchangedSha,
        previousReaderRevision: 'reader-v1',
        targetReaderRevision: 'reader-v2',
        reason: 'reader_revision_changed_reparse_required',
      },
    ]);
  });

  it('rejects 304 not_modified when prior stored body covered a different scope obligation', () => {
    const governorScope = makeObligation({ office: 'governor' });
    const secretaryScope = makeObligation({ office: 'secretary-of-state' });
    const bodySha = sha('governor-only-body');

    const storedBodies = new Map<string, StoredBodyRecord>([
      [
        bodySha,
        {
          bodySha256: bodySha,
          source: 'ky-sos',
          complete: true,
          readerRevision: 'reader-v1',
          fetchedAt: '2027-01-07T09:00:00.000Z',
          coverageManifest: [{ obligation: governorScope, complete: true }],
        },
      ],
    ]);

    const result = reconcileScopeReceipts({
      obligations: [{ source: 'ky-sos', obligation: secretaryScope }],
      receipts: [
        {
          receiptId: 'rcpt-304-wrong-scope',
          source: 'ky-sos',
          attemptedAt: '2027-01-08T09:00:00.000Z',
          outcome: 'not_modified',
          readerRevision: 'reader-v1',
          bodySha256: null,
          priorBodySha256: bodySha,
          coverageManifest: [],
        },
      ],
      storedBodies,
    });

    expect(result.closed).toEqual([]);
    expect(result.open[0]?.reason).toBe('not_modified_scope_mismatch');
  });
});
