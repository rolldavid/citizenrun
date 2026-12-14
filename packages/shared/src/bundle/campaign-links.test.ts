import { describe, expect, it } from 'vitest';
import { BCampaignLinkSchema, campaignLinkSourceKey, subjectFilingKey } from './campaign-links.ts';
import { FILE_FIRST_REVISION, filesOfRevision } from './manifest.ts';

const PERSON_KEY = 'zz-fixture-person-1';
const FILING_SUBJECT = 'filing:ZZ|zz-fixture-list|2026-11-03|fixture council|Fixture Candidate';

function link(subject: string, kind: 'website' | 'donate' | 'volunteer', url: string) {
  return {
    source_key: campaignLinkSourceKey(subject, kind, url),
    subject_key: subject,
    kind,
    url,
    source_kind: 'campaign_site',
    source_url: 'https://campaign.example.test/',
    reachable: true,
    checked_at: '2026-11-16T03:00:00.000Z',
    field_meta: {},
  };
}

const parses = (row: unknown): boolean => BCampaignLinkSchema.safeParse(row).success;

describe('B-campaign_links', () => {
  it('accepts a person link and a filing link', () => {
    expect(parses(link(PERSON_KEY, 'website', 'https://campaign.example.test/'))).toBe(true);
    expect(parses(link(FILING_SUBJECT, 'donate', 'https://campaign.example.test/donate'))).toBe(
      true,
    );
  });

  it('refuses an http URL', () => {
    expect(parses(link(PERSON_KEY, 'website', 'http://campaign.example.test/'))).toBe(false);
    expect(
      parses({
        ...link(PERSON_KEY, 'website', 'https://campaign.example.test/'),
        source_url: 'http://campaign.example.test/',
      }),
    ).toBe(false);
  });

  it('refuses an email-shaped URL', () => {
    expect(parses(link(PERSON_KEY, 'volunteer', 'mailto:team@campaign.example.test'))).toBe(false);
    expect(
      parses(
        link(PERSON_KEY, 'volunteer', 'https://campaign.example.test/team@campaign.example.test'),
      ),
    ).toBe(false);
  });

  it('refuses an unknown kind or source kind', () => {
    const row = link(PERSON_KEY, 'website', 'https://campaign.example.test/');
    expect(parses({ ...row, kind: 'shop' })).toBe(false);
    expect(parses({ ...row, source_kind: 'search_result' })).toBe(false);
    expect(parses({ ...row, extra: 'x' })).toBe(false);
  });

  it('refuses a filing subject that is not a filing key', () => {
    expect(
      parses(link('filing:not-a-filing-key', 'website', 'https://campaign.example.test/')),
    ).toBe(false);
  });

  it('requires the source key the row composes', () => {
    const row = link(PERSON_KEY, 'website', 'https://campaign.example.test/');
    expect(row.source_key).toMatch(/^zz-fixture-person-1\|website\|[0-9a-f]{16}$/);
    expect(parses({ ...row, url: 'https://campaign.example.test/other' })).toBe(false);
  });

  it('names the filing key of a filing subject only', () => {
    expect(subjectFilingKey(FILING_SUBJECT)).toBe(
      'ZZ|zz-fixture-list|2026-11-03|fixture council|Fixture Candidate',
    );
    expect(subjectFilingKey(PERSON_KEY)).toBeNull();
  });

  it('first appears at revision 15', () => {
    expect(FILE_FIRST_REVISION.campaign_links).toBe(15);
    expect(filesOfRevision(15)).toContain('campaign_links');
    expect(filesOfRevision(14)).not.toContain('campaign_links');
  });
});
