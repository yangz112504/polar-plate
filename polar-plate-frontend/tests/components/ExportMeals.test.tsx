import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ExportMeals from "@/components/stats/ExportMeals";

// Step 20: pick a week on Campus stats and download its meal data as a spreadsheet (CSV).
const THIS_WEEK = "2026-11-09"; // a Monday, sent by the server

/** Mocks the export endpoint; any status other than 200 counts as a failure. */
function mockApi(status = 200) {
  const fn = vi.fn(async (_url: string) => ({ ok: status === 200, status, blob: async () => new Blob(["csv"]) }));
  vi.stubGlobal("fetch", fn);
  return fn;
}
const exportButton = () => screen.getByRole("button", { name: "Export meal data" });
const previous = () => screen.getByRole("button", { name: "Previous week" });
const next = () => screen.getByRole("button", { name: "Next week" });

/** Names of the files the browser was told to save. */
let saved: string[];

beforeEach(() => {
  localStorage.setItem("authToken", "t");
  saved = [];
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:meals");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    saved.push(this.download);
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("ExportMeals", () => {
  it("starts on the last finished week", () => {
    render(<ExportMeals currentWeek={THIS_WEEK} />);
    expect(screen.getByText("Mon, Nov 2 to Sun, Nov 8")).toBeInTheDocument();
  });

  it("moves a week at a time, and never past this week", async () => {
    render(<ExportMeals currentWeek={THIS_WEEK} />);
    await userEvent.click(previous());
    expect(screen.getByText("Mon, Oct 26 to Sun, Nov 1")).toBeInTheDocument();
    await userEvent.click(next());
    await userEvent.click(next());
    expect(screen.getByText("Mon, Nov 9 to Sun, Nov 15")).toBeInTheDocument();
    expect(next()).toBeDisabled();
  });

  it("asks for the chosen week and saves the file under that week's name", async () => {
    const fetchMock = mockApi();
    render(<ExportMeals currentWeek={THIS_WEEK} />);
    await userEvent.click(previous());
    await userEvent.click(exportButton());
    expect(String(fetchMock.mock.calls[0][0])).toMatch(/\/api\/stats\/export\?week=2026-10-26$/);
    await vi.waitFor(() => expect(saved).toEqual(["polar-plate-meals-2026-10-26.csv"]));
  });

  it("can't be pressed twice while the file is on its way", async () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    render(<ExportMeals currentWeek={THIS_WEEK} />);
    await userEvent.click(exportButton());
    expect(screen.getByRole("button", { name: "Exporting..." })).toBeDisabled();
  });

  it("says so when the export fails, saves nothing, and lets you try again", async () => {
    mockApi(500);
    render(<ExportMeals currentWeek={THIS_WEEK} />);
    await userEvent.click(exportButton());
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't export meal data. Try again.");
    expect(saved).toEqual([]);
    expect(exportButton()).toBeEnabled();
  });

  it("keeps the file available for 30 seconds, because an iPhone asks before downloading, then frees it", async () => {
    vi.useFakeTimers();
    mockApi();
    render(<ExportMeals currentWeek={THIS_WEEK} />);
    fireEvent.click(exportButton()); // not userEvent: it waits on the timers this test has stopped
    await vi.advanceTimersByTimeAsync(0);
    expect(saved).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:meals");
  });
});
