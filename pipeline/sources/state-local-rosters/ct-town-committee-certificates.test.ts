import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  CT_TOWN_COMMITTEE_CERTIFICATES,
  DARIEN_REPUBLICAN_COMMITTEE_URL,
  EAST_HAVEN_TOWN_COMMITTEES_URL,
  SOURCE_IDS,
  STAMFORD_DEMOCRATIC_COMMITTEE_URL,
  ctEndorsementPeriod,
  ctTownCommitteeCalendarRule,
  ctTownCommitteePrimaryDate,
  ctTownCommitteeTermStart,
  discoverCtCertificateLinks,
  parseCtEndorsementLines,
  parseCtEndorsementPdfItems,
  parseCtTownCommitteeRollHtml,
  readCtTownCommitteeCertificates,
  resolveCtTownCommitteeKey,
} from './ct-town-committee-certificates.ts';
import { rowCarriesContact } from './types.ts';
import type { PdfItem } from './va.ts';

function eastHavenIndexHtml(): string {
  return `<!doctype html><html><head><title>Town Committees (DTC &amp; RTC) | East Haven, CT</title></head><body>
    <a href="/DocumentCenter/View/831/Certification-of-Party-Endorsements-for-Democratic-Town-Committee-Members-2026-2028-182026-">
      Certification of Party Endorsements for Democratic Town Committee Members 2026-2028 1.8.2026
    </a>
    <a href="/DocumentCenter/View/832/Certification-of-Party-Endorsements-for-Republican-Town-Committee-Members-2026-2028-172026">
      Certification of Party Endorsements for Republican Town Committee Members 2026-2028 1.7.2026
    </a>
    <a href="/DocumentCenter/View/985/East-Haven-Democratic-Town-Committee-Delegate-Certifications">
      East Haven Democratic Town Committee Delegate Certifications
    </a>
    <a href="/DocumentCenter/View/957/RTC-Officer-Slate-2026-2028">
      RTC Officer Slate 2026-2028
    </a>
    <a href="https://evil.example.org/Certification-of-Party-Endorsements-for-Democratic-Town-Committee-2026-2028">
      Off-host endorsement
    </a>
  </body></html>`;
}

