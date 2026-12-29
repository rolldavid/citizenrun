import type { TFunction } from '@citizenrun/shared';
import type { JSX } from 'react';

import type { PersonReadyData } from '@/features/profile/view-models/person.types';
import type { FieldProofProps } from '@/ui/components/field-proof-sheet';
import { QuietRow } from '@/ui/components/quiet-row';
import type { FieldProofBind } from '@/ui/present/present-field-proof';
import { presentRoleLine, presentRoleProof, roleLineSource } from '@/ui/present/present-over-time';
import { proofDate } from '@/ui/present/proof-day';

import { PERSON_TEST_IDS } from './person-test-ids';
import { presentPersonOffice } from './present-person';
import type { PresentCtx } from './present-person';

/**
 * What the person does inside the body they sit in, as one quiet line under the office (D-1166);
 * pressed, it opens every role with its source. The line over it names one office: a role in the
 * body of another one says which. Roles not confirmed since say so under them, with the day.
 */
export function PersonDuty({
  data,
  bind,
  onOpenProof,
  t,
  ctx,
}: {
  data: PersonReadyData;
  bind: FieldProofBind;
  onOpenProof: (proof: FieldProofProps) => void;
  t: TFunction;
  ctx: PresentCtx;
}): JSX.Element | null {
  const named = presentPersonOffice(data, ctx.now)?.office.id;
  const roles = data.roles.map((line) =>
    line.office.id === named
      ? line
      : {
          ...line,
          text: t('common:overTime.roleIn', { role: line.text, office: line.office.title }),
        },
  );
  const text = presentRoleLine(roles, t);
  const source = roleLineSource(roles);
  const lastDay = source?.stale === true ? source.checkedOn : null;
  return text === null ? null : (
    <QuietRow
      label={null}
      text={text}
      form="line"
      note={lastDay === null ? null : t('common:mark.stale', { date: proofDate(lastDay, ctx) })}
      onPress={() => {
        onOpenProof(presentRoleProof(roles, t, ctx, bind));
      }}
      testID={PERSON_TEST_IDS.duty}
    />
  );
}
