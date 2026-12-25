-- T-offices: false where the number of seats is not known (D-1111). Every existing row and every
-- insert of the previous code, which does not name the column, reads true.
ALTER TABLE "offices" ADD COLUMN "seats_known" boolean DEFAULT true NOT NULL;
