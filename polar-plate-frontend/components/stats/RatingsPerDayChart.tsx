"use client";

import { useEffect, useRef, useState } from "react";
import type { DayCounts } from "@/lib/parseStats";
import { formatShortDate, formatWeekday, ratingsLabel } from "./format";
import { PAPER_CARD } from "./styles";

/**
 * Series colors, one per hall in a fixed order (Thorne first), checked with the dataviz palette validator
 * on the cream page: both pass contrast and stay apart for color-blind readers (SystemDesign.md #37).
 * A hall missing here falls back to ink.
 */
const HALL_COLOR: Record<string, string> = { Thorne: "#9B2822", Moulton: "#A87400" };

// Chart geometry in pixels. The width is measured; everything else is fixed.
const HEIGHT = 200;
const TOP = 16; // room for the count labels above today's bars
const BOTTOM = 26; // room for the day names
const LEFT = 30; // room for the y-axis numbers
const MAX_BAR = 22;
/** Width used before the first measurement (and in tests, which have no layout). */
const FALLBACK_WIDTH = 640;

/**
 * Picks round y-axis ticks: the smallest "nice" step (1, 2, 5, 10, 20, 25, 50...) that covers the
 * largest count in at most 4 steps. Only whole steps, because ratings are counted: 25 is fine, 2.5 is not. So the axis reads 0/10/20 instead of 0/7/14/21.
 * @param max The largest count in the chart.
 * @returns The tick values, from 0 up to the top of the axis.
 */
function niceTicks(max: number): number[] {
  // Never shorter than 0-5, so an empty or quiet week still gets a sensible axis.
  const target = Math.max(max, 5);
  let step = 1;
  for (let scale = 1; ; scale *= 10) {
    const found = [1, 2, 2.5, 5].map((m) => m * scale).find((s) => Number.isInteger(s) && Math.ceil(target / s) <= 4);
    if (found) {
      step = found;
      break;
    }
  }
  const top = Math.ceil(target / step) * step;
  return Array.from({ length: top / step + 1 }, (_, i) => i * step);
}

/** The bar being pointed at, for the tooltip. */
type Hovered = { hall: string; date: string; count: number; x: number; y: number };

/**
 * "Ratings per day" for this week: one group per day (Mon-Sun), one bar per hall (grouped bars, so the
 * halls compare side by side each day). Drawn by hand in SVG, no chart library (SystemDesign.md #37):
 * - only today's bars carry their numbers; any bar shows its hall, day and count in a tooltip when you
 *   point at or tap it (the invisible hit area is the full column height, easier to hit than the bar);
 * - days still ahead get a flat placeholder instead of bars;
 * - the SVG is hidden from screen readers; a visually hidden table right after the figure has the
 *   same numbers.
 * @param props.days The 7 days, Monday first, each with every hall's count.
 * @param props.today Today's day, 'YYYY-MM-DD'.
 */
