import { avatarColors, avatarLetter } from "@/lib/avatar";
import type { Person } from "@/lib/usePeopleSearch";

/**
 * A user's letter avatar. Decoration only: the name always stands next to it.
 * @param person Whose avatar; the color comes from the id, the letter from the name.
 * @param className Size and text size classes.
 */
function Avatar({ person, className }: { person: Person; className: string }) {
  const { bg, fg } = avatarColors(person.id);
  return (
    <span
      data-testid="avatar"
      aria-hidden="true"
      style={{ backgroundColor: bg, color: fg }}
      className={`flex flex-none items-center justify-center rounded-full font-heading font-semibold ${className}`}
    >
      {avatarLetter(person.username) || "?"}
    </span>
  );
}

export default Avatar;
