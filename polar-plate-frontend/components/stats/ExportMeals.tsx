"use client";

import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { authFetch } from "@/lib/authFetch";
import { formatShortDate } from "./format";
import { PAPER_CARD } from "./styles";

const DAY_MS = 24 * 60 * 60 * 1000;
/** How long a downloaded file stays available in the browser before its memory is freed. */
const FILE_LIFETIME_MS = 40_000;

const ARROW_BUTTON =
  "flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-lg border-2 border-ink disabled:cursor-default disabled:opacity-40";

/**
 * Moves a day forward or back. Calendar math on UTC midnight, so daylight-saving changes can't shift the day.
 * @param isoDate The day, 'YYYY-MM-DD'.
 * @param days How many days to add; negative goes back.
 * @returns The new day, 'YYYY-MM-DD'.
 */
function addDays(isoDate: string, days: number): string {
  return new Date(new Date(`${isoDate}T00:00:00Z`).getTime() + days * DAY_MS).toISOString().slice(0, 10);
}

/**
 * Makes the browser save a file. A plain link to the API can't be used, because it wouldn't send the login
 * token; so the file is fetched first and handed over through a temporary link.
 * @param file The file's contents.
 * @param name The file name to suggest.
 */
function saveFile(file: Blob, name: string): void {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  // Freed later, not at once: an iPhone first asks whether to download, and may only read the file after the answer.
  setTimeout(() => URL.revokeObjectURL(url), FILE_LIFETIME_MS);
}

/**
 * "Export meal data" on Campus stats: pick a week and download its meals as a spreadsheet (CSV), with menus,
 * averages and comments without names. Starts on the last finished week; the newest choice is the current one.
 * Shows a message when the export fails.
 * @param props.currentWeek This week's Monday from the server, 'YYYY-MM-DD'.
 */
function ExportMeals({ currentWeek }: { currentWeek: string }) {
  const [week, setWeek] = useState(() => addDays(currentWeek, -7));
  const [exporting, setExporting] = useState(false);
  const [failed, setFailed] = useState(false);

  /** Fetches the chosen week's file and saves it; sets the error message if that fails. */
  const exportWeek = async () => {
    setExporting(true);
    setFailed(false);
    try {
      const res = await authFetch(`${process.env.NEXT_PUBLIC_FRONTEND_URL}/api/stats/export?week=${week}`);
      if (!res.ok) throw new Error(`Export failed with status ${res.status}`);
      saveFile(await res.blob(), `polar-plate-meals-${week}.csv`);
    } catch (err) {
      console.error("Error exporting meal data:", err);
      setFailed(true);
    } finally {
      setExporting(false);
    }
  };

  return (
    <section aria-labelledby="export-heading" className={`mt-8 ${PAPER_CARD}`}>
      <h2 id="export-heading" className="mb-2 border-b-2 border-ink pb-1 font-heading text-xl font-semibold lg:text-[22px]">
        Export
      </h2>
      <p className="text-sm text-ink-soft">
        A spreadsheet of one week&apos;s meals: menus, ratings and comments, without usernames.
      </p>
      <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center justify-between gap-2 sm:justify-start">
          <button type="button" aria-label="Previous week" disabled={exporting} onClick={() => setWeek(addDays(week, -7))} className={ARROW_BUTTON}>
            <ChevronLeft aria-hidden size={20} />
          </button>
          {/* aria-live: screen readers hear the new week when an arrow is pressed. */}
          <span aria-live="polite" className="text-center text-[15px] font-semibold sm:w-56">
            {`${formatShortDate(week)} to ${formatShortDate(addDays(week, 6))}`}
          </span>
          <button
            type="button"
            aria-label="Next week"
            disabled={exporting || week >= currentWeek}
            onClick={() => setWeek(addDays(week, 7))}
            className={ARROW_BUTTON}
          >
            <ChevronRight aria-hidden size={20} />
          </button>
        </div>
        <button
          type="button"
          disabled={exporting}
          onClick={exportWeek}
          className="h-11 cursor-pointer rounded-lg bg-brick px-5 font-semibold text-cream disabled:cursor-default disabled:opacity-60"
        >
          {exporting ? "Exporting..." : "Export meal data"}
        </button>
      </div>
      {failed && (
        <p role="alert" className="mt-3 text-sm font-semibold text-brick">
          Couldn&apos;t export meal data. Try again.
        </p>
      )}
    </section>
  );
}

export default ExportMeals;
