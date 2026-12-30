import { describe, expect, it } from 'vitest';
import type { BFiling } from '@citizenrun/shared';
import { expectNoPersonalData, fixtureFilingRow } from '../testing/filings.ts';
import {
  OFFICIAL_PAMPHLET_JURISDICTIONS,
  advanceCandidateLifecycle,
  applyMonotonicFilingLifecycle,
  enforceMonotonicFilingStatus,
  isOfficialPamphletIssuerUrl,
  preserveOfficialCampaignWebsite,
  sanitizeCampaignWebsite,
  verifyOfficialVotersPamphletEntry,
} from './candidate-enrichment.ts';

function makeFiling(key: string, status: BFiling['raw']['status'], name = 'Alex Rivera'): BFiling {
  return {
    source_key: key,
    filing_key: key,
    source: 'zz-fixture',
    state: 'WA',
    election_kind: 'general',
    office_hint: 'wa-governor',
    raw: fixtureFilingRow({ name, status }),
  };
}

describe('official campaign_website preservation & hygiene', () => {
  it('canonicalizes valid campaign URLs, upgrades http to https, and strips tracking parameters', () => {
    expect(
      sanitizeCampaignWebsite(
        'http://www.riveraforoffice.example.test/platform?utm_source=flyer#top',
      ),
    ).toEqual({
      kind: 'ok',
      url: 'https://www.riveraforoffice.example.test/platform',
    });
    expect(sanitizeCampaignWebsite('chenforstate.example.test')).toEqual({
      kind: 'ok',
      url: 'https://chenforstate.example.test/',
    });
    expect(sanitizeCampaignWebsite('  N/A  ')).toEqual({ kind: 'empty' });
  });

  it('rejects social profiles, parked/shortener domains, and personal contact strings', () => {
    expect(sanitizeCampaignWebsite('https://facebook.com/rivera2028')).toEqual({
      kind: 'rejected',
      reason: 'social_media',
    });
    expect(sanitizeCampaignWebsite('https://x.com/rivera2028')).toEqual({
      kind: 'rejected',
      reason: 'social_media',
    });
    expect(sanitizeCampaignWebsite('https://linktr.ee/rivera2028')).toEqual({
      kind: 'rejected',
      reason: 'social_media',
    });
    expect(sanitizeCampaignWebsite('https://bit.ly/rivera2028')).toEqual({
      kind: 'rejected',
      reason: 'parked_or_shortener',
    });
    expect(sanitizeCampaignWebsite('https://www.hugedomains.com/domain_profile.cfm')).toEqual({
      kind: 'rejected',
      reason: 'parked_or_shortener',
    });
    expect(sanitizeCampaignWebsite('mailto:fixture@example.test')).toEqual({
      kind: 'rejected',
      reason: 'personal_data',
    });
    expect(sanitizeCampaignWebsite('https://example.test/home-address')).toEqual({
      kind: 'rejected',
      reason: 'personal_data',
    });
    expect(sanitizeCampaignWebsite('javascript:alert(1)')).toEqual({
      kind: 'rejected',
      reason: 'personal_data',
    });
  });

  it('preserves a verified previous campaign website when incoming data is empty or social', () => {
    expect(
      preserveOfficialCampaignWebsite(
        'https://riveraforoffice.example.test/',
        'https://instagram.com/rivera2028',
      ),
    ).toBe('https://riveraforoffice.example.test/');
    expect(
      preserveOfficialCampaignWebsite(
        'https://riveraforoffice.example.test/',
        'https://new.riveraforoffice.example.test/',
      ),
    ).toBe('https://new.riveraforoffice.example.test/');
  });
});

