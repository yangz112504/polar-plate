/** A paw around the cutlery, drawn around its own middle; the caller moves it into place. */
function Paw() {
  return (
    <>
      <ellipse rx="7.5" ry="6.5" fill="#F6F0E4" stroke="#E7DBC3" strokeWidth="1.4" />
      <path d="M-2.4 -5.6v3.6M2.4 -5.6v3.6" stroke="#CDBD9C" strokeWidth="1.4" strokeLinecap="round" />
    </>
  );
}

/**
 * The app's polar bear, with a fork, a knife and a black bib with a B (SystemDesign.md #54). Copied from drawing 2,
 * "Bowdoin bib", on the icon canvas. It has no background, so it needs a brick one: the inner ears are see-through brick.
 * The PNG files in `public/icons/` show the same bear; make them again if it changes.
 * @param className Tailwind size classes, e.g. "h-11 w-11 lg:h-13 lg:w-13". Below about 44px the B is hard to read.
 */
function PolarBearMark({ className = "h-11 w-11" }: { className?: string }) {
  return (
    // The canvas is 100 x 100. This shows only the part with the bear, so it isn't smaller than it has to be.
    <svg viewBox="8 7 84 84" role="img" aria-label="Polar bear" className={`shrink-0 ${className}`}>
      {/* Bib, then the B on it. The head comes later, so it covers the bib's top edge. */}
      <path d="M31 58Q50 70 69 58L72 80Q50 92 28 80z" fill="#231F20" />
      <path
        transform="translate(50 76.5) scale(0.95)"
        d="M-4 -6V6M-6 -6H1a3 3 0 0 1 0 6H-4M1 0h1a3 3 0 0 1 0 6H-6"
        fill="none"
        stroke="#F6F0E4"
        strokeWidth="2.9"
        strokeLinejoin="round"
        strokeLinecap="square"
      />
      {/* Head: ears, face, snout, smile, nose, eyes */}
      <g transform="translate(50 42) scale(2.35)">
        <circle cx="-8" cy="-8" r="4.5" fill="#F6F0E4" />
        <circle cx="8" cy="-8" r="4.5" fill="#F6F0E4" />
        <circle cx="-8" cy="-8" r="2" fill="#9B2822" opacity=".55" />
        <circle cx="8" cy="-8" r="2" fill="#9B2822" opacity=".55" />
        <ellipse cx="0" cy="0" rx="11" ry="10" fill="#F6F0E4" />
        <ellipse cx="0" cy="4" rx="5.5" ry="4" fill="#E7DBC3" />
        <path d="M-2.4 5.3q2.4 2 4.8 0" fill="none" stroke="#231F20" strokeWidth=".9" strokeLinecap="round" />
        <ellipse cx="0" cy="2.3" rx="2.2" ry="1.5" fill="#231F20" />
        <circle cx="-4.5" cy="-2" r="1.2" fill="#231F20" />
        <circle cx="4.5" cy="-2" r="1.2" fill="#231F20" />
      </g>
      {/* Fork */}
      <g transform="translate(17 56)" fill="none" stroke="#F6F0E4" strokeLinecap="round" strokeLinejoin="round">
        <path d="M-4 -19v8q0 4 4 4t4 -4v-8M0 -19v11" strokeWidth="2.3" />
        <path d="M0 -7V19" strokeWidth="3.6" />
      </g>
      {/* Knife */}
      <g transform="translate(83 56)" stroke="#F6F0E4">
        <path d="M-2 3V-19q7 3 6 16v6z" fill="#F6F0E4" strokeWidth="1" strokeLinejoin="round" />
        <path d="M0 3V19" strokeWidth="3.6" strokeLinecap="round" />
      </g>
      <g transform="translate(17.5 66)">
        <Paw />
      </g>
      <g transform="translate(82.5 66)">
        <Paw />
      </g>
    </svg>
  );
}

export default PolarBearMark;
