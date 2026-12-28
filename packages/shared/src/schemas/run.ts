import { z } from 'zod';
import { BallotLineSchema } from '../bundle/common.ts';

// The request and small response schemas of the `run`, `forms` and `calendar` areas. Request schemas
// drop unknown keys.

const STEP_ID_PATTERN = /^[a-z][a-z0-9_]{2,40}$/;
const STEPS_MIN = 1;
const STEPS_MAX = 30;
const PETITION_COLLECTED_MAX = 1_000_000;

/** The path of every declaration route: the declaration id. */
const DeclarationIdParams = { id: z.uuid() };

/** The path of `POST /v1/offices/:id/run` (E-RUN-01). */
export const RunForOfficeParamsSchema = z
  .object({ id: z.uuid() })
  .meta({ id: 'RunForOfficeParams' });

export type RunForOfficeParams = z.infer<typeof RunForOfficeParamsSchema>;

/** The body of E-RUN-01; an absent ballot line means null (L-ballot-select rule 2). */
export const RunForOfficeBodySchema = z
  .object({
    ballotLine: BallotLineSchema.nullable().optional(),
    /** An open declaration of the viewer's own, ended when the new one starts, together or not at all. */
    insteadOf: z.uuid().optional(),
  })
  .meta({ id: 'RunForOfficeBody' });

export type RunForOfficeBody = z.infer<typeof RunForOfficeBodySchema>;

/** The query of `GET /v1/me/declarations` (E-RUN-02); `open` lists the declarations not ended. */
export const ListMyDeclarationsQuerySchema = z
  .object({
    status: z.enum(['open', 'ended', 'all']).default('open'),
    cursor: z.string().min(1).max(512).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .meta({ id: 'ListMyDeclarationsQuery' });

export type ListMyDeclarationsQuery = z.infer<typeof ListMyDeclarationsQuerySchema>;

/** The path of `GET /v1/declarations/:id` (E-RUN-03). */
export const GetDeclarationParamsSchema = z
  .object(DeclarationIdParams)
  .meta({ id: 'GetDeclarationParams' });

export type GetDeclarationParams = z.infer<typeof GetDeclarationParamsSchema>;

/** The path of `PATCH /v1/declarations/:id` (E-RUN-04). */
export const UpdateDeclarationParamsSchema = z
  .object(DeclarationIdParams)
  .meta({ id: 'UpdateDeclarationParams' });

export type UpdateDeclarationParams = z.infer<typeof UpdateDeclarationParamsSchema>;

/**
 * The body of E-RUN-04 (`DeclarationPatch`): at least one key; an omitted key leaves the value and
 * null clears it. Whether a step id belongs to the plan is the service's check (D-472).
 */
export const UpdateDeclarationBodySchema = z
  .object({
    isPublic: z.boolean().optional(),
    ballotLine: BallotLineSchema.nullable().optional(),
    nameInAlerts: z.boolean().optional(),
    // z.record has no size bound; the refinement below bounds it.
    steps: z.record(z.string().regex(STEP_ID_PATTERN), z.boolean()).optional(),
    petitionCollected: z.number().int().min(0).max(PETITION_COLLECTED_MAX).nullable().optional(),
    filed: z.boolean().optional(),
  })
  .superRefine((body, ctx) => {
    if (Object.values(body).every((value) => value === undefined)) {
      ctx.addIssue({
        code: 'custom',
        path: [],
        params: { code: 'required' },
        message: 'At least one key is required.',
      });
    }
    if (body.steps !== undefined) {
      const count = Object.keys(body.steps).length;
      if (count < STEPS_MIN || count > STEPS_MAX) {
        ctx.addIssue({
          code: 'custom',
          path: ['steps'],
          params: { code: count < STEPS_MIN ? 'too_few' : 'too_many' },
          message: 'Steps hold 1 to 30 entries.',
        });
      }
    }
  })
  .meta({ id: 'UpdateDeclarationBody' });

export type UpdateDeclarationBody = z.infer<typeof UpdateDeclarationBodySchema>;

/** The path of `DELETE /v1/declarations/:id` (E-RUN-05). */
export const WithdrawDeclarationParamsSchema = z
  .object(DeclarationIdParams)
  .meta({ id: 'WithdrawDeclarationParams' });

export type WithdrawDeclarationParams = z.infer<typeof WithdrawDeclarationParamsSchema>;

/** The path of `GET /v1/declarations/:id/forms` (E-FORM-01). */
export const ListDeclarationFormsParamsSchema = z
  .object(DeclarationIdParams)
  .meta({ id: 'ListDeclarationFormsParams' });

export type ListDeclarationFormsParams = z.infer<typeof ListDeclarationFormsParamsSchema>;

/** The path of `GET /v1/declarations/:id/calendar.ics` (E-CAL-01). */
export const GetDeclarationCalendarParamsSchema = z
  .object(DeclarationIdParams)
  .meta({ id: 'GetDeclarationCalendarParams' });

export type GetDeclarationCalendarParams = z.infer<typeof GetDeclarationCalendarParamsSchema>;

/** The path of `GET /v1/calendar/:token.ics` (E-CAL-02): a 43-character base64url token and `.ics`. */
export const GetCalendarFeedParamsSchema = z
  .object({ file: z.string().regex(/^[A-Za-z0-9_-]{43}\.ics$/) })
  .meta({ id: 'GetCalendarFeedParams' });

export type GetCalendarFeedParams = z.infer<typeof GetCalendarFeedParamsSchema>;

/** Whether the viewer has a calendar feed (E-CAL-03); the URL itself cannot be shown again. */
export const CalendarTokenStatusSchema = z
  .object({ enabled: z.boolean() })
  .meta({ id: 'CalendarTokenStatus' });

export type CalendarTokenStatus = z.infer<typeof CalendarTokenStatusSchema>;

/** The new feed link, shown once (E-CAL-04, L-calendar-token). */
export const CalendarFeedLinkSchema = z
  .object({
    // `http://` only for a local PUBLIC_URL.
    url: z
      .string()
      .max(300)
      .refine((url) => url.startsWith('https://') || url.startsWith('http://'), {
        params: { code: 'invalid_format' },
        message: 'The feed link is an http or https URL.',
      }),
    webcalUrl: z
      .string()
      .max(300)
      .refine((url) => url.startsWith('webcal://'), {
        params: { code: 'invalid_format' },
        message: 'The subscribe link is a webcal URL.',
      }),
  })
  .meta({ id: 'CalendarFeedLink' });

export type CalendarFeedLink = z.infer<typeof CalendarFeedLinkSchema>;

/** The body of `POST /v1/surveys/filed-using-app` (E-RUN-06): the anonymous answer. */
export const AnswerFiledSurveyBodySchema = z
  .object({ answer: z.enum(['yes', 'no']) })
  .meta({ id: 'AnswerFiledSurveyBody' });

export type AnswerFiledSurveyBody = z.infer<typeof AnswerFiledSurveyBodySchema>;
