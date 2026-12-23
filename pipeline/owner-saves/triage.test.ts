import { describe, expect, it } from 'vitest';
import { readTermsRefusedHosts } from '../collect/local.ts';
import { loadOwnerSaves } from '../lib/data-files-owner-saves.ts';
import type { OwnerSaveItem } from '../lib/data-files-owner-saves.ts';
import { loadSources } from '../lib/data-files.ts';
import { triageOwnerSaves } from './triage.ts';

function item(
  overrides: Partial<OwnerSaveItem> & Pick<OwnerSaveItem, 'id' | 'url'>,
): OwnerSaveItem {
  return {
    state: 'US',
    title: 'Fixture item',
    folder: 'us',
    save_as: 'fixture.pdf',
    also_named: [],
    name_pattern: null,
    seed: { kind: 'none' },
    consumer: null,
    closed: false,
    ...overrides,
  };
}

describe('owner-saves triage', () => {
  it('classifies open items across terms, blocked publisher, WAF/CAPTCHA, and review buckets', () => {
    const summary = triageOwnerSaves({
      items: [
        item({ id: 'closed-item', url: 'https://example.gov/done', closed: true }),
        item({ id: 'terms-item', url: 'https://refused.example.gov/data' }),
        item({ id: 'publisher-item', url: 'https://library.municode.com/zz/example' }),
        item({ id: 'waf-item', url: 'https://blocked.example.gov/downloads' }),
        item({ id: 'open-review', url: 'https://open.example.gov/table' }),
      ],
      termsRefusedHosts: ['refused.example.gov'],
      sources: [
        {
          id: 'blocked-src',
          url: 'https://blocked.example.gov/downloads',
          owner_item: 'waf-item',
          mode_reason: 'challenge_honest_browser',
        },
      ],
    });

    expect(summary.total).toBe(5);
    expect(summary.closed).toBe(1);
    expect(summary.open).toBe(4);
    expect(summary.byBucket.terms_or_legal.map((x) => x.id)).toEqual(['terms-item']);
    expect(summary.byBucket.blocked_publisher.map((x) => x.id)).toEqual(['publisher-item']);
    expect(summary.byBucket.captcha_or_waf.map((x) => x.id)).toEqual(['waf-item']);
    expect(summary.byBucket.needs_review.map((x) => x.id)).toEqual(['open-review']);
  });

  it('audits the real data/owner-saves.yaml file cleanly against terms and sources', async () => {
    const [items, termsRefusedHosts, sources] = await Promise.all([
      loadOwnerSaves(),
      readTermsRefusedHosts(),
      loadSources(),
    ]);
    const summary = triageOwnerSaves({ items, termsRefusedHosts, sources });
    expect(summary.total).toBe(items.length);
    expect(summary.closed + summary.open).toBe(items.length);
    // WV county classes is closed via official WV Tax Division assessed valuations.
    expect(items.find((x) => x.id === 'wv-county-classes')?.closed).toBe(true);
    // Blocked third-party publishers remain quarantined under blocked_publisher.
    const publisherIds = summary.byBucket.blocked_publisher.map((x) => x.id);
    expect(publisherIds).toContain('publisher-municode-pages');
    expect(publisherIds).toContain('publisher-amlegal-pages');
    expect(publisherIds).toContain('publisher-ecode360-pages');
  });
});
