"use client";

import { useEffect, useState } from "react";
import { authFetch } from "@/lib/authFetch";
import { formatLongDate } from "@/lib/menuHeader";
import { parseStats, type DashboardStatsData } from "@/lib/parseStats";
import ExportMeals from "./ExportMeals";
import { ratingsLabel } from "./format";
import RatingsPerDayChart from "./RatingsPerDayChart";
import { PAPER_CARD } from "./styles";
import WeekReceipt from "./WeekReceipt";

/** Must match MIN_VOTES in the backend's statsRoutes.ts; only used for the note under the receipts. */
const MIN_VOTES = 3;

/**
 * The "Campus stats" tab of the dashboard: everyone's ratings, both halls. Top to bottom:
 * - this week (Monday-Sunday) as three receipts: best and lowest average (3+ ratings) and most rated;
 * - "Ratings per day": a bar chart of each hall's ratings for each day of the week;
 * - "Today": a table with one row per hall and one column per meal (average and vote count);
 * - "Export": download one week's meals as a spreadsheet.
 * Fetches GET /api/stats/dashboard once when it mounts. The dashboard unmounts it when you switch back
 * to Menu, so every visit to the tab shows fresh numbers (including a rating you just submitted).
 * Shows "Couldn't load stats." if the request fails or the response has the wrong shape.
 */
function DashboardStats() {
  const [stats, setStats] = useState<DashboardStatsData | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    // Ignore a response that arrives after the tab was left (the component is gone).
    let cancelled = false;
    const load = async () => {
      let next: DashboardStatsData | null = null;
      try {
        const res = await authFetch(`${process.env.NEXT_PUBLIC_FRONTEND_URL}/api/stats/dashboard`);
        if (res.ok) next = parseStats(await res.json());
        else console.error(`Stats request failed with status ${res.status}`);
      } catch (err) {
        console.error("Error fetching stats:", err);
      }
      if (cancelled) return;
      setStats(next);
      setFailed(next === null);
    };
    load();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    // Left-aligned (not centered) so it lines up with the logo and tabs in the header; capped so the table stays readable.
    <div className="w-full max-w-[1100px] flex-1 px-5 pb-8 pt-[18px] lg:px-12 lg:pt-6">
      {stats && (
        <p className="text-[13px] font-semibold uppercase tracking-[0.12em] text-brick lg:text-sm">{formatLongDate(stats.date)}</p>
      )}
      <h1 className="mt-1.5 text-[40px] font-extrabold leading-[1.02] lg:text-4xl lg:leading-none">Campus stats</h1>
      <p className="mt-1 text-[15px] text-ink-soft">This week so far, Monday to Sunday, both halls.</p>

      {failed ? (
        <p className="py-6 text-ink-soft">Couldn&apos;t load stats.</p>
      ) : !stats ? (
        <p className="py-6 text-ink-soft">Loading stats...</p>
      ) : (
        <>
          {/* Best and Lowest first: they are the headline. On desktop the smaller Most rated is a third column. */}
          <div className="mt-[18px] grid grid-cols-[minmax(0,1fr)] items-start gap-[30px] pr-1.5 pt-1.5 lg:grid-cols-[1fr_1fr_0.78fr] lg:gap-[34px]">
            <WeekReceipt kind="best" title="Best average" pick={stats.week.highest} empty="Not enough ratings yet" />
            <WeekReceipt kind="low" title="Lowest average" pick={stats.week.lowest} empty="Not enough ratings yet" />
            <WeekReceipt kind="most" title="Most rated" pick={stats.week.mostRated} empty="No ratings yet this week" />
          </div>
          <p className="mt-[22px] text-sm text-ink-soft">Best and lowest count only meals with at least {MIN_VOTES} ratings.</p>

          <RatingsPerDayChart days={stats.perDay} today={stats.date} />

          {/* Today: <caption> names the table "Today" for screen readers and doubles as its visible heading. */}
          <div className={`mt-8 ${PAPER_CARD}`}>
            <table className="w-full table-fixed border-collapse text-left">
              <caption className="mb-2 border-b-2 border-ink pb-1 text-left font-heading text-xl font-semibold lg:text-[22px]">
                Today
              </caption>
              <thead>
                {/* Smaller, tighter labels on phones: "BREAKFAST" must fit a quarter of a 375px screen, inside the card. */}
                <tr className="text-[11px] uppercase tracking-normal text-ink-soft sm:text-[13px] sm:tracking-[0.08em]">
                  <th scope="col" className="py-2 pr-2 font-semibold">Hall</th>
                  {stats.meals.map((meal) => (
                    <th key={meal} scope="col" className="px-1.5 py-2 font-semibold sm:px-2">{meal}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {(["Thorne", "Moulton"] as const).map((hall) => (
                  <tr key={hall} className="border-t border-line">
                    <th scope="row" className="py-3 pr-2 font-heading text-lg font-semibold">{hall}</th>
                    {stats.meals.map((meal) => {
                      const cell = stats.today.find((t) => t.hall === hall && t.meal === meal);
                      return (
                        <td key={meal} className="px-1.5 py-3 align-top sm:px-2">
                          {cell && cell.average !== null ? (
                            <>
                              <span className="block text-lg font-semibold">{cell.average}</span>
                              <span className="block text-[13px] text-ink-soft">{ratingsLabel(cell.count)}</span>
                            </>
                          ) : (
                            <span className="text-[13px] text-ink-soft">No ratings</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <ExportMeals currentWeek={stats.weekStart} />
        </>
      )}
    </div>
  );
}

export default DashboardStats;
