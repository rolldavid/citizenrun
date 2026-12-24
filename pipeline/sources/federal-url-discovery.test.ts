import { looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { scriptedRun } from './dataset.fixtures.ts';
import {
  EPA_SDWIS_LOCAL_BASE_URL,
  SAM_ENTITIES_API_URL,
  assertCandidatesClean,
  corroborateSiteIdentity,
  domainUrlFromEmail,
  epaSdwisLocalUrl,
  extractFacDomainLeads,
  fetchEpaSdwisLocalSystems,
  fetchSamLocalEntities,
  matchFederalUrlCandidates,
  parseEpaSdwisResponse,
  parseSamEntitiesResponse,
  samEntitiesUrl,
  type FederalDiscoveryUnit,
} from './federal-url-discovery.ts';

describe('Federal dead-URL & unlisted-unit discovery engine', () => {
  it('parses SAM.gov v3 local governments, drops all POCs/street PII, and builds ephemeral site-identity matchers', () => {
    const url = samEntitiesUrl({ state: 'mo', page: 0, size: 50 });
    expect(url.startsWith(`${SAM_ENTITIES_API_URL}?`)).toBe(true);
    expect(url).toContain('physicalAddressProvinceOrStateCode=MO');

    const samJson = {
      totalRecords: 2,
      entityData: [
        {
          entityRegistration: {
            ueiSAM: 'ABCD1234EFGH',
            legalBusinessName: 'TOWNSHIP OF CEDAR CREEK',
            registrationStatus: 'Active',
          },
          coreData: {
            entityInformation: { entityURL: 'http://cedarcreektwp.gov' },
            physicalAddress: {
              addressLine1: '415 N. Main St',
              city: 'Ashland',
              stateOrProvinceCode: 'MO',
              zipCode: '65010-1234',
            },
            businessTypes: {
              businessTypeList: [{ businessTypeCode: 'C7', businessTypeDesc: 'Township' }],
            },
          },
          pointsOfContact: {
            governmentBusinessPOC: {
              firstName: 'Private',
              lastName: 'Contact',
              email: 'private.poc@cedarcreektwp.gov',
              usPhone: '573-555-0111',
            },
          },
        },
        {
          // Commercial private vendor — must be excluded!
          entityRegistration: {
            ueiSAM: 'PRIV99990000',
            legalBusinessName: 'ACME PAVING LLC',
            registrationStatus: 'Active',
          },
          coreData: {
            entityInformation: { entityURL: 'https://acmepaving.example.test' },
            physicalAddress: { city: 'Ashland', stateOrProvinceCode: 'MO', zipCode: '65010' },
            businessTypes: {
              businessTypeList: [
                { businessTypeCode: '2X', businessTypeDesc: 'For Profit Organization' },
              ],
            },
          },
        },
      ],
    };

    const leads = parseSamEntitiesResponse(samJson);
    expect(leads).toHaveLength(1);
    const lead = leads[0];
    expect(lead).toBeDefined();
    if (lead === undefined) return;
    expect(lead.source).toBe('sam_gov');
    expect(lead.candidateUrl).toBe('https://cedarcreektwp.gov/');
    expect(lead.seatingAllowed).toBe(false);

    // Zero POC or raw street address serialized anywhere on the lead object.
    const serialized = JSON.stringify(lead);
    expect(serialized).not.toContain('Private');
    expect(serialized).not.toContain('private.poc');
    expect(serialized).not.toContain('573-555');
    expect(serialized).not.toContain('415 N. Main');

    // Ephemeral in-memory matcher still corroborates a genuine homepage with matching postal address!
    const goodHtml = `
      <html>
        <head><title>Township of Cedar Creek — Official Site</title></head>
        <body><h1>Cedar Creek Township</h1><p>Town Hall: 415 N Main Street, Ashland, MO 65010</p></body>
      </html>
    `;
    const check = corroborateSiteIdentity(goodHtml, 'Cedar Creek Township', lead.inMemoryIdentity, {
      requirePostalMatch: true,
    });
    expect(check.confirmed).toBe(true);
    expect(check.nameMatched).toBe(true);
    expect(check.postalCorroborated).toBe(true);
    expect(check.cityStateMatched).toBe(true);
    expect(check.zipMatched).toBe(true);
    expect(check.addressMatched).toBe(true);

    // Hijacked/parked pages are rejected even if the domain matched.
    const parkedHtml =
      '<html><head><title>cedarcreektwp.gov</title></head><body>This domain is for sale on HugeDomains.com</body></html>';
    const parkedCheck = corroborateSiteIdentity(
      parkedHtml,
      'Cedar Creek Township',
      lead.inMemoryIdentity,
    );
    expect(parkedCheck.confirmed).toBe(false);
    expect(parkedCheck.suspicious).toBe(true);
  });

  it('parses EPA SDWIS local water systems (OWNER_TYPE_CODE=L), extracts institutional domains, and drops all POC/PII fields', () => {
    expect(epaSdwisLocalUrl({ state: 'MO', startRow: 0, endRow: 999 })).toBe(
      `${EPA_SDWIS_LOCAL_BASE_URL}/STATE_CODE/MO/ROWS/0:999/JSON`,
    );

    const sdwisJson = [
      {
        PWSID: 'MO3024001',
        PWS_NAME: 'PUBLIC WATER SUPPLY DISTRICT NO. 4',
        OWNER_TYPE_CODE: 'L',
        PWS_ACTIVITY_CODE: 'A',
        STATE_CODE: 'MO',
        CITY_NAME: 'Columbia',
        ZIP_CODE: '65201',
        COUNTIES_SERVED: 'Boone',
        EMAIL_ADDR: 'operator@boonepwsd4.org',
        ADMIN_NAME: 'John Operator',
        PHONE_NUMBER: '573-555-0177',
        ADDRESS_LINE1: '99 Water Tower Rd',
      },
      {
        // Free webmail domain — must NOT emit gmail.com!
        PWSID: 'MO3024002',
        PWS_NAME: 'RURAL WATER DISTRICT NO. 9',
        OWNER_TYPE_CODE: 'L',
        PWS_ACTIVITY_CODE: 'A',
        STATE_CODE: 'MO',
        EMAIL_ADDR: 'ruralwater9@gmail.com',
      },
      {
        // Private owner (OWNER_TYPE_CODE = P) — must be excluded!
        PWSID: 'MO3024003',
        PWS_NAME: 'PRIVATE WATER CORP',
        OWNER_TYPE_CODE: 'P',
        PWS_ACTIVITY_CODE: 'A',
        STATE_CODE: 'MO',
        ORG_WEB_URL: 'https://privatewater.example.test',
      },
    ];

    const leads = parseEpaSdwisResponse(sdwisJson);
    expect(leads).toHaveLength(1);
    expect(leads[0]?.candidateUrl).toBe('https://boonepwsd4.org/');
    expect(leads[0]?.seatingAllowed).toBe(false);

    const dump = JSON.stringify(leads);
    expect(dump).not.toContain('operator@');
    expect(dump).not.toContain('John Operator');
    expect(dump).not.toContain('573-555');
    expect(dump).not.toContain('99 Water Tower');

    expect(domainUrlFromEmail('clerk@townofpine.gov')).toBe('https://townofpine.gov/');
    expect(domainUrlFromEmail('clerk@gmail.com')).toBeNull();
    expect(domainUrlFromEmail('partner@bakertilly.com', { rejectCpa: true })).toBeNull();
  });

  it('extracts FAC General CSV institutional domains while ignoring auditor_email and CPA/webmail domains', async () => {
    const csv = [
      'report_id,entity_type,auditee_name,auditee_state,auditee_city,auditee_email,auditor_email',
      '2026-06-GSAFAC-0001,Local,Village of Maplewood,OH,Maplewood,clerk@maplewoodoh.gov,partner@auditcpa.com',
      '2026-06-GSAFAC-0002,Local,Township of Pine,OH,Pine,trustee@bakertilly.com,partner@auditcpa.com',
      '2026-06-GSAFAC-0003,Local,Town of Birch,OH,Birch,clerk@yahoo.com,partner@birch-official.gov',
      '2026-06-GSAFAC-0004,Non-Profit,Local Charity,OH,Columbus,info@charity.org,partner@auditcpa.com',
    ].join('\n');

    const leads = await extractFacDomainLeads(csv);
    expect(leads).toHaveLength(1);
    expect(leads[0]?.entityName).toBe('Village of Maplewood');
    expect(leads[0]?.candidateUrl).toBe('https://maplewoodoh.gov/');
    expect(leads[0]?.seatingAllowed).toBe(false);
    expect(JSON.stringify(leads)).not.toContain('clerk@');
    expect(JSON.stringify(leads)).not.toContain('auditcpa.com');
  });

  it('outputs candidate URLs for BOTH unlisted units AND dead-listed Census units, skips known-dead hosts, and enforces non-seating & zero-PII', async () => {
    const units: readonly FederalDiscoveryUnit[] = [
      {
        pid6: '290001',
        name: 'Cedar Creek Township',
        state: 'MO',
        kind: 'township',
        county: 'Boone',
        listedWebsite: null,
        websiteStatus: 'unlisted',
      },
      {
        pid6: '290002',
        name: 'Public Water Supply District No. 4',
        state: 'MO',
        kind: 'special_district',
        county: 'Boone',
        listedWebsite: 'https://old-dead-pwsd4.org/',
        websiteStatus: 'dead',
      },
      {
        pid6: '290003',
        name: 'City of Liveville',
        state: 'MO',
        kind: 'city',
        county: 'Boone',
        listedWebsite: 'https://liveville.gov/',
        websiteStatus: 'live',
      },
    ];

    const samLeads = parseSamEntitiesResponse({
      entityData: [
        {
          entityRegistration: {
            ueiSAM: 'SAM1',
            legalBusinessName: 'Cedar Creek Township',
            registrationStatus: 'Active',
          },
          coreData: {
            entityInformation: { entityURL: 'https://cedarcreektwp.gov' },
            physicalAddress: { city: 'Ashland', stateOrProvinceCode: 'MO', zipCode: '65010' },
            businessTypes: {
              businessTypeList: [{ businessTypeCode: 'C7', businessTypeDesc: 'Township' }],
            },
          },
        },
        {
          // Points to the ALREADY DEAD URL for PWSD 4 — must be skipped!
          entityRegistration: {
            ueiSAM: 'SAM2',
            legalBusinessName: 'Public Water Supply District No. 4',
            registrationStatus: 'Active',
          },
          coreData: {
            entityInformation: { entityURL: 'https://old-dead-pwsd4.org/' },
            physicalAddress: { city: 'Columbia', stateOrProvinceCode: 'MO', zipCode: '65201' },
            businessTypes: {
              businessTypeList: [
                { businessTypeCode: '2A', businessTypeDesc: 'U.S. Local Government' },
              ],
            },
          },
        },
        {
          entityRegistration: {
            ueiSAM: 'SAM3',
            legalBusinessName: 'City of Liveville',
            registrationStatus: 'Active',
          },
          coreData: {
            entityInformation: { entityURL: 'https://liveville-new.gov/' },
            physicalAddress: { city: 'Liveville', stateOrProvinceCode: 'MO', zipCode: '65202' },
            businessTypes: {
              businessTypeList: [{ businessTypeCode: 'C6', businessTypeDesc: 'Municipality' }],
            },
          },
        },
      ],
    });

    const epaLeads = parseEpaSdwisResponse([
      {
        PWSID: 'MO3024001',
        PWS_NAME: 'Public Water Supply District No. 4',
        OWNER_TYPE_CODE: 'L',
        PWS_ACTIVITY_CODE: 'A',
        STATE_CODE: 'MO',
        COUNTIES_SERVED: 'Boone',
        ORG_WEB_URL: 'https://boonepwsd4.gov',
      },
    ]);

    const facLeads = await extractFacDomainLeads(
      [
        'report_id,entity_type,auditee_name,auditee_state,auditee_email',
        '2026-06-GSAFAC-1,Local,Cedar Creek Township,MO,treasurer@cedarcreektwp.gov',
        '2026-06-GSAFAC-2,Local,Public Water Supply District No. 4,MO,office@boonepwsd4.gov',
      ].join('\n'),
    );

    const candidates = matchFederalUrlCandidates(units, [...samLeads, ...epaLeads, ...facLeads]);

    expect(candidates).toHaveLength(2);
    // 1. Unlisted unit corroborated by SAM + FAC:
    expect(candidates[0]).toEqual({
      pid6: '290001',
      unitName: 'Cedar Creek Township',
      state: 'MO',
      unitKind: 'township',
      candidateUrl: 'https://cedarcreektwp.gov/',
      candidateHost: 'cedarcreektwp.gov',
      targetReason: 'unlisted_unit',
      previousDeadUrl: null,
      sources: ['sam_gov', 'fac_general'],
      sourceRecordIds: ['2026-06-GSAFAC-1', 'SAM1'],
      corroboratedByMultiSource: true,
      purpose: 'url_discovery_and_corroboration',
      seatingAllowed: false,
    });
    // 2. Dead-listed Census unit gets replacement URL from EPA + FAC (while SAM's known-dead host was skipped!):
    expect(candidates[1]).toEqual({
      pid6: '290002',
      unitName: 'Public Water Supply District No. 4',
      state: 'MO',
      unitKind: 'special_district',
      candidateUrl: 'https://boonepwsd4.gov/',
      candidateHost: 'boonepwsd4.gov',
      targetReason: 'dead_listed_unit',
      previousDeadUrl: 'https://old-dead-pwsd4.org/',
      sources: ['fac_general', 'epa_sdwis'],
      sourceRecordIds: ['2026-06-GSAFAC-2', 'MO3024001'],
      corroboratedByMultiSource: true,
      purpose: 'url_discovery_and_corroboration',
      seatingAllowed: false,
    });

    // Live-listed City of Liveville is not overwritten by default.
    expect(candidates.find((c) => c.pid6 === '290003')).toBeUndefined();
    expect(assertCandidatesClean(candidates)).toBe(true);
    expect(looksPersonal(JSON.stringify(candidates))).toBe(false);
  });

  it('fetches SAM and EPA SDWIS endpoints cleanly via RunContext', async () => {
    const { ctx } = scriptedRun((url) => {
      if (url.startsWith(SAM_ENTITIES_API_URL)) {
        return {
          kind: 'body',
          contentType: 'application/json',
          body: JSON.stringify({
            entityData: [
              {
                entityRegistration: {
                  ueiSAM: 'UEI001',
                  legalBusinessName: 'Town of Birch',
                  registrationStatus: 'Active',
                },
                coreData: {
                  entityInformation: { entityURL: 'https://townofbirch.gov' },
                  physicalAddress: { city: 'Birch', stateOrProvinceCode: 'NC', zipCode: '28712' },
                  businessTypes: {
                    businessTypeList: [
                      { businessTypeCode: 'C6', businessTypeDesc: 'Municipality' },
                    ],
                  },
                },
              },
            ],
          }),
        };
      }
      if (url.startsWith(EPA_SDWIS_LOCAL_BASE_URL)) {
        return {
          kind: 'body',
          contentType: 'application/json',
          body: JSON.stringify([
            {
              PWSID: 'NC0100100',
              PWS_NAME: 'BIRCH WATER DISTRICT',
              OWNER_TYPE_CODE: 'L',
              PWS_ACTIVITY_CODE: 'A',
              STATE_CODE: 'NC',
              ORG_WEB_URL: 'https://birchwater.gov',
            },
          ]),
        };
      }
      return undefined;
    });

    const sam = await fetchSamLocalEntities(ctx, { state: 'NC' });
    const epa = await fetchEpaSdwisLocalSystems(ctx, { state: 'NC' });
    expect(sam).toHaveLength(1);
    expect(epa).toHaveLength(1);
    expect(sam?.[0]?.candidateUrl).toBe('https://townofbirch.gov/');
    expect(epa?.[0]?.candidateUrl).toBe('https://birchwater.gov/');
  });
});
