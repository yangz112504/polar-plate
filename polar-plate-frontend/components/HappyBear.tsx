import { useId, type Ref } from "react";

/** How far (in SVG units) the belly number rolls: one "slot" of the slot machine. */
export const ROLL_DISTANCE = 14;

interface HappyBearProps {
  /** The number on the belly (the current streak). */
  value: number;
  /**
   * While the number is rolling: the old value. It is drawn in the slot above the new one, and the
   * caller slides `rollRef` up by ROLL_DISTANCE so the old number leaves and the new one arrives.
   */
  rollFrom?: number | null;
  /** Size classes for the SVG, e.g. "h-11 w-10". */
  className?: string;
  /** The whole drawing (the streak bear "pops" it). */
  svgRef?: Ref<SVGSVGElement>;
  /** The group holding the belly number(s) (the streak bear slides it). */
  rollRef?: Ref<SVGGElement>;
}

/**
 * Draws one belly number. Smaller type for 3+ digits so it still fits on the belly.
 * @param value The number.
 * @param y Vertical center in SVG units.
 */
function BellyNumber({ value, y }: { value: number; y: number }) {
  const digits = String(value);
  return (
    <text
      x="20"
      y={y}
      textAnchor="middle"
      dominantBaseline="central"
      fill="#9B2822"
      fontSize={digits.length > 2 ? 7.5 : 11}
      fontWeight="800"
      className="font-heading"
    >
      {digits}
    </text>
  );
}

/**
 * The happy polar bear with a number on its belly (Step 8). Purely a drawing: used small in the
 * dashboard header (StreakBear) and large on the History page (StreakCard). Same shapes and colors as
 * the header logo (PolarBearMark), plus a smile, closed happy eyes and a belly patch. Hidden from
 * screen readers; the caller gives the accessible text.
 * @param props See HappyBearProps.
 */
function HappyBear({ value, rollFrom = null, className, svgRef, rollRef }: HappyBearProps) {
  // useId gives ":r0:"-style ids; colons would break the url(#...) reference, so strip them.
  const clipId = `belly-${useId().replace(/:/g, "")}`;
  return (
    <svg ref={svgRef} viewBox="0 0 40 44" aria-hidden="true" className={className}>
      {/* Ears */}
      <circle cx="9" cy="7" r="4" fill="#F6F0E4" />
      <circle cx="31" cy="7" r="4" fill="#F6F0E4" />
      <circle cx="9" cy="7" r="1.8" fill="#9B2822" opacity=".55" />
      <circle cx="31" cy="7" r="1.8" fill="#9B2822" opacity=".55" />
      {/* Body, then the head on top of it */}
      <ellipse cx="20" cy="33" rx="15" ry="11" fill="#F6F0E4" />
      <ellipse cx="20" cy="14" rx="12" ry="10.5" fill="#F6F0E4" />
      {/* Happy face: closed, smiling eyes, a snout and a smile */}
      <path d="M12.5 12.5 q2 -2.2 4 0 M23.5 12.5 q2 -2.2 4 0" stroke="#231F20" strokeWidth="1.4" fill="none" strokeLinecap="round" />
      <ellipse cx="20" cy="18" rx="5" ry="3.6" fill="#E7DBC3" />
      <ellipse cx="20" cy="16.6" rx="1.8" ry="1.2" fill="#231F20" />
      <path d="M17.6 18.9 q2.4 2.2 4.8 0" stroke="#231F20" strokeWidth="1.1" fill="none" strokeLinecap="round" />
      {/* Rosy cheeks */}
      <circle cx="11.5" cy="17" r="1.6" fill="#9B2822" opacity=".3" />
      <circle cx="28.5" cy="17" r="1.6" fill="#9B2822" opacity=".3" />
      {/* Belly patch; the numbers are clipped to it so a rolling number disappears at its edge */}
      <clipPath id={clipId}>
        <ellipse cx="20" cy="34" rx="9" ry="7.5" />
      </clipPath>
      <ellipse cx="20" cy="34" rx="9" ry="7.5" fill="#FBF7EE" stroke="#E7DBC3" strokeWidth="1" />
      <g clipPath={`url(#${clipId})`}>
        <g ref={rollRef}>
          {rollFrom === null ? (
            <BellyNumber value={value} y={34} />
          ) : (
            <>
              <BellyNumber value={rollFrom} y={34} />
              <BellyNumber value={value} y={34 + ROLL_DISTANCE} />
            </>
          )}
        </g>
      </g>
    </svg>
  );
}

export default HappyBear;
