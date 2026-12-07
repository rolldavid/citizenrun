import { describe, expectTypeOf, it } from 'vitest';
import type {
  LegistarBody,
  LegistarEvent,
  LegistarOfficeRecord,
  LegistarPerson,
} from './legistar-model.ts';
import type * as reader from './legistar.ts';

describe('the Legistar model', () => {
  it('the model types compile with the parsers output', () => {
    expectTypeOf<ReturnType<typeof reader.parseLegistarBodies>>().toEqualTypeOf<LegistarBody[]>();
    expectTypeOf<ReturnType<typeof reader.parseLegistarOfficeRecords>>().toEqualTypeOf<
      LegistarOfficeRecord[]
    >();
    expectTypeOf<ReturnType<typeof reader.parseLegistarPersons>>().toEqualTypeOf<
      LegistarPerson[]
    >();
    expectTypeOf<ReturnType<typeof reader.parseLegistarEvents>>().toEqualTypeOf<LegistarEvent[]>();
    expectTypeOf<Awaited<ReturnType<typeof reader.legistarBodies>>>().toEqualTypeOf<
      LegistarBody[]
    >();
    expectTypeOf<Awaited<ReturnType<typeof reader.legistarOfficeRecords>>>().toEqualTypeOf<
      LegistarOfficeRecord[]
    >();
    expectTypeOf<Awaited<ReturnType<typeof reader.legistarPersons>>>().toEqualTypeOf<
      LegistarPerson[]
    >();
    expectTypeOf<Awaited<ReturnType<typeof reader.legistarEvents>>>().toEqualTypeOf<
      LegistarEvent[]
    >();
    // The reader re-exports the model under the same names.
    expectTypeOf<reader.LegistarBody>().toEqualTypeOf<LegistarBody>();
    expectTypeOf<reader.LegistarOfficeRecord>().toEqualTypeOf<LegistarOfficeRecord>();
    expectTypeOf<reader.LegistarPerson>().toEqualTypeOf<LegistarPerson>();
    expectTypeOf<reader.LegistarEvent>().toEqualTypeOf<LegistarEvent>();
  });

  it('records, persons and events carry no contact field', () => {
    type Keys = keyof LegistarOfficeRecord | keyof LegistarPerson | keyof LegistarEvent;
    expectTypeOf<Extract<Keys, `${string}${'mail' | 'hone' | 'ddress'}${string}`>>().toBeNever();
  });
});
