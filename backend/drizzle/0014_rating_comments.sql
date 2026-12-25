CREATE TABLE "rating_comments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"rating_id" uuid NOT NULL,
	"author_id" uuid NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rating_comments_body_length" CHECK (char_length("rating_comments"."body") BETWEEN 1 AND 500)
);
--> statement-breakpoint
ALTER TABLE "rating_comments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "rating_comments" ADD CONSTRAINT "rating_comments_rating_id_ratings_id_fk" FOREIGN KEY ("rating_id") REFERENCES "public"."ratings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rating_comments" ADD CONSTRAINT "rating_comments_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "rating_comments_rating_created_idx" ON "rating_comments" USING btree ("rating_id","created_at");