import { describe, expect, it } from 'vitest';
import {
  OH_ASHTABULA_INDEX_URL,
  OH_TOWNSHIP_FISCAL_TERM_START_2028,
  OH_TOWNSHIP_TRUSTEE_TERM_START_2028,
  attachSubsequentDatedService,
  buildOhTownshipWatchPlan,
  corroborateFranklinWithDirectTownship,
  extractAshtabulaTownshipIndexLinks,
  hasMalformedNameSuffix,
  parseAshtabulaDirectTownshipHtml,
  parseAshtabulaTownshipPdf,
  parseFranklinFctaHtml,
  parseGenevaTownshipMinutesRoll,
  parseVanlueMayorMeetingHeader,
  upgradeApprovedHttpMinutesUrl,
} from './oh-county-directories.ts';
import { rowCarriesContact } from './types.ts';

describe('CR-74: Ohio Ashtabula & Franklin township directories and separated fiscal terms', () => {
  it('enumerates Ashtabula DocumentCenter township links and separates >=2026 editions from older discovery links', () => {
    const html = `
      <ul>
        <li><a href="/DocumentCenter/View/1326/Andover-Twp---2026-Community-Directory">Andover Twp - 2026 Community Directory</a></li>
        <li><a href="/DocumentCenter/View/1345/Colebrook-Twp---2023-Community-Directory">Colebrook Twp - 2023 Community Directory</a></li>
        <li><a href="/DocumentCenter/View/2235/Trumbull-Twp---2026-Community-Directory">Trumbull Twp - 2026 Community Directory</a></li>
        <li><a href="/DocumentCenter/View/2228/Geneva-Twp---2025-Community-Directory">Geneva Twp - 2025 Community Directory</a></li>
      </ul>
    `;
    const links = extractAshtabulaTownshipIndexLinks(html, OH_ASHTABULA_INDEX_URL);
    expect(links).toHaveLength(4);
    expect(links.filter((l) => l.currentFor2026).map((l) => l.township)).toEqual([
      'Andover',
      'Trumbull',
    ]);
    expect(
      links.filter((l) => !l.currentFor2026).map((l) => [l.township, l.indexEditionYear]),
    ).toEqual([
      ['Colebrook', 2023],
      ['Geneva', 2025],
    ]);
  });

  it('parses Ashtabula PDF strictly from Board of Township Trustees to Fiscal Officer, strips chair/term notes, computes block hashes, and holds malformed suffixes', () => {
    const audit = parseAshtabulaTownshipPdf({
      township: 'Wayne',
      indexEditionYear: 2026,
      sourceUrl:
        'https://www.ashtabulacounty.gov/DocumentCenter/View/2239/Wayne-Twp---2026-Community-Directory',
      readOn: '2026-12-30',
      lines: [
        'Wayne Township Community Directory',
        'Board of Township Trustees',
        'Alex Mercer, Chair',
        'Jordan Vale (Term 2024-2027)',
        'Taylor Brooks, IIIx', // malformed suffix — MUST HOLD, never silently repair!
        'Fiscal Officer',
        'Morgan Ellis',
        'Zoning Inspector',
        'Casey Bennett',
      ],
    });
    expect(audit.historicalOnly).toBe(false);
    expect(audit.roleBlockHashes.trustees).toMatch(/^[a-f0-9]{64}$/u);
    expect(audit.roleBlockHashes.fiscalOfficer).toMatch(/^[a-f0-9]{64}$/u);
    expect(audit.heldMalformedNames).toEqual([{ role: 'Trustee', raw: 'Taylor Brooks, IIIx' }]);
    expect(audit.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(audit.rows.map((r) => [r.officeTitle, r.role, r.holder?.full])).toEqual([
      ['Trustee', 'Chair', 'Alex Mercer'],
      ['Trustee', null, 'Jordan Vale'],
      ['Fiscal Officer', null, 'Morgan Ellis'],
    ]);

    // Older 2023 edition emits ZERO current rows while keeping historical flag.
    const oldAudit = parseAshtabulaTownshipPdf({
      township: 'Colebrook',
      indexEditionYear: 2023,
      sourceUrl:
        'https://www.ashtabulacounty.gov/DocumentCenter/View/1345/Colebrook-Twp---2023-Community-Directory',
      readOn: '2026-12-30',
      lines: ['Board of Township Trustees', 'Alex Mercer', 'Fiscal Officer', 'Jordan Vale'],
    });
    expect(oldAudit.historicalOnly).toBe(true);
    expect(oldAudit.rows).toEqual([]);
  });

  it('parses direct Ashtabula township HTML pages (inline labels, separate pages) and holds Trumbull malformed suffix', () => {
    const newLyme = parseAshtabulaDirectTownshipHtml({
      township: 'New Lyme',
      mode: 'combined',
      sourceUrl: 'https://www.newlymeoh.com/elected-officials/',
      readOn: '2026-12-30',
      html: `
        <p>Trustee: Alex Mercer</p>
        <p>Trustee: Jordan Vale</p>
        <p>Trustee: Taylor Brooks</p>
        <p>Fiscal Officer: Morgan E. Ellis</p>
        <p>Zoning Inspector: Staff Person</p>
      `,
    });
    expect(newLyme.rows).toHaveLength(4);
    expect(newLyme.rows.every((r) => !rowCarriesContact(r))).toBe(true);

    const trumbull = parseAshtabulaDirectTownshipHtml({
      township: 'Trumbull',
      mode: 'combined',
      sourceUrl: 'https://www.trumbulltownship.org/directory',
      readOn: '2026-12-30',
      html: `
        <h3>Board of Trustees</h3>
        <p>Riley Hayes</p>
        <p>Quinn Foster</p>
        <p>Avery Parker, Jrr</p>
        <h3>Fiscal Officer</h3>
        <p>Skyler Walsh</p>
      `,
    });
    expect(trumbull.rows).toHaveLength(3);
    expect(trumbull.heldMalformedNames).toEqual(['Avery Parker, Jrr']);
    expect(hasMalformedNameSuffix('Avery Parker, Jrr')).toBe(true);
    expect(hasMalformedNameSuffix('Avery Parker, Jr.')).toBe(false);
  });

  it('parses Franklin FCTA adjacent repeated headings, requires exact 3 trustees + 1 fiscal, and holds ALL unconfirmed entries until direct corroboration', () => {
    const html = `
      <h2>Blendon Township</h2>
      <h2>Blendon Township</h2>
      <p>Trustees: Alex Mercer, Jordan Vale, Taylor Brooks</p>
      <p>Fiscal Officer: Morgan Ellis</p>
      <h2>Brown Township</h2>
      <p>Trustees: Riley Hayes, Quinn Foster, Avery Parker</p>
      <p>Fiscal Officer: Skyler Walsh</p>
      <h2>Malformed Township</h2>
      <p>Trustees: Only One, Only Two</p>
      <p>Fiscal Officer: Devon Reed</p>
    `;
    const parsed = parseFranklinFctaHtml(html);
    expect(parsed.townshipsParsed).toBe(2);
    expect(parsed.observations).toHaveLength(8);
    expect(parsed.skippedMalformedTownships).toEqual(['Malformed']);
    expect(
      parsed.observations.every((o) => o.corroborationStatus === 'unconfirmed_association_hold'),
    ).toBe(true);

    // Corroborate only Blendon's 3 trustees via direct township page; Brown (4) + Blendon fiscal (1) stay HELD!
    const reconciled = corroborateFranklinWithDirectTownship({
      associationObservations: parsed.observations,
      directObservations: [
        {
          township: 'Blendon',
          officeTitle: 'Trustee',
          fullName: 'Alex Mercer',
          sourceUrl: 'https://blendontwp.org/board-of-trustees/',
        },
        {
          township: 'Blendon',
          officeTitle: 'Trustee',
          fullName: 'Jordan Vale',
          sourceUrl: 'https://blendontwp.org/board-of-trustees/',
        },
        {
          township: 'Blendon',
          officeTitle: 'Trustee',
          fullName: 'Taylor Brooks',
          sourceUrl: 'https://blendontwp.org/board-of-trustees/',
        },
      ],
      readOn: '2026-12-30',
    });
    expect(reconciled.corroboratedCount).toBe(3);
    expect(reconciled.heldUnconfirmed).toHaveLength(5);
  });

  it('generates 88 paired watches for 44 townships with 1 regular trustee + 1 fiscal contest in 2027 and separate 2028-01-01 vs 2028-04-01 starts', () => {
    const townships = Array.from({ length: 44 }, (_, i) => ({
      countyFips: i < 27 ? '39007' : '39049',
      township: `Sample ${String(i + 1)} Township`,
      unitKey: `census:99${String(i).padStart(4, '0')}`,
      trusteeSlug: `oh-sample-${String(i + 1)}-trustees`,
      fiscalSlug: `oh-sample-${String(i + 1)}-fiscal`,
    }));
    const watches = buildOhTownshipWatchPlan(townships);
    expect(watches).toHaveLength(88);
    expect(new Set(watches.map((w) => w.ordinarySeatsUpIn2027))).toEqual(new Set([1]));
    expect(
      watches
        .filter((w) => w.officeRole === 'trustee')
        .every((w) => w.nextTermStart === OH_TOWNSHIP_TRUSTEE_TERM_START_2028),
    ).toBe(true);
    expect(
      watches
        .filter((w) => w.officeRole === 'fiscal_officer')
        .every((w) => w.nextTermStart === OH_TOWNSHIP_FISCAL_TERM_START_2028),
    ).toBe(true);
  });
});

describe('CR-76: Past terms and subsequent dated service stay strictly separate', () => {
  it('verifies Morgan two spanning terms (2024-2027 trustee and Apr 2024-Mar 2028 fiscal) vs expired 2025 card', () => {
    const trustee = attachSubsequentDatedService({
      slug: 'oh-morgan-township-board-of-trustees-3',
      role: 'trustee',
      cardName: 'Alex Mercer-Vale',
      countyComparisonName: 'Alex Mercer Vale',
      printedStart: '2024-01-01',
      printedEnd: '2027-12-31',
      editionYear: 2024,
      readOn: '2026-12-30',
      appearances: [],
    });
    const fiscal = attachSubsequentDatedService({
      slug: 'oh-morgan-township-fiscal-officer-3',
      role: 'fiscal',
      cardName: 'Jordan Brooks',
      countyComparisonName: 'Jordan Brooks',
      printedStart: '2024-04-01',
      printedEnd: '2028-03-31',
      editionYear: 2024,
      readOn: '2026-12-30',
      appearances: [],
    });
    const expired = attachSubsequentDatedService({
      slug: 'oh-morgan-township-board-of-trustees-3',
      role: 'trustee',
      cardName: 'Taylor Ellis',
      printedStart: '2014-01-01',
      printedEnd: '2025-12-31',
      editionYear: 2024,
      readOn: '2026-12-30',
      appearances: [],
    });
    expect(trustee.status).toBe('term_spans_read');
    expect(fiscal.status).toBe('term_spans_read');
    expect(expired.status).toBe('expired_print');
    expect(expired.printedEnd).toBe('2025-12-31');
  });

  it('upgrades approved-host HTTP Geneva minutes links only, parses 12 roll comparisons with 2 full matches + 2 surname leads per edition, reads p5 fiscal credit separately, and excludes visitors', () => {
    expect(
      upgradeApprovedHttpMinutesUrl(
        'http://www.genevatownshipohio.gov/Minutes/07082026twpmin.pdf',
        'genevatownshipohio.gov',
        'July 8, 2026 Township Minutes',
      ),
    ).toBe('https://www.genevatownshipohio.gov/Minutes/07082026twpmin.pdf');
    expect(
      upgradeApprovedHttpMinutesUrl(
        'http://www.genevatownshipohio.gov/Minutes/07082026zoning.pdf',
        'genevatownshipohio.gov',
        'Zoning Minutes',
      ),
    ).toBeNull();
    expect(
      upgradeApprovedHttpMinutesUrl(
        'http://other-host.example/Minutes/07082026twpmin.pdf',
        'genevatownshipohio.gov',
      ),
    ).toBeNull();

    const julyRoll = parseGenevaTownshipMinutesRoll({
      meetingDate: '2026-07-08',
      sourceRef: 'g71',
      page1Lines: [
        'Geneva Township Regular Meeting',
        'Roll Call: Alex Mercer, Hayes, Foster',
        'Visitors: Visitor One, Visitor Two',
      ],
      laterPageLines: ['Prepared by Jordan Vale, Fiscal Officer'],
    });
    // Excludes visitors and separates p1 roll call from p5 Fiscal Officer credit.
    expect(julyRoll.some((a) => a.printedName.includes('Visitor'))).toBe(false);
    expect(julyRoll).toHaveLength(4);

    const augRoll = parseGenevaTownshipMinutesRoll({
      meetingDate: '2026-08-12',
      sourceRef: 'g81',
      page1Lines: ['Roll Call: Alex Mercer, Hayes, Foster, Jordan Vale', 'Visitors: Public Guest'],
    });
    const septRoll = parseGenevaTownshipMinutesRoll({
      meetingDate: '2026-09-09',
      sourceRef: 'g96',
      page1Lines: ['Roll Call: Alex Mercer, Hayes, Foster, Jordan Vale', 'Guests: Another Guest'],
    });

    const allRolls = [...julyRoll, ...augRoll, ...septRoll];
    const cards = [
      {
        slug: 'oh-geneva-trustees',
        role: 'trustee' as const,
        name: 'Alex Mercer',
        end: '2025-12-31',
      },
      {
        slug: 'oh-geneva-trustees',
        role: 'trustee' as const,
        name: 'Riley Hayes',
        end: '2025-12-31',
      },
      { slug: 'oh-geneva-trustees', role: 'trustee' as const, name: 'Quinn Foster', end: null },
      { slug: 'oh-geneva-fiscal', role: 'fiscal' as const, name: 'Jordan Vale', end: null },
    ];

    const results = cards.map((card) =>
      attachSubsequentDatedService({
        slug: card.slug,
        role: card.role,
        cardName: card.name,
        printedStart: null,
        printedEnd: card.end,
        editionYear: 2025,
        readOn: '2026-12-30',
        appearances: allRolls.filter((a) => {
          const last = (card.name.split(' ').at(-1) ?? '').toLowerCase();
          return last !== '' && a.printedName.toLowerCase().includes(last);
        }),
      }),
    );

    // 12 comparisons total: 2 full matches (Alex Mercer + Jordan Vale) and 2 surname leads (Hayes + Foster) per edition!
    expect(results.reduce((s, r) => s + r.comparisons.length, 0)).toBe(12);
    expect(results[0]).toMatchObject({
      status: 'expired_with_subsequent_service',
      printedEnd: '2025-12-31', // NEVER extended!
      inferredNewTerm: false,
      fullMatchCount: 3,
      latestFullServiceDate: '2026-09-09',
    });
    expect(results[1]).toMatchObject({
      status: 'surname_lead_only',
      printedEnd: '2025-12-31',
      fullMatchCount: 0,
      surnameLeadCount: 3,
    });
    expect(results[2]).toMatchObject({
      status: 'surname_lead_only',
      fullMatchCount: 0,
      surnameLeadCount: 3,
    });
    // Fiscal officer credit on July 8 has provesAttendance: false!
    expect(results[3]?.comparisons.find((c) => c.sourceRef === 'g71')?.provesAttendance).toBe(
      false,
    );
    expect(results[3]?.fullMatchCount).toBe(3);
  });

  it('preserves Vanlue 2025-12-31 expired mayor card while attaching three dated 2026 convening appearances without extending term', () => {
    const m1 = parseVanlueMayorMeetingHeader({
      meetingDate: '2026-03-23',
      sourceRef: 'v1',
      page1Lines: [
        'Village of Vanlue Regular Council',
        'Mayor Taylor Brooks called the meeting to order.',
      ],
    });
    const m2 = parseVanlueMayorMeetingHeader({
      meetingDate: '2026-04-27',
      sourceRef: 'v2',
      page1Lines: ['Mayor: Taylor Brooks'],
    });
    const m3 = parseVanlueMayorMeetingHeader({
      meetingDate: '2026-05-18',
      sourceRef: 'v3',
      page1Lines: ['Mayor Taylor Brooks presided over the session.'],
    });
    const vanlue = attachSubsequentDatedService({
      slug: 'oh-vanlue-village-mayor',
      role: 'mayor',
      cardName: 'Taylor Brooks',
      printedStart: null,
      printedEnd: '2025-12-31',
      editionYear: 2025,
      readOn: '2026-12-30',
      appearances: [m1, m2, m3].filter((m): m is NonNullable<typeof m> => m !== null),
    });
    expect(vanlue.status).toBe('expired_with_subsequent_service');
    expect(vanlue.printedEnd).toBe('2025-12-31');
    expect(vanlue.latestFullServiceDate).toBe('2026-05-18');
    expect(vanlue.inferredNewTerm).toBe(false);
    expect(vanlue.requiresTermRecheck).toBe(true);

    // Trumbull unresolved suffix stays held even if repeated on both pages.
    const trumbull = attachSubsequentDatedService({
      slug: 'oh-trumbull-township-board-of-trustees',
      role: 'trustee',
      cardName: 'Avery Parker, IIIx',
      printedStart: null,
      printedEnd: null,
      editionYear: 2026,
      readOn: '2026-12-30',
      appearances: [],
    });
    expect(trumbull.status).toBe('unresolved_suffix');
  });
});
