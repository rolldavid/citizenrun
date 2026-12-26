import { describe, expect, it } from 'vitest';
import {
  NYC_CHARTER_PDF_URL,
  auditSupersededLawEditions,
  detectSupersededLawEdition,
  nycCharterFallbackUrl,
  parseMoBlueBookCircuits,
} from './law-editions.ts';

describe('superseded law edition detection', () => {
  it('flags Georgia 2016 Constitution PDF and distinguishes amended citations', () => {
    const ga2016Url =
      'https://www.legis.ga.gov/api/document/docs/default-source/joint-features-document-library/2ga-const-(v2)-2016-pdf.pdf?sfvrsn=f5de823e_0';

    const equityWarn = detectSupersededLawEdition(
      ga2016Url,
      'Ga. Const. Art. VI, Sec. IV, Para. I',
    );
    expect(equityWarn).not.toBeNull();
    expect(equityWarn?.state).toBe('GA');
    expect(equityWarn?.editionYear).toBe(2016);
    expect(equityWarn?.citationAffected).toBe(true);

    const qualsWarn = detectSupersededLawEdition(
      ga2016Url,
      'Ga. Const. Art. VI, Sec. VII, Para. II(a)',
    );
    expect(qualsWarn?.citationAffected).toBe(true);

    const unaffectedWarn = detectSupersededLawEdition(
      ga2016Url,
      'Ga. Const. Art. VI, Sec. VII, Para. I(a)',
    );
    expect(unaffectedWarn?.citationAffected).toBe(false);
  });

  it('audits template citation lists and ignores current statutory sources', () => {
    const warnings = auditSupersededLawEditions([
      {
        path: 'offices[0].powers[0]',
        sourceUrl:
          'https://www.legis.ga.gov/api/document/docs/default-source/joint-features-document-library/2ga-const-(v2)-2016-pdf.pdf?sfvrsn=f5de823e_0',
        citation: 'Ga. Const. Art. VI, Sec. IV, Para. I',
      },
      {
        path: 'offices[1].seats',
        sourceUrl:
          'https://www.legis.ga.gov/api/document/docs/default-source/joint-features-document-library/t15-ch1-11a-(v13)-pdf.pdf',
        citation: 'O.C.G.A. § 15-6-2(1)',
      },
    ]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.path).toBe('offices[0].powers[0]');
    expect(warnings[0]?.citationAffected).toBe(true);
  });
});

describe('NYC Charter official PDF fallback', () => {
  it('returns the official NYC PDF for eligible American Legal charter quotes', () => {
    const url = nycCharterFallbackUrl({
      path: 'offices[0].powers[0]',
      sourceUrl: 'https://codelibrary.amlegal.com/codes/newyorkcity/latest/NYCcharter/0-0-0-123',
      quote: 'The council shall be the legislative body of the city.',
      citation: 'N.Y.C. Charter § 21',
    });
    expect(url).toBe(NYC_CHARTER_PDF_URL);
  });

  it('blocks pay figures and Charter section 4 from using the older PDF fallback', () => {
    expect(
      nycCharterFallbackUrl({
        path: 'offices[0].pay',
        sourceUrl: 'https://codelibrary.amlegal.com/codes/newyorkcity/latest/NYCcharter/0-0-0-45',
        quote: 'The mayor shall receive an annual salary of $258,750.',
        citation: 'N.Y.C. Charter § 4',
      }),
    ).toBeNull();

    expect(
      nycCharterFallbackUrl({
        path: 'offices[0].term_years',
        sourceUrl: 'https://codelibrary.amlegal.com/codes/newyorkcity/latest/NYCcharter/0-0-0-45',
        quote:
          'The mayor shall be elected at the general election in the year 1965 and every fourth year thereafter.',
        citation: 'N.Y.C. Charter § 4',
      }),
    ).toBeNull();
  });
});

describe('Missouri Blue Book Chapter 5 judicial circuit table parser', () => {
  it('maps county rows to judicial circuits and keeps St. Louis City and County distinct', () => {
    const sample = [
      'Judicial Department',
      'Circuit courts by county',
      'County   Circuit   County   Circuit',
      'Adair ......... 2\tClark ......... 1',
      'Knox .......... 2\tLewis ......... 2',
      'Schuyler ...... 1\tScotland ...... 1',
      'St. Louis ..... 21\tSt. Louis (City) ... 22',
      'Ste. Genevieve .. 24\tSt. Charles ... 11',
      'Associate circuit judges',
      'Noise 99',
    ].join('\n');

    const circuits = parseMoBlueBookCircuits(sample);
    expect(circuits).toEqual([
      { circuit: 1, counties: ['Clark', 'Schuyler', 'Scotland'] },
      { circuit: 2, counties: ['Adair', 'Knox', 'Lewis'] },
      { circuit: 11, counties: ['St. Charles'] },
      { circuit: 21, counties: ['St. Louis County'] },
      { circuit: 22, counties: ['St. Louis City'] },
      { circuit: 24, counties: ['Ste. Genevieve'] },
    ]);
  });
});
