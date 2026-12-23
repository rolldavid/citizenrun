import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  auditFilingBasics,
  auditFundingDonors,
  auditOwnerSaves,
  auditTemplates,
  buildDailyPlan,
  renderDailyPlanMarkdown,
} from './daily-plan.ts';
import type { RegisteredAdapterRef } from './daily-plan.ts';

function writeTree(root: string, files: Record<string, string>): void {
  for (const [rel, content] of Object.entries(files)) {
    const full = join(root, rel);
    mkdirSync(join(full, '..'), { recursive: true });
    writeFileSync(full, content, 'utf8');
  }
}

describe('cross-lane 95% gap-closure planner', () => {
  it('audits all four lanes accurately on a synthetic repository tree and ranks by lift toward 95%', async () => {
    const root = mkdtempSync(join(tmpdir(), 'daily-plan-test-'));
    try {
      writeTree(root, {
        // State ZZ: high null density (3 of 6 filing-basics slots null -> 50% coverage),
        // plus comments/strings containing "fee: null" that must be ignored!
        'packages/rules/src/states/zz/counties.ts': `
          // Comment mentioning fee: null and signatures: null should not count.
          const NOTE = "whereToFile: null and form: null inside string";
          type Example = { fee: Computed<FeeRule> | null; signatures: SignatureRule | null };
          export const trackA = {
            fee: null,
            signatures: null,
            whereToFile: computed('County Clerk', CITE),
            closesTime: null,
          };
          export const trackB = {
            fee: computed({ kind: 'none' }, CITE),
            signatures: computed({ kind: 'fixed', count: 50 }, CITE),
            whereToFile: null,
          };
        `,
        // Test file must be ignored completely.
        'packages/rules/src/states/zz/counties.test.ts': `
          export const fake = { fee: null, signatures: null, whereToFile: null, form: null };
        `,
        // State YY: flat single-file rules with 100% coverage (0 nulls).
        'packages/rules/src/states/yy.ts': `
          export const track = {
            fee: computed({ kind: 'fixed', cents: 1000 }, CITE),
            signatures: computed({ kind: 'none' }, CITE),
            whereToFile: computed('Secretary of State', CITE),
          };
        `,

        // Folder template ZZ: 4 offices across government_types + statewide + legislature.
        // 2 missing powers, 1 missing pay (local: true and county_pay count as filled).
        'data/templates/zz/state.yaml': `
schema_version: 1
state: 'ZZ'
legislature:
  - office_type: 'state-senate'
    powers:
      - power: 'state-budget'
    pay:
      kind: 'salary'
      amount_cents: 5000000
      period: 'year'
`,
        'data/templates/zz/counties.yaml': `
government_types:
  - key: 'county'
    offices:
      - key: 'county-board'
        powers: []
        pay: null
        pay_range: null
        placeholder: true
      - key: 'sheriff'
        powers:
          - power: 'law-enforcement'
        pay:
          rule: 'county_pay'
        pay_range: null
statewide:
  - key: 'treasurer'
    powers: []
    pay:
      local: true
    pay_range: null
`,
        // Flat template YY: 100% covered.
        'data/templates/yy.yaml': `
schema_version: 1
state: 'YY'
government_types:
  - key: 'city'
    offices:
      - key: 'mayor'
        powers:
          - power: 'executive-veto'
        pay:
          local: true
        pay_range: null
`,

        // Funding donors: ZZ live reviewed, YY draft unreviewed, XX missing (has report-dates).
        'data/funding/states/ZZ/donors.yaml': `
state: ZZ
reviewed_on: 2026-12-20
donors:
  - key: state:ZZ:acme
    name: Acme Corp
    spellings: [Acme Corp]
    decided_on: 2026-12-20
`,
        'data/funding/states/YY/donors.yaml': `
state: YY
reviewed_on: null
donors:
  - key: state:YY:beta
    name: Beta LLC
    spellings: [Beta LLC]
    decided_on: 2026-12-21
`,
        'data/funding/states/XX/report-dates.yaml': `
state: XX
dates: []
`,

        // Owner saves: 1 P0 open (dataset+consumer), 1 P1 open (form), 1 P2 open (none), 1 closed.
        'data/owner-saves.yaml': `
- id: zz-dataset-live
  state: ZZ
  title: ZZ dataset
  url: https://sos.zz.gov/data
  folder: zz
  save_as: zz.csv
  also_named: []
  name_pattern: null
  seed:
    kind: dataset
    dataset: zz-rosters
    edition: '2026'
  consumer:
    workflow: pipeline-local.yml
    job: local
  closed: false
- id: yy-form-open
  state: YY
  title: YY form
  url: https://sos.yy.gov/form.pdf
  folder: yy
  save_as: yy.pdf
  also_named: []
  name_pattern: null
  seed:
    kind: form
    state: YY
  consumer: null
  closed: false
- id: xx-ref-open
  state: XX
  title: XX reference
  url: https://sos.xx.gov/terms
  folder: xx
  save_as: xx.pdf
  also_named: []
  name_pattern: null
  seed:
    kind: none
  consumer: null
  closed: false
- id: zz-closed-item
  state: ZZ
  title: ZZ done
  url: https://sos.zz.gov/done
  folder: zz
  save_as: done.pdf
  also_named: []
  name_pattern: null
  seed:
    kind: none
  consumer: null
  closed: true
`,
      });

      const adapters: RegisteredAdapterRef[] = [
        { id: 'zz-sos', state: 'ZZ' },
        { id: 'yy-ethics', state: 'YY' },
        { id: 'xx-cf', state: 'XX' },
      ];

      const fb = await auditFilingBasics(root);
      expect(fb.statesScanned).toBe(2);
      expect(fb.totalSlots).toBe(9);
      expect(fb.nullSlots).toBe(3);
      const zzFb = fb.byState.find((s) => s.state === 'ZZ');
      expect(zzFb?.feeNull).toBe(1);
      expect(zzFb?.signaturesNull).toBe(1);
      expect(zzFb?.whereToFileNull).toBe(1);
      expect(zzFb?.formNull).toBe(0);
      expect(zzFb?.closesTimeNull).toBe(1);
      expect(zzFb?.coverageRatio).toBe(0.5);

      const tmpl = await auditTemplates(root);
      expect(tmpl.statesScanned).toBe(2);
      expect(tmpl.totalOffices).toBe(5);
      expect(tmpl.missingPowers).toBe(2);
      expect(tmpl.missingPay).toBe(1);
      expect(tmpl.statesWithOpenPowersGap).toEqual(['ZZ']);
      expect(tmpl.statesWithOpenPayGap).toEqual(['ZZ']);

      const donors = await auditFundingDonors(root, adapters);
      expect(donors.registeredAdapters).toBe(3);
      expect(donors.liveReviewed).toBe(1);
      expect(donors.draftUnreviewed).toBe(1);
      expect(donors.missingDonorTable).toBe(1);

      const saves = await auditOwnerSaves(root);
      expect(saves.total).toBe(4);
      expect(saves.open).toBe(3);
      expect(saves.closed).toBe(1);
      expect(saves.byCategory.find((c) => c.category === 'dataset_with_consumer')?.priority).toBe(
        'P0',
      );

      const plan = await buildDailyPlan({ repoRoot: root, registeredAdapters: adapters });
      const planAgain = await buildDailyPlan({ repoRoot: root, registeredAdapters: adapters });
      expect(planAgain).toEqual(plan);
      expect(plan.laneSummaries).toHaveLength(5);
      expect(plan.workQueue.length).toBeGreaterThan(0);
      expect(plan.workQueue[0]?.rank).toBe(1);
      // Every queued item is sorted deterministically by priorityScore descending.
      for (let i = 1; i < plan.workQueue.length; i += 1) {
        const prev = plan.workQueue[i - 1];
        const curr = plan.workQueue[i];
        expect(prev && curr && prev.priorityScore >= curr.priorityScore).toBe(true);
      }

      // Draft unreviewed donor scope (YY) ranks ahead of missing donor table (XX) due to readiness bonus.
      const yyDonorRank = plan.workQueue.find(
        (w) => w.lane === 'funding-donors' && w.scope === 'YY',
      )?.rank;
      const xxDonorRank = plan.workQueue.find(
        (w) => w.lane === 'funding-donors' && w.scope === 'XX',
      )?.rank;
      expect(
        yyDonorRank !== undefined && xxDonorRank !== undefined && yyDonorRank < xxDonorRank,
      ).toBe(true);

      const md = renderDailyPlanMarkdown(plan, { topQueue: 10 });
      expect(md).toContain('## Cross-Lane 95% Gap-Closure Plan');
      expect(md).toContain('### Lane Scorecard');
      expect(md).toContain('### Owner Saves by Priority & Category');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('audits the real local repository state deterministically with zero network', async () => {
    const plan = await buildDailyPlan({ maxWorkItems: 50 });

    expect(plan.filingBasics.statesScanned).toBe(51);
    expect(plan.templates.statesScanned).toBe(51);
    expect(plan.fundingDonors.registeredAdapters).toBeGreaterThanOrEqual(20);
    expect(plan.ownerSaves.total).toBeGreaterThan(0);
    expect(plan.laneSummaries).toHaveLength(5);
    expect(plan.workQueue.length).toBeGreaterThan(0);
  }, 60_000);
});
