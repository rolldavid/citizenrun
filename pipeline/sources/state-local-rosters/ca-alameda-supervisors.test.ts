import { describe, expect, it } from 'vitest';
import { CA_ALAMEDA_SUPERVISORS, parseAlamedaSupervisors } from './ca-alameda-supervisors.ts';

const SAMPLE_HTML = `<!doctype html>
<html><body>
  <div class="et_pb_blurb">
    <h4 class="et_pb_module_header"><a href="/d1">District 1</a></h4>
    <div class="et_pb_blurb_description"><p>Alex Mercer<br>President</p></div>
  </div>
  <div class="et_pb_blurb">
    <h4 class="et_pb_module_header"><a href="/d2">District 2</a></h4>
    <div class="et_pb_blurb_description"><p>Elena Márquez</p></div>
  </div>
  <div class="et_pb_blurb">
    <h4 class="et_pb_module_header"><a href="/d3">District 3</a></h4>
    <div class="et_pb_blurb_description"><p>Jordan Vance<br> Vice President</p></div>
  </div>
  <div class="et_pb_blurb">
    <h4 class="et_pb_module_header"><a href="/d4">District 4</a></h4>
    <div class="et_pb_blurb_description"><p>Vacant</p></div>
  </div>
</body></html>`;

describe('ca-alameda-supervisors', () => {
  it('parses supervisor blurbs with President/Vice President roles and accented names', () => {
    const read = parseAlamedaSupervisors(SAMPLE_HTML, '2026-12-22');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;

    expect(read.directory).toBe(CA_ALAMEDA_SUPERVISORS.key);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.unreadLines).toEqual(['District 4 | Vacant']);
    expect(read.rows.map((r) => [r.seat, r.holder?.full, r.role])).toEqual([
      ['District 1', 'Alex Mercer', 'President'],
      ['District 2', 'Elena Márquez', null],
      ['District 3', 'Jordan Vance', 'Vice President'],
    ]);
  });

  it('rejects duplicate districts', () => {
    const dup = `<html><body>
      <div class="et_pb_blurb"><h4 class="et_pb_module_header">District 1</h4><div class="et_pb_blurb_description"><p>Alex Mercer</p></div></div>
      <div class="et_pb_blurb"><h4 class="et_pb_module_header">District 1</h4><div class="et_pb_blurb_description"><p>Jordan Vance</p></div></div>
    </body></html>`;
    expect(parseAlamedaSupervisors(dup, '2026-12-22').kind).toBe('format');
  });
});
