ALTER TABLE "favorites" DROP CONSTRAINT "favorites_user_pin_slot_unique";--> statement-breakpoint
ALTER TABLE "favorites" DROP CONSTRAINT "pin_slot_range";--> statement-breakpoint
ALTER TABLE "favorites" ADD COLUMN "slot" smallint NOT NULL;--> statement-breakpoint
ALTER TABLE "favorites" DROP COLUMN "pin_slot";--> statement-breakpoint
ALTER TABLE "favorites" ADD CONSTRAINT "favorites_user_slot_unique" UNIQUE("user_id","slot");--> statement-breakpoint
ALTER TABLE "favorites" ADD CONSTRAINT "favorites_slot_range" CHECK ("favorites"."slot" >= 1 AND "favorites"."slot" <= 3);