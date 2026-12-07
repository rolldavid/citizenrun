import { z } from 'zod';

// The contact row of a notice run: one line of a private run file, read by the worker that sends
// the run. Addresses live only in that file, never in a bundle or a table.

/** `<UTC YYYYMMDD>T<HHMMSS>Z`, the run's start; the file name. */
export const NoticeRunIdSchema = z.string().regex(/^\d{8}T\d{6}Z$/);

export const RecordNoticeContactRowSchema = z
  .strictObject({
    line: z.int().min(1), // 1-based line number in the file; contact_ref is <run id>/<line>
    addressee: z.enum(['member', 'clerk', 'committee']),
    person_key: z.string().nullable(), // member: the person key; otherwise null
    entity_key: z.string().nullable(), // committee: the entity key; otherwise null
    issue_id: z.string().nullable(), // committee: the issue whose list it is on; otherwise null
    delivery: z.enum(['email', 'web_form', 'post', 'no_address']),
    email: z.string().nullable(), // delivery email only
    web_form_url: z.string().nullable(), // delivery web_form only
    postal_address: z.array(z.string()).nullable(), // delivery post only: the published address lines
  })
  .superRefine((r, ctx) => {
    const addresseeOk =
      (r.addressee === 'member' &&
        r.person_key !== null &&
        r.entity_key === null &&
        r.issue_id === null) ||
      (r.addressee === 'clerk' &&
        r.person_key === null &&
        r.entity_key === null &&
        r.issue_id === null) ||
      (r.addressee === 'committee' &&
        r.person_key === null &&
        r.entity_key !== null &&
        r.issue_id !== null);
    if (!addresseeOk) {
      ctx.addIssue({ code: 'custom', message: 'the keys do not match the addressee' });
    }
    const email = r.email !== null;
    const webForm = r.web_form_url !== null;
    const post = r.postal_address !== null;
    const deliveryOk =
      (r.delivery === 'email' && email && !webForm && !post) ||
      (r.delivery === 'web_form' && !email && webForm && !post) ||
      (r.delivery === 'post' &&
        !email &&
        !webForm &&
        r.postal_address !== null &&
        r.postal_address.length > 0) ||
      (r.delivery === 'no_address' && !email && !webForm && !post);
    if (!deliveryOk) {
      ctx.addIssue({ code: 'custom', message: 'the contact fields do not match the delivery' });
    }
  });
export type RecordNoticeContactRow = z.infer<typeof RecordNoticeContactRowSchema>;
