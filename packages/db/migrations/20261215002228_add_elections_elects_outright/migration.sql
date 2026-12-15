-- T-elections: whether the rules say the contest elects outright; null when they give no value (D-1016 A3)
ALTER TABLE "elections" ADD COLUMN "elects_outright" boolean;
