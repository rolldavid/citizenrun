import { describe, expect, it } from 'vitest';
import {
  PR_MUNICIPALITY_COUNT,
  detectPrSuccessionKeywords,
  parsePrCeepurMunicipalXml,
  parsePrMunicipalLegislatureRosterHtml,
  screenPrRosterAgainstOptions,
} from './pr-municipal-legislatures.ts';
import { rowCarriesContact } from './types.ts';

describe('Puerto Rico 78 municipal legislatures and Caguas/Guaynabo roster parsers', () => {
  it('parses CEEPR municipal XML once per option without doubling ES/EN fields or inferring legislative winners by vote rank', () => {
    const xml = `<?xml version="1.0" encoding="utf-8"?>
      <results>
        <date>Feb 11 2025 12:13PM</date>
        <group>
          <name>
            <description><es>Caguas</es><en>Caguas</en></description>
            <link><es>LEGISLADORES_MUNICIPALES_Caguas.xml</es></link>
          </name>
          <option>
            <ballotSortKey>01</ballotSortKey>
            <name><es>Sofía Morales Vega</es><en>Sofía Morales Vega</en></name>
            <peini><es>PPD</es></peini>
            <votes>18420</votes>
          </option>
          <option>
            <ballotSortKey>02</ballotSortKey>
            <name><es>Mateo Ríos Delgado</es><en>Mateo Ríos Delgado</en></name>
            <peini><es>PNP</es></peini>
            <votes>15310</votes>
          </option>
          <option>
            <ballotSortKey>02</ballotSortKey>
            <name><es>Duplicate Ballot Key</es><en>Duplicate Ballot Key</en></name>
            <peini><es>PNP</es></peini>
            <votes>100</votes>
          </option>
        </group>
        <group>
          <name>
            <description><es>Guaynabo</es><en>Guaynabo</en></description>
            <link><es>LEGISLADORES_MUNICIPALES_Guaynabo.xml</es></link>
          </name>
          <option>
            <ballotSortKey>01</ballotSortKey>
            <name><es>Camila Navarro Cruz</es><en>Camila Navarro Cruz</en></name>
            <peini><es>PNP</es></peini>
            <votes>19200</votes>
          </option>
        </group>
      </results>
    `;
    expect(PR_MUNICIPALITY_COUNT).toBe(78);
    const parsed = parsePrCeepurMunicipalXml(xml, {
      electionId: '2024-general',
      officeKind: 'legislador_municipal',
    });
    expect(parsed.publisherTime).toBe('Feb 11 2025 12:13PM');
    expect(parsed.groups).toHaveLength(2);
    expect(parsed.totalOptions).toBe(3);
    expect(parsed.duplicateBallotKeysRejected).toBe(1);
    expect(parsed.groups[0]?.winnerInferredFromVoteRank).toBe(false);
    expect(parsed.groups[0]?.options[0]?.publicName).toBe('Sofía Morales Vega');
    expect(parsed.groups[0]?.options[0]?.optionKey).toBe(
      '2024-general|legislador_municipal|Caguas|01',
    );
  });

  it('parses Caguas and Guaynabo rosters stopping before staff, preserving accents/vacancy markers, and stripping all personal contacts', () => {
    const guaynaboHtml = `
      <html><body>
        <h2>Legislatura Municipal de Guaynabo</h2>
        <div class="legislator-card">
          <span class="name">Hon. Camila Navarro Cruz</span>
          <span>Presidenta — 787-555-0142 camila@example.invalid Calle Luna 123</span>
        </div>
        <div class="legislator-card">Vacante</div>
        <div class="legislator-card">
          <span class="name">Andrés Ortiz-Salazar</span>
          <span>Legislador Municipal (787) 555-0199</span>
        </div>
        <h3>Personal Administrativo</h3>
        <div class="legislator-card">
          <span class="name">Elena Vargas Soto</span>
          <span>Secretaria de la Legislatura</span>
        </div>
      </body></html>
    `;
    const roster = parsePrMunicipalLegislatureRosterHtml(guaynaboHtml, {
      municipality: 'Guaynabo',
      sourceUrl: 'https://www.guaynabocity.gov.pr/legislatura-municipal/',
      readOn: '2026-12-29',
    });
    expect(roster.stoppedBeforeStaff).toBe(true);
    expect(roster.leadershipVacancyMarkers).toBe(1);
    expect(roster.rows).toHaveLength(2);
    expect(roster.rows.map((r) => [r.holder?.full, r.role])).toEqual([
      ['Camila Navarro Cruz', 'Presidenta'],
      ['Andrés Ortiz-Salazar', 'Legislador Municipal'],
    ]);
    for (const r of roster.rows) {
      expect(rowCarriesContact(r)).toBe(false);
      expect(r.quote).not.toMatch(/@|555-01/);
    }

    const options = [
      {
        optionKey: '2024-general|legislador_municipal|Guaynabo|01',
        electionId: '2024-general',
        officeKind: 'legislador_municipal' as const,
        municipality: 'Guaynabo',
        ballotSortKey: '01',
        partyLabel: 'PNP',
        votes: 19200,
        publicName: 'Camila Navarro Cruz',
      },
      {
        optionKey: '2024-general|legislador_municipal|Caguas|01',
        electionId: '2024-general',
        officeKind: 'legislador_municipal' as const,
        municipality: 'Caguas',
        ballotSortKey: '01',
        partyLabel: 'PPD',
        votes: 18420,
        publicName: 'Andrés Ortiz-Salazar',
      },
    ];
    // Crosswalk restricts strictly to same municipality: Guaynabo legislator matches Guaynabo only, not Caguas.
    const leads = screenPrRosterAgainstOptions(roster.rows, options);
    expect(leads).toEqual([
      {
        rosterName: 'Camila Navarro Cruz',
        municipality: 'Guaynabo',
        status: 'single_lead',
        matchedOptionKeys: ['2024-general|legislador_municipal|Guaynabo|01'],
        partyInheritedFromPredecessor: false,
      },
      {
        rosterName: 'Andrés Ortiz-Salazar',
        municipality: 'Guaynabo',
        status: 'unlinked',
        matchedOptionKeys: [],
        partyInheritedFromPredecessor: false,
      },
    ]);

    expect(
      detectPrSuccessionKeywords(
        'Resolución Núm. 12: Aceptación de renuncia, declaración de vacante, sustitución y juramentación en acta de organización.',
      ),
    ).toEqual(['acta de organización', 'juramentación', 'renuncia', 'sustitución', 'vacante']);
  });
});
