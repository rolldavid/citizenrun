import { describe, expect, it } from 'vitest';
import {
  AL_COUNTY_CIRCUITS,
  discoverAlCourtJudgePages,
  parseAlCourtJudgesHtml,
} from './al-alacourt-judges.ts';
import { NM_DISTRICT_SPECS, parseNmDistrictJudgesHtml } from './nm-district-judges.ts';
import { NM_METRO_JUDGES_URL, parseNmMetroJudgesHtml } from './nm-metro-judges.ts';
import { cleanRows } from './types.ts';

describe('Alabama and New Mexico judicial directory rosters', () => {
  it('discovers AL county judge directory pages and parses Circuit and District judges', () => {
    const homeHtml = `
      <a href="/circuit-judges/">Circuit Judges</a>
      <a href="/district-judges/">District Judges</a>
      <a href="/district-judges/bio-order.pdf">PDF</a>
    `;
    expect(discoverAlCourtJudgePages(homeHtml, 'houston.alacourt.gov')).toEqual([
      { url: 'https://houston.alacourt.gov/circuit-judges/', defaultTier: 'circuit' },
      { url: 'https://houston.alacourt.gov/district-judges/', defaultTier: 'district' },
    ]);

    const houstonSpec = AL_COUNTY_CIRCUITS.find((c) => c.slug === 'houston');
    if (!houstonSpec) throw new Error('expected houston spec');
    const cardHtml = `
      <div class="member-content">
        <h3>Morgan Avery</h3>
        <span>Presiding Circuit Judge</span>
      </div>
    `;
    const headingHtml = `
      <h4>Honorable Jordan Ellis, District Judge &amp; Presiding Juvenile Judge</h4>
      <h4>Taylor Brooks, Retired Judge</h4>
    `;
    const cardParsed = parseAlCourtJudgesHtml(cardHtml, houstonSpec, {
      sourceUrl: 'https://houston.alacourt.gov/circuit-judges/',
      readOn: '2026-12-23',
      defaultTier: 'circuit',
    });
    const headingParsed = parseAlCourtJudgesHtml(headingHtml, houstonSpec, {
      sourceUrl: 'https://houston.alacourt.gov/district-judges/',
      readOn: '2026-12-23',
      defaultTier: 'district',
    });
    const cleaned = cleanRows([...(cardParsed?.rows ?? []), ...(headingParsed?.rows ?? [])]);
    expect(cleaned.droppedContact).toBe(0);
    expect(cardParsed?.unread).toEqual([]);
    expect(headingParsed?.unread).toEqual([]);
    expect(cleaned.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.role])).toEqual([
      [
        'Alabama',
        'Circuit Judge, 20th Judicial Circuit',
        'Morgan Avery',
        'Presiding Circuit Judge',
      ],
      ['Houston County', 'Houston County District Judge', 'Jordan Ellis', null],
    ]);
  });

  it('parses New Mexico District Court Judges across article.main-content formats while skipping menu and magistrates', () => {
    const d7Spec = NM_DISTRICT_SPECS.find((s) => s.number === 7);
    if (!d7Spec) throw new Error('expected district 7 spec');
    const d7Url = d7Spec.urls[0];
    if (!d7Url) throw new Error('expected district 7 url');
    const d7Html = `
      <header><article class="type-page"><h3>Magistrate Court</h3></article></header>
      <article class="main-content">
        <h2>Morgan Avery</h2>
        <h3>Chief Judge</h3>
        <p><strong>Division:</strong> Division I Judge</p>
        <h2>Jordan Ellis | Under Construction</h2>
        <p><strong>Division:</strong> Division II Judge</p>
        <h2>Magistrate Court</h2>
        <p>Taylor Brooks</p>
        <p>Division: I</p>
      </article>
    `;
    const parsed = parseNmDistrictJudgesHtml(d7Html, d7Spec, {
      sourceUrl: d7Url,
      readOn: '2026-12-23',
    });
    const cleaned = cleanRows(parsed?.rows ?? []);
    expect(cleaned.droppedContact).toBe(0);
    expect(parsed?.unread).toEqual([]);
    expect(cleaned.rows.map((r) => [r.officeTitle, r.seat, r.holder?.full, r.role])).toEqual([
      ['Judge of the Seventh Judicial District Court', 'Division I', 'Morgan Avery', 'Chief Judge'],
      ['Judge of the Seventh Judicial District Court', 'Division II', 'Jordan Ellis', null],
    ]);
  });

  it('parses Bernalillo County Metropolitan Court Judges and discards contact lines', () => {
    const html = `
      <article class="main-content">
        <div class="card">
          <h3>Chief Judge Morgan Avery</h3>
          <p>Judicial Division: IV</p>
          <p>Phone: 505-555-0100</p>
        </div>
        <div class="card">
          <h3>Judge Jordan Ellis</h3>
          <p>Judicial Division: XII</p>
        </div>
        <div class="card">
          <h3>Senior Judge Taylor Brooks</h3>
        </div>
      </article>
    `;
    const parsed = parseNmMetroJudgesHtml(html, {
      sourceUrl: NM_METRO_JUDGES_URL,
      readOn: '2026-12-23',
    });
    const cleaned = cleanRows(parsed?.rows ?? []);
    expect(cleaned.droppedContact).toBe(0);
    expect(
      cleaned.rows.map((r) => [r.unit.name, r.officeTitle, r.seat, r.holder?.full, r.role]),
    ).toEqual([
      [
        'Bernalillo County',
        'Judge of the Bernalillo County Metropolitan Court',
        'Division XII',
        'Jordan Ellis',
        null,
      ],
      [
        'Bernalillo County',
        'Judge of the Bernalillo County Metropolitan Court',
        'Division IV',
        'Morgan Avery',
        'Chief Judge',
      ],
    ]);
  });
});
