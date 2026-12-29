import { z } from 'zod';
import { ISSUES_MAX, ISSUES_MIN, STARRED_MAX } from '../constants/accounts.ts';
import { UserIssueSchema } from './me.ts';

// The two writes of the issues a person likes. The app sends them and never checks them, so they stand
// apart from the profile's own schemas, which it loads.

/** The body of `PUT /v1/me/issues` (E-ME-09): the whole set of picks, each issue once, with a few starred. */
export const SetIssuesBodySchema = z
  .object({
    issues: z
      .array(
        z.object({
          issueId: z
            .string()
            .min(1)
            .max(64)
            .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
          starred: z.boolean(),
        }),
      )
      .min(ISSUES_MIN)
      .max(ISSUES_MAX),
  })
  .superRefine((body, ctx) => {
    const ids = new Set(body.issues.map((pick) => pick.issueId));
    if (ids.size !== body.issues.length) {
      ctx.addIssue({
        code: 'custom',
        path: ['issues'],
        params: { code: 'invalid_value' },
        message: 'An issue is picked twice.',
      });
    }
    if (body.issues.filter((pick) => pick.starred).length > STARRED_MAX) {
      ctx.addIssue({
        code: 'custom',
        path: ['issues'],
        params: { code: 'too_many' },
        message: 'Too many issues are starred.',
      });
    }
  })
  .meta({ id: 'SetIssuesBody' });

export type SetIssuesBody = z.infer<typeof SetIssuesBodySchema>;

/** The most issues one `PATCH /v1/me/issues` names; more than the list of issues will hold. */
const CHANGES_MAX = 100;

/**
 * The body of `PATCH /v1/me/issues`: how each named issue shall stand. An issue that is not named keeps
 * its pick, and a like that says nothing of the star keeps the star. There is no most: every issue may be
 * liked, and none.
 */
export const ChangeIssuesBodySchema = z
  .object({
    changes: z
      .array(
        z
          .object({
            issueId: z
              .string()
              .min(1)
              .max(64)
              .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
            liked: z.boolean(),
            starred: z.boolean().optional(),
          })
          .refine((change) => change.liked || change.starred !== true, {
            path: ['starred'],
            params: { code: 'not_allowed' },
            message: 'Only a liked issue can be starred.',
          }),
      )
      .min(1)
      .max(CHANGES_MAX)
      .refine(
        (changes) => new Set(changes.map((change) => change.issueId)).size === changes.length,
        { params: { code: 'invalid_value' }, message: 'An issue is named twice.' },
      ),
  })
  .meta({ id: 'ChangeIssuesBody' });

export type ChangeIssuesBody = z.infer<typeof ChangeIssuesBodySchema>;

/** The answer of `PATCH /v1/me/issues`: every pick of the account as it stands now, in issue order. */
export const IssuePicksSchema = z
  .object({ issues: z.array(UserIssueSchema) })
  .meta({ id: 'IssuePicks' });

export type IssuePicks = z.infer<typeof IssuePicksSchema>;
