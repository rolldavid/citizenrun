import { describe, expect, it } from 'vitest';
import { cleanRows, rowCarriesContact } from './types.ts';
import { FL_6CIR_JUDGES_URL, parseFl6CirJudgesHtml } from './fl-6cir-judges.ts';

const SAMPLE_HTML = `<!doctype html><html><body>
<div class="uagb-loop-post">
  <h3 class="uagb-heading-text">Example, Alice A.</h3>
  <p class="uagb-heading-text">Circuit Judge</p>
  <p class="uagb-heading-text">Family, Probate</p>
  <p class="uagb-heading-text">Courthouse:</p>
  <p class="uagb-heading-text">West Pasco Judicial Center</p>
  <p class="uagb-heading-text">Address:</p>
  <p class="uagb-heading-text">100 Main St</p>
</div>
<div class="uagb-loop-post">
  <h3 class="uagb-heading-text">Sample, Robert B.</h3>
  <p class="uagb-heading-text">County Judge</p>
  <p class="uagb-heading-text">Courthouse:</p>
  <p class="uagb-heading-text">Pinellas County Justice Center</p>
</div>
<div class="uagb-loop-post">
  <h3 class="uagb-heading-text">Tester, Maria C.</h3>
  <p class="uagb-heading-text">County Judge</p>
  <p class="uagb-heading-text">Courthouse:</p>
  <p class="uagb-heading-text">West Pasco Judicial Center</p>
</div>
</body></html>`;

describe('parseFl6CirJudgesHtml', () => {
  it('extracts Circuit and Pasco/Pinellas County judges and drops address and phone details', () => {
    const parsed = parseFl6CirJudgesHtml(SAMPLE_HTML, {
      sourceUrl: FL_6CIR_JUDGES_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(
      parsed?.rows.map((r) => [r.officeTitle, r.unit.kind, r.unit.name, r.holder?.full]),
    ).toEqual([
      ['Circuit Judge, Judicial Circuit 6', null, 'Florida', 'Alice A. Example'],
      ['County Court Judge, Pasco County', 'county', 'Pasco County', 'Maria C. Tester'],
      ['County Court Judge, Pinellas County', 'county', 'Pinellas County', 'Robert B. Sample'],
    ]);
    const clean = cleanRows(parsed?.rows ?? []);
    expect(clean.droppedContact).toBe(0);
    expect(clean.rows.some((r) => rowCarriesContact(r))).toBe(false);
  });
});
