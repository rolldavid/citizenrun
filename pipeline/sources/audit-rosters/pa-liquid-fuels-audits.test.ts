import { describe, expect, it } from 'vitest';
import {
  PA_LAST_MUNICIPAL_ELECTION_DATE,
  paAuditBodyKey,
  paLiquidFuelsAuditRows,
  parsePaAuditorSitemapIndex,
  parsePaLiquidFuelsAuditText,
  parsePaLiquidFuelsAuditUrl,
  reconcilePaAuditChairWithElection,
  requiresPaAuditCorroboration,
  selectNewestPaLiquidFuelsAudits,
} from './pa-liquid-fuels-audits.ts';

describe('pa-liquid-fuels-audits (PA Auditor General liquid-fuels audits)', () => {
  it('parses sitemap index, selects newest audit per body, and separates Howard Borough from Howard Township', () => {
    const indexXml = `<?xml version="1.0" encoding="UTF-8"?>
      <sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
        <sitemap><loc>https://www.paauditor.gov/audits-sitemap1.xml</loc></sitemap>
        <sitemap><loc>https://www.paauditor.gov/audits-sitemap2.xml</loc></sitemap>
        <sitemap><loc>https://www.paauditor.gov/page-sitemap.xml</loc></sitemap>
      </sitemapindex>`;
    expect(parsePaAuditorSitemapIndex(indexXml)).toEqual([
      'https://www.paauditor.gov/audits-sitemap1.xml',
      'https://www.paauditor.gov/audits-sitemap2.xml',
    ]);

    const childXml = `<?xml version="1.0" encoding="UTF-8"?>
      <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
        <url><loc>https://www.paauditor.gov/audits/borough-of-howard-centre-county-liquid-fuels-tax-fund-for-the-period-january-1-2022-to-december-31-2023/</loc></url>
        <url><loc>https://www.paauditor.gov/audits/borough-of-howard-centre-county-liquid-fuels-tax-fund-for-the-period-january-1-2024-to-december-31-2025/</loc></url>
        <url><loc>https://www.paauditor.gov/audits/township-of-howard-centre-county-liquid-fuels-tax-fund-for-the-period-january-1-2023-to-december-31-2024/</loc></url>
        <url><loc>https://www.paauditor.gov/audits/borough-of-howard-centre-county-police-pension-plan-2024/</loc></url>
      </urlset>`;

    const newest = selectNewestPaLiquidFuelsAudits([childXml], { minEndYear: 2023 });
    expect(newest).toHaveLength(2);

    const howardBorough = newest.find((e) => e.unitKind === 'borough');
    const howardTownship = newest.find((e) => e.unitKind === 'township');
    expect(howardBorough).toMatchObject({
      unitName: 'Howard Borough',
      unitKind: 'borough',
      county: 'Centre County',
      periodEndYear: 2025,
      periodEndDate: '2025-12-31',
      bodyKey: paAuditBodyKey('Centre County', 'borough', 'Howard'),
    });
    expect(howardTownship).toMatchObject({
      unitName: 'Howard Township',
      unitKind: 'township',
      county: 'Centre County',
      periodEndYear: 2024,
      periodEndDate: '2024-12-31',
      bodyKey: paAuditBodyKey('Centre County', 'township', 'Howard'),
    });
    expect(howardBorough?.bodyKey).not.toBe(howardTownship?.bodyKey);
  });

  it('extracts ONLY The Honorable Supervisor/Chair/President of Council after distribution marker, excludes Secretary/Treasurer/Manager/Solicitor, and strips contact PII', () => {
    const townshipPdfText = [
      'COMMONWEALTH OF PENNSYLVANIA',
      'Department of the Auditor General',
      'Township of Howard',
      'Centre County',
      'Liquid Fuels Tax Fund',
      'For the Period January 1, 2024 to December 31, 2024',
      'March 14, 2026',
      '',
      'The Honorable Pre Marker, Chairman of the Board of Supervisors',
      '',
      'This report was initially distributed to:',
      '',
      'The Honorable Alice Mercer',
      'Chairman of the Board of Supervisors',
      'Howard Township',
      '123 Example Street',
      'Howard, PA 16841',
      '(814) 555-0192',
      'clerk@example.test',
      '',
      'The Honorable Brian Patel, Supervisor',
      'P.O. Box 42, Example',
      '',
      'The Honorable Carla Gomez',
      'Secretary/Treasurer',
      'Howard Township',
      '',
      'The Honorable Devon Brooks',
      'Township Manager',
      '',
      'The Honorable Elena Sato, Solicitor',
      '',
      'The Honorable Frank Lin',
      'Secretary',
      '',
      'The Honorable Grace Okafor',
      'Treasurer',
      '',
      'This report is a matter of public record.',
    ].join('\n');

    const parsed = parsePaLiquidFuelsAuditText(townshipPdfText, {
      unitKind: 'township',
      fallbackAuditDate: '2024-12-31',
    });

    expect(parsed.auditDate).toBe('2026-03-14');
    expect(parsed.officials).toEqual([
      {
        name: 'Alice Mercer',
        officeTitle: 'Board of Supervisors',
        bodyName: 'Board of Supervisors',
        role: 'Chairman of the Board of Supervisors',
        auditDate: '2026-03-14',
        requiresElectionCorroboration: false,
      },
      {
        name: 'Brian Patel',
        officeTitle: 'Board of Supervisors',
        bodyName: 'Board of Supervisors',
        role: 'Supervisor',
        auditDate: '2026-03-14',
        requiresElectionCorroboration: false,
      },
    ]);
    expect(parsed.excludedRoles).toEqual([
      'Secretary/Treasurer',
      'Township Manager',
      'Solicitor',
      'Secretary',
      'Treasurer',
    ]);
    expect(parsed.droppedContactCount).toBeGreaterThan(0);

    const entry = parsePaLiquidFuelsAuditUrl(
      'https://www.paauditor.gov/audits/township-of-howard-centre-county-liquid-fuels-tax-fund-for-the-period-january-1-2024-to-december-31-2024/',
    );
    expect(entry).not.toBeNull();
    if (entry === null) throw new Error('expected parsed PA liquid-fuels audit entry');
    const built = paLiquidFuelsAuditRows(entry, parsed, '2026-12-30');
    expect(built.rows).toHaveLength(2);
    for (const row of built.rows) {
      expect(row.unit).toEqual({
        state: 'PA',
        name: 'Howard Township',
        kind: 'township',
        county: 'Centre County',
      });
      expect(row.asOf).toBe('2026-03-14');
      expect(row.quote).not.toMatch(/123 Example|16841|555-0192|@|P\.O\. Box/iu);
    }
  });

  it('extracts President of Council for boroughs and separates Howard Borough from Howard Township rows', () => {
    const boroughPdfText = [
      'Borough of Howard, Centre County',
      'Liquid Fuels Tax Fund',
      'June 10, 2024',
      'This report was initially distributed to:',
      'The Honorable Henry Alvarez',
      'President of Council',
      'Howard Borough',
      '100 Example Avenue, Howard, PA 16841',
      'The Honorable Iris Chen',
      'Borough Secretary',
    ].join('\n');

    const parsed = parsePaLiquidFuelsAuditText(boroughPdfText, {
      unitKind: 'borough',
      fallbackAuditDate: '2023-12-31',
    });
    expect(parsed.auditDate).toBe('2024-06-10');
    expect(parsed.officials).toEqual([
      {
        name: 'Henry Alvarez',
        officeTitle: 'Borough Council',
        bodyName: 'Borough Council',
        role: 'President of Council',
        auditDate: '2024-06-10',
        requiresElectionCorroboration: true,
      },
    ]);
    expect(parsed.excludedRoles).toEqual(['Borough Secretary']);

    const entry = parsePaLiquidFuelsAuditUrl(
      'https://www.paauditor.gov/audits/borough-of-howard-centre-county-liquid-fuels-tax-fund-for-the-period-january-1-2022-to-december-31-2023/',
    );
    if (entry === null) throw new Error('expected parsed PA borough audit entry');
    const built = paLiquidFuelsAuditRows(entry, parsed, '2026-12-30');
    expect(built.rows).toHaveLength(1);
    expect(built.rows[0]?.unit).toEqual({
      state: 'PA',
      name: 'Howard Borough',
      kind: 'borough',
      county: 'Centre County',
    });
    expect(built.rows[0]?.asOf).toBe('2024-06-10');
  });

  it('enforces audit-date corroboration so pre-Nov-2025 audits never override newer certified winners', () => {
    expect(PA_LAST_MUNICIPAL_ELECTION_DATE).toBe('2025-11-04');
    expect(requiresPaAuditCorroboration('2024-06-10')).toBe(true);
    expect(requiresPaAuditCorroboration('2025-11-03')).toBe(true);
    expect(requiresPaAuditCorroboration('2025-11-04')).toBe(false);
    expect(requiresPaAuditCorroboration('2026-02-18')).toBe(false);

    // Pre-2025 audit yields when Nov 2025 certified election names a different winner.
    expect(
      reconcilePaAuditChairWithElection({
        auditHolder: 'Henry Alvarez',
        auditDate: '2024-06-10',
        certifiedElectionWinners: ['Jordan Kim', 'Morgan Reed'],
      }),
    ).toEqual({
      action: 'defer_to_certified_election',
      holder: 'Henry Alvarez',
      auditDate: '2024-06-10',
      reason: 'newer_certified_winner',
    });

    // Pre-2025 audit corroborated by Nov 2025 winner seats cleanly.
    expect(
      reconcilePaAuditChairWithElection({
        auditHolder: 'Henry Alvarez',
        auditDate: '2024-06-10',
        certifiedElectionWinners: ['Henry Alvarez', 'Morgan Reed'],
      }),
    ).toEqual({
      action: 'seat_from_audit',
      holder: 'Henry Alvarez',
      auditDate: '2024-06-10',
      corroborated: true,
    });

    // Pre-2025 audit with no Nov 2025 certified winners yet is flagged as requiring corroboration.
    expect(
      reconcilePaAuditChairWithElection({
        auditHolder: 'Henry Alvarez',
        auditDate: '2024-06-10',
        certifiedElectionWinners: [],
      }),
    ).toEqual({
      action: 'defer_to_certified_election',
      holder: 'Henry Alvarez',
      auditDate: '2024-06-10',
      reason: 'pre_election_audit_requires_corroboration',
    });

    // Post-Nov-2025 audit seats directly without being blocked.
    expect(
      reconcilePaAuditChairWithElection({
        auditHolder: 'Alice Mercer',
        auditDate: '2026-03-14',
        certifiedElectionWinners: [],
      }),
    ).toEqual({
      action: 'seat_from_audit',
      holder: 'Alice Mercer',
      auditDate: '2026-03-14',
      corroborated: true,
    });
  });
});
