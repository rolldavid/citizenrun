import { describe, expect, it } from 'vitest';
import { PA_PRODA_URL, paProdaRecorderTitle, parsePaProdaHtml } from './pa-proda-recorders.ts';
import { cleanRows, rowCarriesContact } from './types.ts';

const SAMPLE_HTML = `<div class="cards list">
  <div class="card">
    <div class="data">
      <span class="name">Jordan Vance</span>
      <span class="title">Recorder of Deeds</span>
      <span class="county">Adams County</span>
    </div>
    <div class="modal"><a href="https://www.adamscountypa.example.gov/recorder">Visit website</a><p>117 Baltimore St</p></div>
  </div>
  <div class="card">
    <div class="data">
      <span class="name">Morgan Hale</span>
      <span class="title">Recorder of Deeds</span>
      <span class="county">McKean County</span>
    </div>
    <div class="modal"></div>
  </div>
  <div class="card">
    <div class="data">
      <span class="name">Casey Ellis</span>
      <span class="title">Register & Recorder</span>
      <span class="county">Bedford County</span>
    </div>
    <div class="modal"></div>
  </div>
  <div class="card">
    <div class="data">
      <span class="name">Riley Parker</span>
      <span class="title">Recorder of Deeds</span>
      <span class="county">Montour County</span>
    </div>
    <div class="modal"></div>
  </div>
  <div class="card">
    <div class="data">
      <span class="name">Avery Brooks</span>
      <span class="title">Prothonotary</span>
      <span class="county">Cameron County</span>
    </div>
    <div class="modal"></div>
  </div>
  <div class="card">
    <div class="data">
      <span class="name">Taylor Reed</span>
      <span class="title">Real Estate Manager</span>
      <span class="county">Allegheny County</span>
    </div>
    <div class="modal"></div>
  </div>
</div>`;

describe('pa-proda-recorders', () => {
  it('parses elected PA recorders across all three statutory office classes and excludes charter counties', () => {
    const parsed = parsePaProdaHtml(SAMPLE_HTML, {
      sourceUrl: PA_PRODA_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    if (parsed === null) return;
    expect(parsed.rows).toHaveLength(5);

    expect(parsed.rows[0]?.unit.name).toBe('Adams County');
    expect(parsed.rows[0]?.officeTitle).toBe('Recorder of Deeds');
    expect(parsed.rows[0]?.officePage).toBe('https://www.adamscountypa.example.gov/recorder');

    expect(parsed.rows[1]?.unit.name).toBe('McKean County');
    expect(parsed.rows[1]?.officeTitle).toBe('Recorder of Deeds');

    expect(parsed.rows[2]?.unit.name).toBe('Bedford County');
    expect(parsed.rows[2]?.officeTitle).toBe(
      "Register of Wills, Recorder of Deeds and Clerk of Orphans' Court",
    );

    expect(parsed.rows[3]?.unit.name).toBe('Montour County');
    expect(parsed.rows[3]?.officeTitle).toBe(
      "Register of Wills, Recorder of Deeds and Clerk of Orphans' Court",
    );

    expect(parsed.rows[4]?.unit.name).toBe('Cameron County');
    expect(parsed.rows[4]?.officeTitle).toBe(
      "Prothonotary, Clerk of Courts, Clerk of Orphans' Court, Register of Wills and Recorder of Deeds",
    );

    const cleaned = cleanRows(parsed.rows);
    expect(cleaned.droppedContact).toBe(0);
    for (const row of cleaned.rows) {
      expect(rowCarriesContact(row)).toBe(false);
    }

    expect(paProdaRecorderTitle('Adams County', 'Recorder of Deeds')).toBe(
      'Adams County Recorder of Deeds',
    );
    expect(paProdaRecorderTitle('Carbon County', 'Recorder of Deeds')).toBe(
      'Carbon County Recorder of Deeds',
    );
    expect(paProdaRecorderTitle('McKean County', 'Recorder of Deeds')).toBe(
      'McKean County Recorder of Deeds',
    );
    expect(paProdaRecorderTitle('Somerset County', 'Recorder of Deeds')).toBe(
      'Somerset County Recorder of Deeds',
    );
    expect(paProdaRecorderTitle('Lackawanna County', 'Recorder of Deeds')).toBe(
      'Lackawanna County Recorder of Deeds',
    );
    expect(
      paProdaRecorderTitle(
        'Potter County',
        "Register of Wills, Recorder of Deeds and Clerk of Orphans' Court",
      ),
    ).toBe("Potter County Register of Wills, Recorder of Deeds and Clerk of Orphans' Court");
    expect(paProdaRecorderTitle('Allegheny County', 'Recorder of Deeds')).toBeNull();
  });
});
