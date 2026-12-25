ALTER TABLE "ratings" ADD COLUMN "note" text;--> statement-breakpoint
ALTER TABLE "ratings" ADD CONSTRAINT "ratings_note_length" CHECK (char_length("ratings"."note") BETWEEN 1 AND 500);