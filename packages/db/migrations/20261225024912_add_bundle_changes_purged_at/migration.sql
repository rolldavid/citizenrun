-- T-data_bundles: when the undo records of rows still in place were deleted, after which a revert of the
-- bundle is refused. Nullable with no default, so the table is not rewritten and the previous code,
-- which names no such column, still writes it.
ALTER TABLE "data_bundles" ADD COLUMN "changes_purged_at" timestamp with time zone;--> statement-breakpoint
-- loaded_at says that a bundle's rows are in place. Loads recorded before it did are brought into line:
-- a reverted bundle has none, and one that stopped after its rows were written has them.
UPDATE "data_bundles" SET "loaded_at" = null WHERE "status" = 'reverted' AND "loaded_at" IS NOT NULL;--> statement-breakpoint
UPDATE "data_bundles" b
SET "loaded_at" = (SELECT max(c."created_at") FROM "bundle_changes" c WHERE c."bundle_id" = b."id")
WHERE b."loaded_at" IS NULL AND b."status" IN ('loading', 'held', 'rejected')
  AND EXISTS (SELECT 1 FROM "bundle_changes" c WHERE c."bundle_id" = b."id");--> statement-breakpoint
-- The cleanup kept the records of the newest seven loaded bundles of a kind, whichever they were. One of
-- those may have lost its records before later ones were reverted: its counts of what it changed tell
-- (parties never had records).
UPDATE "data_bundles" b SET "changes_purged_at" = now()
WHERE b."kind" IN ('full', 'filings') AND b."status" <> 'reverted' AND b."loaded_at" IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM "bundle_changes" c WHERE c."bundle_id" = b."id")
  AND (b."id" NOT IN (
      SELECT k."id" FROM (
        SELECT "id", row_number() OVER (PARTITION BY "kind" ORDER BY "loaded_at" DESC) AS "rn"
        FROM "data_bundles" WHERE "status" = 'loaded') k
      WHERE k."rn" <= 7)
    OR jsonb_path_exists(b."stats" #- '{counts,parties}',
      '$.counts.* ? (@.inserted > 0 || @.updated > 0 || @.retired > 0)')
    OR jsonb_path_exists(b."stats",
      '$.match ? (@.matched > 0 || @.created > 0 || @.queued > 0 || @.gone > 0 || @.results_closed > 0)'));--> statement-breakpoint
-- A bundle an admin settled after a hold and then loaded again lost the records of its first writes when
-- none is left from before that load.
UPDATE "data_bundles" b SET "changes_purged_at" = now()
WHERE b."kind" IN ('full', 'filings') AND b."status" <> 'reverted' AND b."loaded_at" IS NOT NULL
  AND b."changes_purged_at" IS NULL
  AND EXISTS (
    SELECT 1 FROM "admin_actions" again
    JOIN "admin_actions" settled ON settled."target" ->> 'type' = 'data_bundle'
      AND settled."target" ->> 'id' = b."id"::text
      AND settled."action" IN ('bundle.reject', 'bundle.approve')
      AND settled."created_at" < again."created_at"
    WHERE again."target" ->> 'type' = 'data_bundle' AND again."target" ->> 'id' = b."id"::text
      AND again."action" = 'bundle.reload' AND again."target" ->> 'from_status' = 'rejected'
      AND NOT EXISTS (
        SELECT 1 FROM "bundle_changes" c
        WHERE c."bundle_id" = b."id" AND c."created_at" < again."created_at"));