describe('monotonic candidate lifecycle state machine', () => {
  it('advances forward cleanly and blocks stale downgrades', () => {
    expect(advanceCandidateLifecycle('exploratory', 'committee_registered')).toEqual({
      status: 'committee_registered',
      changed: true,
      downgradePrevented: false,
    });
    expect(advanceCandidateLifecycle('committee_registered', 'filed')).toEqual({
      status: 'filed',
      changed: true,
      downgradePrevented: false,
    });
    expect(advanceCandidateLifecycle('filed', 'qualified')).toEqual({
      status: 'qualified',
      changed: true,
      downgradePrevented: false,
    });
    expect(advanceCandidateLifecycle('qualified', 'committee_registered')).toEqual({
      status: 'qualified',
      changed: false,
      downgradePrevented: true,
    });
    expect(advanceCandidateLifecycle('withdrawn', 'filed')).toEqual({
      status: 'withdrawn',
      changed: false,
      downgradePrevented: true,
    });
    expect(
      advanceCandidateLifecycle('withdrawn', 'qualified', { explicitReinstatement: true }),
    ).toEqual({
      status: 'qualified',
      changed: true,
      downgradePrevented: false,
    });
    expect(advanceCandidateLifecycle('elected', 'withdrawn')).toEqual({
      status: 'elected',
      changed: false,
      downgradePrevented: true,
    });
  });

  it('applies monotonic filing status protection across BFiling snapshots', () => {
    expect(enforceMonotonicFilingStatus('qualified', 'filed')).toEqual({
      status: 'qualified',
      changed: false,
      downgradePrevented: true,
    });

    const prev = [
      makeFiling('filing:wa:zz:2028-11-07:gov:a', 'qualified', 'Alex Rivera'),
      makeFiling('filing:wa:zz:2028-11-07:gov:b', 'withdrawn', 'Jordan Chen'),
      makeFiling('filing:wa:zz:2028-11-07:gov:c', 'committee_registered', 'Morgan Patel'),
    ];
    const incoming = [
      makeFiling('filing:wa:zz:2028-11-07:gov:a', 'committee_registered', 'Alex Rivera'),
      makeFiling('filing:wa:zz:2028-11-07:gov:b', 'filed', 'Jordan Chen'),
      makeFiling('filing:wa:zz:2028-11-07:gov:c', 'filed', 'Morgan Patel'),
    ];

    const merged = applyMonotonicFilingLifecycle(prev, incoming);
    expect(merged.downgradesPrevented).toBe(2);
    expect(merged.rows.map((r) => [r.raw.name, r.raw.status])).toEqual([
      ['Alex Rivera', 'qualified'],
      ['Jordan Chen', 'withdrawn'],
      ['Morgan Patel', 'filed'],
    ]);
    expectNoPersonalData(merged.rows);
  });
});

describe('official voters pamphlet verbatim statement / bio hook', () => {
  it('covers all 9 official pamphlet jurisdictions and verifies exact official issuer provenance', () => {
    expect([...OFFICIAL_PAMPHLET_JURISDICTIONS]).toEqual([
      'WA',
      'OR',
      'CA',
      'AK',
      'AZ',
      'CO',
      'UT',
      'DC',
      'NYC',
    ]);
    expect(isOfficialPamphletIssuerUrl('WA', 'https://voter.votewa.gov/genericvoterguide/')).toBe(
      true,
    );
    expect(isOfficialPamphletIssuerUrl('NYC', 'https://www.nyccfb.info/voter-guide/')).toBe(true);
    expect(isOfficialPamphletIssuerUrl('CA', 'https://unofficial-blog.example.test/guide')).toBe(
      false,
    );

    const valid = verifyOfficialVotersPamphletEntry({
      jurisdiction: 'WA',
      election_date: '2028-11-07',
      issued_on: '2028-10-01',
      candidate_name: 'Alex Rivera',
      office_text: 'Governor of Washington',
      issuer_name: 'Washington Secretary of State',
      source_url: 'https://voter.votewa.gov/genericvoterguide/2028/governor',
      verbatim: true,
      statement_text: 'Investing in public infrastructure and transparent state budgeting.',
      official_bio: 'Former municipal budget director and community college trustee.',
      campaign_website: 'https://riveraforwa.example.test/?utm_campaign=pamphlet',
    });
    expect(valid.ok).toBe(true);
    if (valid.ok) {
      expect(valid.entry.campaign_website).toBe('https://riveraforwa.example.test/');
      expectNoPersonalData([valid.entry]);
    }
  });

  it('rejects non-official issuers, personal data in statements, and social campaign websites', () => {
    expect(
      verifyOfficialVotersPamphletEntry({
        jurisdiction: 'OR',
        election_date: '2028-11-07',
        issued_on: '2028-10-01',
        candidate_name: 'Alex Rivera',
        office_text: 'Governor of Oregon',
        issuer_name: 'Third Party Guide',
        source_url: 'https://thirdparty.example.test/or-guide',
        verbatim: true,
        statement_text: 'Official statement text.',
        official_bio: null,
        campaign_website: null,
      }),
    ).toEqual({ ok: false, reason: 'unverified_issuer_host' });

    expect(
      verifyOfficialVotersPamphletEntry({
        jurisdiction: 'CA',
        election_date: '2028-11-07',
        issued_on: '2028-10-01',
        candidate_name: 'Alex Rivera',
        office_text: 'Governor of California',
        issuer_name: 'California Secretary of State',
        source_url: 'https://voterguide.sos.ca.gov/candidates/governor',
        verbatim: true,
        statement_text: 'Reach me at fixture@example.test anytime.',
        official_bio: null,
        campaign_website: null,
      }),
    ).toEqual({ ok: false, reason: 'personal_data_detected' });

    expect(
      verifyOfficialVotersPamphletEntry({
        jurisdiction: 'UT',
        election_date: '2028-11-07',
        issued_on: '2028-10-01',
        candidate_name: 'Alex Rivera',
        office_text: 'Governor of Utah',
        issuer_name: 'Utah Lieutenant Governor',
        source_url: 'https://vote.utah.gov/voter-guide',
        verbatim: true,
        statement_text: 'Clean verbatim official statement.',
        official_bio: null,
        campaign_website: 'https://facebook.com/riveraforutah',
      }),
    ).toEqual({ ok: false, reason: 'invalid_campaign_website' });
  });
});
