import { describe, expect, it } from 'vitest';
import {
  SECOND_PUBLISHER_EDITION,
  SECOND_PUBLISHER_EDITION_AT,
  SECOND_PUBLISHER_JULY_EDITION_AT,
  SECOND_PUBLISHER_STATES,
  buildSecondPublisherCorpus,
  extractCitationSectionNumbers,
  matchSecondPublisherQuote,
  parseSecondPublisherIndex,
  parseSecondPublisherJsonl,
} from './second-publisher.ts';

describe('parseSecondPublisherIndex', () => {
  it('selects September edition for constitutions and statutes, with July fallback only for GA/MS/TN statutes', () => {
    const index = {
      files: [
        {
          path: 'v2026.07/us_nc_statutes.parquet',
          sha256: 'a'.repeat(64),
        },
        {
          path: 'v2026.09.1/us_nc_statutes.parquet',
          sha256: 'b'.repeat(64),
        },
        {
          path: 'v2026.07/us_ga_statutes.parquet',
          sha256: 'c'.repeat(64),
        },
        {
          path: 'v2026.07/us_ga_constitutions.parquet',
          sha256: 'd'.repeat(64),
        },
        {
          path: 'v2026.09.1/us_ga_constitutions.parquet',
          sha256: 'e'.repeat(64),
        },
        {
          path: 'v2026.09.1/us_tx_statutes.parquet',
          sha256: 'f'.repeat(64),
        },
      ],
    };
    const entries = parseSecondPublisherIndex(index);
    expect(entries).toEqual([
      {
        state: 'GA',
        kind: 'constitutions',
        edition: SECOND_PUBLISHER_EDITION,
        editionAt: SECOND_PUBLISHER_EDITION_AT,
        url: 'https://oss-data-us.vaquill.ai/v2026.09.1/us_ga_constitutions.parquet',
        sha256: 'e'.repeat(64),
      },
      {
        state: 'GA',
        kind: 'statutes',
        edition: 'v2026.07',
        editionAt: SECOND_PUBLISHER_JULY_EDITION_AT,
        url: 'https://oss-data-us.vaquill.ai/v2026.07/us_ga_statutes.parquet',
        sha256: 'c'.repeat(64),
      },
      {
        state: 'NC',
        kind: 'statutes',
        edition: SECOND_PUBLISHER_EDITION,
        editionAt: SECOND_PUBLISHER_EDITION_AT,
        url: 'https://oss-data-us.vaquill.ai/v2026.09.1/us_nc_statutes.parquet',
        sha256: 'b'.repeat(64),
      },
    ]);
    expect(SECOND_PUBLISHER_STATES.size).toBe(9);
  });
});

describe('matchSecondPublisherQuote', () => {
  it('matches quotes strictly inside the cited in-force section and rejects repealed or different sections', () => {
    const corpus = buildSecondPublisherCorpus('NC', [
      {
        section_number: '7A-61',
        section_title: 'Duties of district attorney',
        text: 'Each district attorney shall devote his full time to the duties of his office.',
        act_status: 'in_force',
      },
      {
        section_number: '7A-62',
        section_title: 'Repealed provision',
        text: 'Each district attorney shall devote his full time to the duties of his office.',
        act_status: 'repealed',
      },
    ]);

    expect(extractCitationSectionNumbers('G.S. 7A-61')).toContain('7a-61');

    const hit = matchSecondPublisherQuote(corpus, {
      citation: 'G.S. 7A-61',
      source_url:
        'https://www.ncleg.gov/EnactedLegislation/Statutes/HTML/BySection/Chapter_7A/GS_7A-61.html',
      quote: 'Each district attorney shall devote his full time to the duties of his office.',
    });
    expect(hit).toEqual({
      matched: true,
      sectionNumber: '7a-61',
      sectionText:
        'Duties of district attorney Each district attorney shall devote his full time to the duties of his office.',
      editionAt: SECOND_PUBLISHER_EDITION_AT,
    });

    // Altered wording must not match.
    expect(
      matchSecondPublisherQuote(corpus, {
        citation: 'G.S. 7A-61',
        source_url:
          'https://www.ncleg.gov/EnactedLegislation/Statutes/HTML/BySection/Chapter_7A/GS_7A-61.html',
        quote: 'Each district attorney shall devote half time to the duties of his office.',
      }),
    ).toBeNull();

    // Repealed section must not match even if the wording appears verbatim.
    expect(
      matchSecondPublisherQuote(corpus, {
        citation: 'G.S. 7A-62',
        source_url:
          'https://www.ncleg.gov/EnactedLegislation/Statutes/HTML/BySection/Chapter_7A/GS_7A-62.html',
        quote: 'Each district attorney shall devote his full time to the duties of his office.',
      }),
    ).toBeNull();

    // Citing another section must not match a quote that lives in 7A-61.
    expect(
      matchSecondPublisherQuote(corpus, {
        citation: 'G.S. 7A-99',
        source_url:
          'https://www.ncleg.gov/EnactedLegislation/Statutes/HTML/BySection/Chapter_7A/GS_7A-99.html',
        quote: 'Each district attorney shall devote his full time to the duties of his office.',
      }),
    ).toBeNull();
  });

  it('parses JSONL sections and skips non-in-force rows', () => {
    const jsonl = [
      JSON.stringify({
        section_number: '35-2-1',
        section_title: 'Magistrate qualifications',
        text: 'Each magistrate shall be a qualified elector of the magistrate district.',
        act_status: 'in_force',
      }),
      JSON.stringify({
        section_number: '35-2-2',
        text: 'Superseded text.',
        act_status: 'superseded',
      }),
    ].join('\n');
    const corpus = parseSecondPublisherJsonl(jsonl, 'NM');
    expect(corpus.bySection.has('35-2-1')).toBe(true);
    expect(corpus.bySection.has('35-2-2')).toBe(false);
    expect(
      matchSecondPublisherQuote(corpus, {
        citation: 'NMSA 1978, § 35-2-1(A)',
        source_url: 'https://nmonesource.com/nmos/nmsa/en/item/4379/index.do',
        quote: 'Each magistrate shall be a qualified elector of the magistrate district.',
      }),
    ).toMatchObject({ matched: true, sectionNumber: '35-2-1' });
  });
});
