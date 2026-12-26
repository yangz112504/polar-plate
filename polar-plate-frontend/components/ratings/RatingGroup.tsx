import { useId, type ReactNode } from "react";

interface RatingGroupProps {
  /** The heading: a day like "December 24, 2026", or "Favorites". */
  title: string;
  /** Heading level, so the page's outline stays right: 2 directly under the page title, 3 inside a section. */
  level: 2 | 3;
  /** The ratings, as list items (`RatedMeal`). */
  children: ReactNode;
}

/** A heading with a list of ratings below it, used on the History page and on profiles (SystemDesign.md #44). */
function RatingGroup({ title, level, children }: RatingGroupProps) {
  const headingId = useId();
  const Heading = level === 2 ? "h2" : "h3";
  return (
    <section aria-labelledby={headingId}>
      <Heading id={headingId} className={`mb-4 font-semibold ${level === 2 ? "text-2xl text-brick" : "text-xl text-ink"}`}>
        {title}
      </Heading>
      <ul className="space-y-4">{children}</ul>
    </section>
  );
}

export default RatingGroup;