function RatingsPerDayChart({ days, today }: { days: DayCounts[]; today: string }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(FALLBACK_WIDTH);
  const [hovered, setHovered] = useState<Hovered | null>(null);

  // Redraw at the real width, and again when the page is resized (bars stay thin on wide screens).
  useEffect(() => {
    const box = boxRef.current;
    if (!box || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width > 0) setWidth(entry.contentRect.width);
    });
    observer.observe(box);
    return () => observer.disconnect();
  }, []);

  const halls = days[0]?.counts.map((c) => c.hall) ?? [];
  const ticks = niceTicks(Math.max(0, ...days.flatMap((d) => d.counts.map((c) => c.count))));
  const top = ticks[ticks.length - 1];
  const baseline = HEIGHT - BOTTOM;
  const y = (count: number) => TOP + (baseline - TOP) * (1 - count / top);
  const slot = (width - LEFT) / Math.max(days.length, 1);
  // Bars split the slot with a gap between groups, but never grow past MAX_BAR.
  const bar = Math.max(4, Math.min(MAX_BAR, (slot - 14) / Math.max(halls.length, 1)));
  const GAP = 2; // surface gap between the bars of one day

  return (
    <>
      <figure aria-labelledby="per-day-title" className={`mt-8 ${PAPER_CARD}`}>
        <h2 id="per-day-title" className="border-b-2 border-ink pb-1 text-xl font-semibold lg:text-[22px]">
          Ratings per day
        </h2>
        <figcaption className="mt-2 flex gap-4 text-sm text-ink-soft">
          {halls.map((hall) => (
            <span key={hall} className="flex items-center gap-1.5">
              <span aria-hidden="true" className="inline-block h-3 w-3 rounded-[3px]" style={{ backgroundColor: HALL_COLOR[hall] ?? "#231F20" }} />
              {hall}
            </span>
          ))}
        </figcaption>

        <div ref={boxRef} className="relative mt-1.5">
          {/* viewBox + width 100%: before the first measurement the drawing scales down to fit instead of
              spilling past a phone screen; once measured, the viewBox matches the box and nothing scales. */}
          <svg
            viewBox={`0 0 ${width} ${HEIGHT}`}
            width="100%"
            preserveAspectRatio="xMinYMin meet"
            aria-hidden="true"
            className="block font-sans text-xs"
          >
            {ticks.map((t) => (
              <g key={t}>
                <line x1={LEFT} x2={width} y1={y(t)} y2={y(t)} stroke={t === 0 ? "#5A5148" : "#E4D9C4"} strokeWidth={1} />
                <text x={LEFT - 6} y={y(t) + 4} textAnchor="end" fill="#5A5148">{t}</text>
              </g>
            ))}

            {days.map((day, i) => {
              const center = LEFT + slot * i + slot / 2;
              const isToday = day.date === today;
              const ahead = day.date > today; // 'YYYY-MM-DD' compares in date order
              const groupLeft = center - (bar * halls.length + GAP * (halls.length - 1)) / 2;
              return (
                <g key={day.date}>
                  {ahead ? (
                    <rect x={groupLeft} y={baseline - 2} width={bar * halls.length + GAP} height={2} fill="#D9CDB6" />
                  ) : (
                    day.counts.map((c, h) => {
                      const x = groupLeft + h * (bar + GAP);
                      const height = baseline - y(c.count);
                      return (
                        <g key={c.hall}>
                          {c.count > 0 && <path d={roundedTopBar(x, baseline, bar, height)} fill={HALL_COLOR[c.hall] ?? "#231F20"} />}
                          {isToday && c.count > 0 && (
                            <text x={x + bar / 2} y={y(c.count) - 5} textAnchor="middle" fill="#231F20" fontWeight={600}>
                              {c.count}
                            </text>
                          )}
                          {/* Invisible hit area: the bar's full column, so short bars are easy to point at or tap. */}
                          <rect
                            data-testid={`bar-${c.hall}-${day.date}`}
                            x={x}
                            y={TOP}
                            width={bar}
                            height={baseline - TOP}
                            fill="transparent"
                            onPointerEnter={() => setHovered({ hall: c.hall, date: day.date, count: c.count, x: x + bar / 2, y: y(c.count) })}
                            // A finger "leaves" right after a tap; keep the tooltip up for touch until another bar is tapped.
                            onPointerLeave={(e) => e.pointerType === "mouse" && setHovered(null)}
                            onClick={() => setHovered({ hall: c.hall, date: day.date, count: c.count, x: x + bar / 2, y: y(c.count) })}
                          />
                        </g>
                      );
                    })
                  )}
                  <text
                    x={center}
                    y={HEIGHT - 6}
                    textAnchor="middle"
                    fill={isToday ? "#231F20" : "#5A5148"}
                    fontWeight={isToday ? 700 : 400}
                  >
                    {isToday ? "Today" : formatWeekday(day.date)}
                  </text>
                </g>
              );
            })}
          </svg>

          {hovered && (
            <div
              role="tooltip"
              className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-md bg-ink px-2.5 py-1.5 text-[13px] text-cream"
              // Keep the box inside the chart near the left and right edges.
              style={{ left: Math.min(Math.max(hovered.x, 90), width - 90), top: hovered.y - 8 }}
            >
              {`${hovered.hall}, ${formatShortDate(hovered.date).replace(",", "")}: ${ratingsLabel(hovered.count)}`}
            </div>
          )}
        </div>
      </figure>

      {/* The same numbers for screen readers (the SVG above is hidden from them). */}
      <table className="sr-only">
        <caption>Ratings per day</caption>
        <thead>
          <tr>
            <th scope="col">Day</th>
            {halls.map((hall) => (
              <th key={hall} scope="col">{hall}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {days.map((day) => (
            <tr key={day.date}>
              <th scope="row">{day.date === today ? `${formatWeekday(day.date)} (today)` : formatWeekday(day.date)}</th>
              {day.counts.map((c) => (
                <td key={c.hall}>{c.count}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

/**
 * SVG path of a bar with 4px rounded top corners and a square bottom on the baseline.
 * @param x Left edge.
 * @param baseline The y of the zero line.
 * @param width Bar width.
 * @param height Bar height (from the baseline up).
 * @returns The path's `d` attribute.
 */
function roundedTopBar(x: number, baseline: number, width: number, height: number): string {
  const r = Math.min(4, width / 2, height); // a very short bar can't have a full radius
  return `M${x},${baseline} v${-(height - r)} q0,${-r} ${r},${-r} h${width - 2 * r} q${r},0 ${r},${r} v${height - r} z`;
}

export default RatingsPerDayChart;
