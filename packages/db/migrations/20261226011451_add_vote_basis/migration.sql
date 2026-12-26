-- T-roll_calls, T-member_votes: whether the record names who voted how, or the vote is worked out from its
-- result and who was present (D-1138). Both columns are nullable with no default, so neither table is
-- rewritten and the previous code keeps writing its rows; a null reads as named. The checks hold for every
-- row written from now on. The rows already there have no value, so they are not validated: that would read
-- both tables under the lock of this migration. roll_calls comes first, in the order in which the loader
-- writes the two tables: the other order deadlocks with a load that is running.
ALTER TABLE "roll_calls" ADD COLUMN "vote_basis" text;--> statement-breakpoint
ALTER TABLE "roll_calls" ADD CONSTRAINT "roll_calls_vote_basis_check" CHECK ("vote_basis" in ('named', 'tally_derived')) NOT VALID;--> statement-breakpoint
ALTER TABLE "member_votes" ADD COLUMN "vote_basis" text;--> statement-breakpoint
ALTER TABLE "member_votes" ADD CONSTRAINT "member_votes_vote_basis_check" CHECK ("vote_basis" in ('named', 'tally_derived')) NOT VALID;
