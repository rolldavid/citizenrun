-- T-officeholders: the day a term ended by law while no successor is on file (D-1111)
ALTER TABLE "officeholders" ADD COLUMN "term_ended_on" date;
