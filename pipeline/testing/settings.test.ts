import { afterEach, describe, expect, it, vi } from 'vitest';
import { setup } from './global-setup.ts';
import { reviewEvidenceDirSetting } from './settings.ts';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('reviewEvidenceDirSetting', () => {
  it('is null when REVIEW_EVIDENCE_DIR is not set or empty', () => {
    vi.stubEnv('REVIEW_EVIDENCE_DIR', '');
    expect(reviewEvidenceDirSetting()).toBeNull();
  });

  it('is the absolute path REVIEW_EVIDENCE_DIR holds', () => {
    vi.stubEnv('REVIEW_EVIDENCE_DIR', '/tmp/evidence/wp8');
    expect(reviewEvidenceDirSetting()).toBe('/tmp/evidence/wp8');
  });

  it('refuses a relative path', () => {
    vi.stubEnv('REVIEW_EVIDENCE_DIR', '.review-evidence/wp8');
    expect(() => reviewEvidenceDirSetting()).toThrow(
      'REVIEW_EVIDENCE_DIR is not an absolute path.',
    );
  });
});

describe('the storage harness global setup', () => {
  it('provides the review evidence folder to the workers', () => {
    vi.stubEnv('REVIEW_EVIDENCE_DIR', '/tmp/evidence/wp8');
    const provided = new Map<string, unknown>();
    setup({ provide: (key: string, value: unknown) => provided.set(key, value) } as never);
    expect(provided.get('reviewEvidenceDir')).toEqual({ dir: '/tmp/evidence/wp8' });
    expect(provided.has('pipelineStorage')).toBe(true);
  });
});