describe('ct-town-committee-certificates', () => {
  it('declares its source ID and enforces Conn. Gen. Stat. §§ 9-392 and 9-425 dates', () => {
    expect(SOURCE_IDS).toEqual(['ct-town-committee-certificates']);
    expect(CT_TOWN_COMMITTEE_CERTIFICATES.key).toBe('ct-town-committee-certificates');

    // 2026: first Tuesday in March is March 3; term starts first Monday after = March 9.
    expect(ctTownCommitteePrimaryDate(2026)).toBe('2026-03-03');
    expect(ctTownCommitteeTermStart(2026)).toBe('2026-03-09');
    // 2028: first Tuesday in March is March 7; term starts March 13.
    expect(ctTownCommitteePrimaryDate(2028)).toBe('2028-03-07');
    expect(ctTownCommitteeTermStart(2028)).toBe('2028-03-13');

    // Before primary/term start (January/February 2026): must NOT seat yet.
    expect(ctEndorsementPeriod('2026-01-15', 2026)).toBe(false);
    expect(ctEndorsementPeriod('2026-03-08', 2026)).toBe(false);
    // Active statutory term: 2026-03-09 through 2028-03-12.
    expect(ctEndorsementPeriod('2026-03-09', 2026)).toBe(true);
    expect(ctEndorsementPeriod('2026-12-27', 2026)).toBe(true);
    expect(ctEndorsementPeriod('2028-03-12', 2026)).toBe(true);
    // Expired once the next cycle's statutory start arrives.
    expect(ctEndorsementPeriod('2028-03-13', 2026)).toBe(false);
  });

  it('discovers only on-host Democratic and Republican endorsement links for the active cycle', () => {
    const links = discoverCtCertificateLinks(eastHavenIndexHtml(), {
      indexUrl: EAST_HAVEN_TOWN_COMMITTEES_URL,
      allowedHost: 'www.easthaven-ct.gov',
      cycleYear: 2026,
    });
    expect(links.map((l) => [l.party, l.url])).toEqual([
      [
        'democratic',
        'https://www.easthaven-ct.gov/DocumentCenter/View/831/Certification-of-Party-Endorsements-for-Democratic-Town-Committee-Members-2026-2028-182026-',
      ],
      [
        'republican',
        'https://www.easthaven-ct.gov/DocumentCenter/View/832/Certification-of-Party-Endorsements-for-Republican-Town-Committee-Members-2026-2028-172026',
      ],
    ]);
  });

  it('crops residential addresses, private phones, and emails and keeps only office, district, and name', () => {
    const lines = [
      'STATE OF CONNECTICUT',
      'CERTIFICATION OF PARTY ENDORSEMENT',
      'Office\tDistrict\tCandidate Name\tResidence Address\tPhone\tEmail',
      'Town Committee Member\tDistrict 1\tAlice Example\t142 Maple Street, East Haven, CT 06512\t203-555-0101\talice@example.org',
      'Town Committee Member\tDistrict 1\tMary Ward\t88 Cedar Avenue, East Haven, CT 06512\t(203) 555-0102\tmward@example.org',
      'Town Committee Member\tDistrict 2\tRobert Sample Jr.\t19 Oak Lane, East Haven, CT 06512\t203.555.0103\trsample@example.org',
      'Town Committee Member\tDistrict 2\tVacant\t—',
      'District 3',
      'Carol Tester 500 Main St East Haven CT 06512 203-555-0199 carol@example.org',
      'David Mock   77 Harbor Rd, East Haven, CT 06512',
    ];

    const parsed = parseCtEndorsementLines(lines, {
      town: 'East Haven',
      party: 'republican',
      cycleYear: 2026,
      marchPrimaryHeld: false,
      sourceUrl:
        'https://www.easthaven-ct.gov/DocumentCenter/View/832/Certification-of-Party-Endorsements-for-Republican-Town-Committee-Members-2026-2028-172026',
      readOn: '2026-12-27',
    });

    expect(parsed).not.toBeNull();
    if (parsed === null) return;
    expect(parsed.droppedContact).toBe(0);
    expect(parsed.rows.map((r) => [r.unit.name, r.seat, r.holder?.full, r.party])).toEqual([
      ['East Haven Republican Town Committee', 'District 1', 'Alice Example', 'republican'],
      ['East Haven Republican Town Committee', 'District 1', 'Mary Ward', 'republican'],
      ['East Haven Republican Town Committee', 'District 2', 'Robert Sample Jr.', 'republican'],
      ['East Haven Republican Town Committee', 'District 3', 'Carol Tester', 'republican'],
      ['East Haven Republican Town Committee', 'District 3', 'David Mock', 'republican'],
    ]);

    for (const row of parsed.rows) {
      expect(rowCarriesContact(row)).toBe(false);
      expect(row.termStart).toBe('2026-03-09');
      expect(row.termEnd).toBe('2028-03-13');
      expect(row.quote).not.toMatch(/Maple|Cedar|Oak|Main St|Harbor|555-|@|06512/iu);
    }
  });

  it('refuses to place endorsed candidates when a March primary was held (Conn. Gen. Stat. § 9-417)', () => {
    const lines = ['Town Committee Member\tDistrict 1\tAlice Example\t142 Maple Street'];
    expect(
      parseCtEndorsementLines(lines, {
        town: 'East Haven',
        party: 'democratic',
        cycleYear: 2026,
        marchPrimaryHeld: true,
        sourceUrl: EAST_HAVEN_TOWN_COMMITTEES_URL,
        readOn: '2026-12-27',
      }),
    ).toBeNull();
  });

  it('crops PDF text items strictly before the Residence Address column X coordinate', () => {
    const page: PdfItem[] = [
      { str: 'Office', x: 40, y: 720, width: 40 },
      { str: 'District', x: 150, y: 720, width: 40 },
      { str: 'Candidate Name', x: 220, y: 720, width: 80 },
      { str: 'Residence Address', x: 360, y: 720, width: 90 },
      { str: 'Phone', x: 500, y: 720, width: 40 },

      { str: 'Town Committee Member', x: 40, y: 700, width: 100 },
      { str: 'District 4', x: 150, y: 700, width: 50 },
      { str: 'Elena Fixture', x: 220, y: 700, width: 70 },
      { str: '22 Pine Drive, East Haven, CT 06512', x: 360, y: 700, width: 120 },
      { str: '203-555-0188', x: 500, y: 700, width: 60 },

      { str: 'Town Committee Member', x: 40, y: 685, width: 100 },
      { str: 'District 5', x: 150, y: 685, width: 50 },
      { str: 'Frank Demo', x: 220, y: 685, width: 70 },
      { str: '91 Birch Rd, East Haven, CT 06512', x: 360, y: 685, width: 120 },
      { str: 'frank@example.org', x: 500, y: 685, width: 80 },
    ];

    const parsed = parseCtEndorsementPdfItems([page], {
      town: 'East Haven',
      party: 'democratic',
      cycleYear: 2026,
      marchPrimaryHeld: false,
      sourceUrl: EAST_HAVEN_TOWN_COMMITTEES_URL,
      readOn: '2026-12-27',
    });

    expect(parsed).not.toBeNull();
    if (parsed === null) return;
    expect(parsed.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['District 4', 'Elena Fixture'],
      ['District 5', 'Frank Demo'],
    ]);
    expect(parsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
  });

  it('reads East Haven clerk page and cropped OCR fallback via transient streaming without writing raw PDFs to storage', async () => {
    const html = eastHavenIndexHtml();
    const fakePdf = new TextEncoder().encode('%PDF-1.4\n%scanned-with-private-addresses\n');
    const seenCrops: unknown[] = [];
    const streamCalls: { readonly url: string; readonly transientStream: boolean | undefined }[] =
      [];
    let fetchCalls = 0;
    const bucket = createMemoryBucket();

    const mockCtx = {
      today: '2026-12-27',
      bucket,
      fetcher: {
        fetch: () => {
          fetchCalls += 1;
          throw new Error('fetch() must never be called for scanned certificates with PII');
        },
        stream: async (
          req: { url: string; transientStream?: boolean },
          sink: (body: AsyncIterable<Uint8Array>) => Promise<'done' | 'abort'>,
        ) => {
          streamCalls.push({ url: req.url, transientStream: req.transientStream });
          const payload =
            req.url === EAST_HAVEN_TOWN_COMMITTEES_URL ? new TextEncoder().encode(html) : fakePdf;
          const chunks: AsyncIterable<Uint8Array> = {
            [Symbol.asyncIterator]() {
              let done = false;
              return {
                next: () => {
                  if (done) return Promise.resolve({ done: true, value: undefined });
                  done = true;
                  return Promise.resolve({ done: false, value: payload });
                },
              };
            },
          };
          await sink(chunks);
          return {
            kind: 'streamed' as const,
            status: 200,
            finalUrl: req.url,
            aborted: false,
            bytes: payload.byteLength,
            headers: new Headers(),
          };
        },
      },
    } as unknown as RunContext;

    const result = await readCtTownCommitteeCertificates(mockCtx, {
      configs: [
        {
          town: 'East Haven',
          indexUrl: EAST_HAVEN_TOWN_COMMITTEES_URL,
          allowedHost: 'www.easthaven-ct.gov',
          cycleYear: 2026,
          marchPrimaryHeld: {
            democratic: false,
            republican: true, // Republican primary held -> must be skipped!
          },
          scanCrop: {
            democratic: { leftFraction: 0, rightFraction: 0.62 },
          },
        },
      ],
      ocrPdf: (_bytes, crop) => {
        seenCrops.push(crop);
        return Promise.resolve([
          'District 1',
          'Town Committee Member\tGrace Alpha\t10 Main St',
          'Town Committee Member\tHenry Beta\t12 Main St',
        ]);
      },
    });

    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    // Privacy check: zero cached fetches, every stream uses transientStream: true, zero bucket writes.
    expect(fetchCalls).toBe(0);
    expect(streamCalls).toHaveLength(2);
    expect(streamCalls.every((c) => c.transientStream === true)).toBe(true);
    const storedKeys: string[] = [];
    for await (const obj of bucket.list('')) storedKeys.push(obj.key);
    expect(storedKeys).toEqual([]);
    expect(seenCrops).toEqual([{ leftFraction: 0, rightFraction: 0.62 }]);
    expect(result.rows.map((r) => [r.unit.name, r.seat, r.holder?.full, r.party])).toEqual([
      ['East Haven Democratic Town Committee', 'District 1', 'Grace Alpha', 'democratic'],
      ['East Haven Democratic Town Committee', 'District 1', 'Henry Beta', 'democratic'],
    ]);
  });

  it('returns not_found outside the active statutory term window', async () => {
    const mockCtx = { today: '2026-02-01' } as unknown as RunContext;
    const res = await readCtTownCommitteeCertificates(mockCtx);
    expect(res.kind).toBe('not_found');
  });

  it('resolves town-before-party committee keys under planning regions without duplicating planning regions as committees', () => {
    const stamford = resolveCtTownCommitteeKey({
      townName: 'Stamford',
      party: 'democratic',
      subdivisionOrAtLarge: 'District 2',
      cycle: '2026-28',
    });
    expect(stamford.ok).toBe(true);
    if (!stamford.ok) return;
    expect(stamford.townKey).toBe('census:225767');
    expect(stamford.planningRegionKey).toBe('tiger:county:09190');
    expect(stamford.planningRegionContainerOnly).toBe(true);
    expect(stamford.committeeKey).toBe('census:225767|democratic|district-2|2026-28');
    expect(stamford.partyInventoryOnly).toBe(true);

    const darien = resolveCtTownCommitteeKey({
      townKey: 'census:161455',
      party: 'republican',
      subdivisionOrAtLarge: null,
      cycle: '2026-28',
    });
    expect(darien.ok).toBe(true);
    if (!darien.ok) return;
    expect(darien.planningRegionKey).toBe('tiger:county:09190');
    expect(darien.committeeKey).toBe('census:161455|republican|at-large|2026-28');

    // Never allow adding the planning region container itself as a committee.
    const planningRegionRejected = resolveCtTownCommitteeKey({
      townKey: 'tiger:county:09190',
      party: 'democratic',
      subdivisionOrAtLarge: 'At-Large',
      cycle: '2026-28',
    });
    expect(planningRegionRejected.ok).toBe(false);
    if (planningRegionRejected.ok) return;
    expect(planningRegionRejected.reason).toBe('planning_region_container_only');
  });

  it('parses Stamford Democratic Committee roll strictly before Alternates, preserving blank District 2 as held unresolved', () => {
    const html = `<!doctype html><html><body>
      <h1>Stamford Democratic City Committee 2026-28</h1>
      <h2>District 1</h2>
      <ul>
        <li>Alice Rivera</li>
        <li>Devon Carter</li>
      </ul>
      <h2>District 2</h2>
      <ul>
        <li>Jordan Patel</li>
        <li>&nbsp;</li>
      </ul>
      <h2>District 3</h2>
      <ul>
        <li>Morgan Ellis</li>
        <li>Taylor Brooks</li>
      </ul>
      <h2>Alternates</h2>
      <ul>
        <li>Casey Quinn</li>
        <li>Riley Morgan</li>
      </ul>
    </body></html>`;

    const parsed = parseCtTownCommitteeRollHtml(html, {
      townKey: 'census:225767',
      townName: 'Stamford',
      planningRegionKey: 'tiger:county:09190',
      party: 'democratic',
      cycle: '2026-28',
      scope: 'district',
      sourceUrl: STAMFORD_DEMOCRATIC_COMMITTEE_URL,
      readOn: '2026-12-30',
    });

    expect(parsed.partyInventoryOnly).toBe(true);
    expect(parsed.canInferCivicAffiliation).toBe(false);
    expect(parsed.canLabelMunicipalOfficeholder).toBe(false);
    expect(parsed.namedEntries.map((e) => [e.district, e.holder?.full])).toEqual([
      ['District 1', 'Alice Rivera'],
      ['District 1', 'Devon Carter'],
      ['District 2', 'Jordan Patel'],
      ['District 3', 'Morgan Ellis'],
      ['District 3', 'Taylor Brooks'],
    ]);
    // Blank District 2 slot is preserved as held unresolved, not dropped and not promoted to a person.
    expect(parsed.heldBlanks).toHaveLength(1);
    expect(parsed.heldBlanks[0]?.district).toBe('District 2');
    expect(parsed.heldBlanks[0]?.heldBlank).toBe(true);
    expect(parsed.heldBlanks[0]?.holder).toBeNull();
    expect(parsed.heldBlanks[0]?.status).toBe('held_unresolved');
    // Alternates heading stops primary intake and excludes alternate names.
    expect(parsed.excludedAlternates).toBe(2);
    expect(parsed.rows.map((r) => r.holder?.full)).not.toContain('Casey Quinn');
    expect(parsed.rows.map((r) => r.holder?.full)).not.toContain('Riley Morgan');
  });

  it('parses Darien Republican town-level roll and deduplicates repeated officer panels', () => {
    const html = `<!doctype html><html><body>
      <h1>Darien Republican Town Committee</h1>
      <h2>Executive Officers</h2>
      <ul>
        <li>Chair: Alice Rivera</li>
        <li>Vice Chair: Devon Carter</li>
        <li>Treasurer: Jordan Patel</li>
      </ul>
      <h2>Town Committee Members</h2>
      <ul>
        <li>Alice Rivera</li>
        <li>Devon Carter</li>
        <li>Jordan Patel</li>
        <li>Morgan Ellis</li>
        <li>Taylor Brooks</li>
        <li>Casey Quinn</li>
      </ul>
    </body></html>`;

    const parsed = parseCtTownCommitteeRollHtml(html, {
      townKey: 'census:161455',
      townName: 'Darien',
      party: 'republican',
      cycle: '2026-28',
      scope: 'at_large',
      sourceUrl: DARIEN_REPUBLICAN_COMMITTEE_URL,
      readOn: '2026-12-30',
    });

    expect(parsed.namedEntries).toHaveLength(6);
    expect(parsed.deduplicatedOfficers).toBe(3);
    expect(parsed.entries.every((e) => e.district === 'At-Large')).toBe(true);
    expect(parsed.partyInventoryOnly).toBe(true);
    expect(parsed.rows).toHaveLength(6);
  });

  it('branches Conn. Gen. Stat. §§ 9-392 and 9-417(b) large-town calendar rules with provisional March 7, 2028 watch', () => {
    const provisionalLargeTown = ctTownCommitteeCalendarRule({
      cycleYear: 2028,
      isLargeTown: true,
      certificateCollected: false,
      partyRulesVerified: false,
    });
    expect(provisionalLargeTown.primaryDate).toBe('2028-03-07');
    expect(provisionalLargeTown.primaryWatchProvisional).toBe(true);
    expect(provisionalLargeTown.section9417Branch).toBe('large_town_9_417_b');
    expect(provisionalLargeTown.primaryOutcome).toBe('hold_pending_rules_and_certificate');
    expect(provisionalLargeTown.statutoryFirstMondayStart).toBe('2028-03-13');
    expect(provisionalLargeTown.termStartProvisional).toBe(true);
    expect(provisionalLargeTown.pollingCadence).toEqual({
      routine: 'weekly',
      organization: 'daily',
      filingOpen: 'hourly',
    });

    const verifiedStandardTown = ctTownCommitteeCalendarRule({
      cycleYear: 2028,
      isLargeTown: false,
      certificateCollected: true,
      partyRulesVerified: true,
      partyRulesStartDate: '2028-03-20',
      opposingPetitionPercent: 10,
    });
    expect(verifiedStandardTown.section9417Branch).toBe('standard_9_417_a');
    expect(verifiedStandardTown.primaryOutcome).toBe('unopposed_elected');
    expect(verifiedStandardTown.termStartProvisional).toBe(false);
    expect(verifiedStandardTown.effectiveTermStart).toBe('2028-03-20');
  });
});
