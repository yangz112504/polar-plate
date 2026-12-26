import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import AllRatings from "@/components/ratings/AllRatings";
import DashboardStats from "@/components/stats/DashboardStats";
import BrickPattern from "@/components/shared/BrickPattern";
import AverageRating from "@/components/ratings/AverageRating";
import Comments from "@/components/comments/Comments";
import CommentsSheet from "@/components/comments/CommentsSheet";
import PeopleTab from "@/components/people/PeopleTab";
import PolarBearMark from "@/components/shared/PolarBearMark";
import SegmentedTabs from "@/components/shared/SegmentedTabs";
import StarRating from "@/components/ratings/StarRating";
import StreakFlame from "@/components/streaks/StreakFlame";
import { formatLongDate, headerTitle } from "@/lib/menuHeader";
import { mainDishes } from "@/lib/mainDishes";
import { parseMenu, type MenuMap } from "@/lib/parseMenu";
import { useComments } from "@/lib/useComments";
import { useSchedule } from "@/lib/useSchedule";
import { authFetch } from "@/lib/authFetch";

const HALLS = ["Thorne", "Moulton"];
type Page = "menu" | "stats" | "people";
/** The tabs in the brick header (Steps 7 and 12) and the name each has on screen. */
const PAGE_LABELS: Record<Page, string> = { menu: "Menu", stats: "Campus stats", people: "People" };
const PAGES = Object.keys(PAGE_LABELS) as Page[];

/**
 * Reads the open tab from the address, e.g. /dashboard?tab=people, so a link can point to a tab and Back
 * from a profile returns to it. The dashboard only renders in the browser, after the login check.
 * @returns The tab, or "menu" when none or an unknown one is named.
 */
function pageFromAddress(): Page {
  const tab = new URLSearchParams(window.location.search).get("tab");
  return PAGES.find((p) => p === tab) ?? "menu";
}
/** How long after the last scroll event the section outlines stay visible. */
const SCROLL_QUIET_MS = 1000;

const EMPTY_MENU: MenuMap = parseMenu(null, HALLS);

interface DiningHallMenuProps {
  /** Optional content for the right side of the brick header (e.g. the logout button). */
  headerRight?: ReactNode;
}

/**
 * The dashboard's main view. Owns which hall and meal are selected. The header, tab rows, average
 * and "Your rating" stay fixed on screen; only the menu and the ratings list scroll, so on a
 * phone the controls never move out from under the thumb. On desktop the (wide) left column holds the
 * title and everyone's ratings, the right column the menu with "Your rating" under it; on a phone a
 * "Menu | Ratings" switch shows one at a time. The menu opens on the main dishes only (what students
 * look for) with a button for the full menu, as on the history page.
 * (Both are always in the page and CSS hides one below 1024px, so the ratings are fetched only once.)
 * A "Menu | Campus stats" switch in the header swaps everything under it for the campus stats (both halls,
 * every meal, so the hall tabs hide too). The hall and meal picks live here, so they survive the switch.
 */
function DiningHallMenu({ headerRight }: DiningHallMenuProps) {
  const frontEndUrl = process.env.NEXT_PUBLIC_FRONTEND_URL;
  const [hall, setHall] = useState(HALLS[0]);
  // null means "use the server's default meal"; set when the user picks a tab.
  const [pickedMeal, setPickedMeal] = useState<string | null>(null);
  const [menuMap, setMenuMap] = useState<MenuMap>(EMPTY_MENU);
  const [menuLoading, setMenuLoading] = useState(true);
  const [average, setAverage] = useState(0);
  const [votes, setVotes] = useState(0);
  const [ratingsFailed, setRatingsFailed] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [scrolling, setScrolling] = useState(false);
  // Below 1024px only one of the menu / the ratings list is on screen; from 1024px both always are.
  const [phoneView, setPhoneView] = useState<"menu" | "ratings">("menu");
  // Which header tab is open. "stats" unmounts the menu view, and leaving stats unmounts DashboardStats,
  // so each visit to Campus stats fetches fresh numbers.
  const [page, setPage] = useState<Page>(pageFromAddress);
  // Follows the address too: the account menu's "Friends" link changes only that when this page is already open.
  // (`?.`: there are no search params when Next's router isn't running, e.g. in tests.)
  const tabInAddress = useSearchParams()?.get("tab");
  useEffect(() => setPage(pageFromAddress()), [tabInAddress]);
  // Whether the full menu (not just the main dishes) is open. Reset whenever the hall or meal changes.
  const [showFullMenu, setShowFullMenu] = useState(false);
  const scrollTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Counts ratings requests so a slow, older response can't overwrite a newer one.
  const ratingsRequestId = useRef(0);

  // When the server's day rolls over while the page is open, go back to that day's default meal.
  const handleNewDay = useCallback(() => {
    setPickedMeal(null);
    setRefreshKey((k) => k + 1);
  }, []);
  const { schedule, failed: scheduleFailed } = useSchedule(frontEndUrl, handleNewDay);

  const meal = schedule ? (pickedMeal && schedule.meals.includes(pickedMeal) ? pickedMeal : schedule.defaultMeal) : null;
  // The comment thread for today's meal, shown in the comments sheet (phone: bottom sheet, desktop: right
  // panel). Loaded here, not inside the sheet, so the button's count is there before the sheet is opened.
  // An empty meal or unknown day (schedule still loading) makes the hook wait. The day makes it reload at
  // midnight even when hall and meal stay the same.
  const commentThread = useComments(hall, meal ?? "", schedule?.date);
  const day = schedule?.date;

  useEffect(() => {
    setShowFullMenu(false);
  }, [hall, meal]);

  // Reload the menu when the meal (or the day) changes.
  useEffect(() => {
    if (!meal) return;
    const currentMeal = meal; // a const keeps the type `string` inside the async function below
    // Ignore a response that arrives after the user already switched to another tab.
    let cancelled = false;
    async function fetchMenus() {
      setMenuLoading(true);
      setMenuMap(EMPTY_MENU);
      try {
        const res = await fetch(`${frontEndUrl}/api/menus/${encodeURIComponent(currentMeal)}`);
        // Read the body even on errors: the backend says which hall failed and why (for developers).
        const data = await res.json();
        if (data.errors) console.error("Menu errors by hall:", data.errors);
        if (!res.ok) throw new Error(data.error || `HTTP error! status ${res.status}`);
        if (!cancelled) setMenuMap(parseMenu(data, HALLS));
      } catch (err) {
        console.error("Error fetching menus:", err instanceof Error ? err.message : err);
      } finally {
        if (!cancelled) setMenuLoading(false);
      }
    }
    fetchMenus();
    return () => {
      cancelled = true;
    };
  }, [meal, day, frontEndUrl]);

  /** Loads today's average and vote count for the selected hall and meal (the server picks the day). */
  const fetchRatings = useCallback(async () => {
    if (!meal) return;
    const requestId = ++ratingsRequestId.current;
    try {
      const res = await authFetch(`${frontEndUrl}/api/ratings/${encodeURIComponent(hall)}/${encodeURIComponent(meal)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.message);
      // A newer request started while this one was in flight (e.g. the user switched tabs): drop this result.
      if (requestId !== ratingsRequestId.current) return;
      setAverage(parseFloat(data.avgRating) || 0);
      setVotes(data.totalRatings || 0);
      setRatingsFailed(false);
    } catch (err) {
      if (requestId === ratingsRequestId.current) setRatingsFailed(true);
      console.error("Error fetching ratings:", err instanceof Error ? err.message : err);
    }
  }, [meal, hall, frontEndUrl]);

  useEffect(() => {
    setAverage(0);
    setVotes(0);
    setRatingsFailed(false);
  }, [hall, meal, day]);

  // Separate from the reset above, so the refresh after a save (refreshKey) doesn't flash "No ratings yet".
  useEffect(() => {
    fetchRatings();
  }, [fetchRatings, day, refreshKey]);

  // Clear any pending scroll timer on unmount.
  useEffect(() => () => {
    if (scrollTimer.current) clearTimeout(scrollTimer.current);
  }, []);

  /** Shows the section outlines now and hides them again once scrolling has been quiet for a moment. */
  const handleScroll = () => {
    setScrolling(true);
    if (scrollTimer.current) clearTimeout(scrollTimer.current);
    scrollTimer.current = setTimeout(() => setScrolling(false), SCROLL_QUIET_MS);
  };

  /**
   * Opens a header tab and notes it in the address (see `pageFromAddress`). Replaces the current history
   * step instead of adding one, so Back leaves the page rather than walking through the tabs.
   */
  const openPage = (next: Page) => {
    setPage(next);
    window.history.replaceState(null, "", next === "menu" ? window.location.pathname : `?tab=${next}`);
  };

  /**
   * Refreshes everything that depends on ratings after one was saved. Only bumps the key and lets the effects
   * fetch: this function may be from the render where Submit was pressed, so calling `fetchRatings` here would
   * ask for the hall that was open then (a *stale closure*), not the one on screen now.
   */
  const handleSubmitSuccess = () => setRefreshKey((k) => k + 1);

  if (scheduleFailed) {
    return <div className="py-10 text-center text-ink-soft">Couldn&apos;t load today&apos;s meals. Please refresh.</div>;
  }
  if (!schedule || !meal) {
    return <div className="py-10 text-center text-ink-soft">Fetching today&apos;s menus...</div>;
  }

  const sections = menuMap[hall];
  const mains = mainDishes(sections);
  // A hall with no "Main Course" category just shows its full menu, with no toggle.
  const mainsOnly = mains.length > 0 && !showFullMenu;
  const ratingsLabel = `Ratings (${votes})`;

  return (
    // h-dvh = the visible phone height (excludes the browser bars). On a very short window the
    // content area keeps a minimum height (440px) and the whole page scrolls instead of clipping. Layout copied from the
    // "5E" canvas board: one column on phones; from 1024px a wide left column (title, average, all
    // ratings) beside a narrower right column (the scrolling menu, then your rating).
    <div className="flex h-dvh flex-col overflow-y-auto bg-cream">
      {/* Brick header: app name, log out, hall tabs */}
      <header className="relative flex-none bg-brick px-5 pt-4 text-cream lg:px-12 lg:pt-[18px]">
        <BrickPattern />
        {/* In stats and people the hall tabs (which sit flush on the page edge) are gone, so the header needs its own bottom padding. */}
        <div className={`relative flex flex-col gap-3.5 lg:gap-4 ${page === "menu" ? "" : "pb-4 lg:pb-5"}`}>
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-2.5 lg:gap-3">
              {/* Smaller below 375px: the streak shares this line, and the app name would touch it or wrap. */}
              <PolarBearMark className="h-9 w-9 min-[375px]:h-11 min-[375px]:w-11 lg:h-13 lg:w-13" />
              <span className="font-heading text-xl font-extrabold lg:text-[26px]">The Polar Plate</span>
            </span>
            {/* The streak (Steps 8 and 12) sits just left of the account circle. */}
            <span className="flex items-center gap-1.5 lg:gap-2.5">
              <StreakFlame refreshKey={refreshKey} />
              {headerRight}
            </span>
          </div>
          <SegmentedTabs
            variant="light"
            label="Dashboard"
            options={PAGES.map((p) => PAGE_LABELS[p])}
            value={PAGE_LABELS[page]}
            onChange={(option) => openPage(PAGES.find((p) => PAGE_LABELS[p] === option) ?? "menu")}
          />
          {page === "menu" && (
            <div className="lg:w-[360px]">
              <SegmentedTabs variant="folder" label="Dining hall" options={HALLS} value={hall} onChange={setHall} />
            </div>
          )}
        </div>
      </header>

      {page === "stats" ? (
        <DashboardStats />
      ) : page === "people" ? (
        <PeopleTab />
      ) : (
      <>

      {/* Meal tabs */}
      <div className="flex-none border-b border-line">
        <div className="px-5 py-3.5 lg:px-12">
          <SegmentedTabs label="Meal" options={schedule.meals} value={meal} onChange={setPickedMeal} />
        </div>
      </div>

      {/* Phone: title / menu / your rating stacked. Desktop: title and rating left, menu right. */}
      <div className="grid min-h-[440px] w-full flex-1 grid-rows-[auto_auto_minmax(0,1fr)_auto] lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] lg:gap-x-12 lg:px-12">
        <div className="border-b border-line px-5 pb-3 pt-[18px] lg:col-start-1 lg:row-start-1 lg:border-b-0 lg:px-0 lg:pb-0 lg:pt-6">
          {/* The comment button sits at the right end of the date line on every screen size; the line has room
              to spare (next to the stars it squeezed "37 ratings" onto two lines at 375px). Negative margins keep
              the 44px tap target from making the line taller. */}
          <div className="flex items-center justify-between gap-3">
            <p className="text-[13px] font-semibold uppercase tracking-[0.12em] text-brick lg:text-sm">
              {formatLongDate(schedule.date)}
            </p>
            <div className="-my-3">
              <CommentsSheet count={commentThread.count}>
                <Comments thread={commentThread} />
              </CommentsSheet>
            </div>
          </div>
          <h1 className="mt-1.5 text-[40px] font-extrabold leading-[1.02] lg:mt-1.5 lg:text-4xl lg:leading-none">
            {headerTitle(hall, meal)}
          </h1>
          <AverageRating average={average} totalVotes={votes} failed={ratingsFailed} />
        </div>

        {/* Phone only: pick the menu or the ratings list (desktop shows both). */}
        <div className="px-5 pb-1 pt-2.5 lg:hidden">
          <SegmentedTabs
            label="View"
            options={["Menu", ratingsLabel]}
            value={phoneView === "menu" ? "Menu" : ratingsLabel}
            onChange={(option) => setPhoneView(option === "Menu" ? "menu" : "ratings")}
          />
        </div>

        {/* Scrolls on its own. tabIndex lets keyboard users scroll it with the arrow keys. */}
        <div
          role="region"
          aria-label="Menu sections"
          tabIndex={0}
          data-scrolling={scrolling}
          onScroll={handleScroll}
          className={`row-start-3 grid content-start gap-3 overflow-y-auto px-3.5 pb-6 pt-3.5
                      lg:col-start-2 lg:row-span-3 lg:row-start-1 lg:gap-4 lg:border-l lg:border-line lg:p-6
                      ${phoneView === "ratings" ? "max-lg:hidden" : ""}`}
        >
          {menuLoading ? (
            <p className="py-6 text-center text-ink-soft">Fetching menu...</p>
          ) : sections.length === 0 ? (
            // Shown whether Bowdoin has no menu or the fetch failed (the console says which).
            <p className="py-6 text-center text-ink-soft">No menu found</p>
          ) : (
            <>
              {mains.length > 0 && (
                <div className="flex items-center justify-between gap-3 px-2 lg:px-0">
                  <p className="text-[13px] font-semibold uppercase tracking-[0.12em] text-ink-soft">
                    {mainsOnly ? "Today's main dishes" : "Full menu"}
                  </p>
                  <button
                    type="button"
                    aria-expanded={showFullMenu}
                    onClick={() => setShowFullMenu((v) => !v)}
                    className="min-h-11 rounded-full border border-ink px-4 text-[15px] font-medium"
                  >
                    {showFullMenu ? "Show main dishes only" : "View full menu"}
                  </button>
                </div>
              )}
              {mainsOnly ? (
                <div className="space-y-1.5 px-2 py-1 lg:px-0">
                  {mains.map((dish, i) => (
                    <p key={i} data-testid="main-dish" className="flex items-center gap-2.5 font-heading text-lg font-semibold leading-[1.9] text-ink">
                      <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rotate-45 bg-brick" />
                      {dish}
                    </p>
                  ))}
                </div>
              ) : (
                sections.map(({ category, items }, index) => (
                  // The index is part of the key because two stations can share a name.
                  <section key={`${category}-${index}`} className="menu-section rounded-xl px-2 py-2.5 lg:rounded-[14px] lg:px-4 lg:py-3.5">
                    <h2 className="mb-1.5 border-b-2 border-ink pb-1 text-xl font-semibold lg:mb-2 lg:pb-[5px] lg:text-[22px]">
                      {category}
                    </h2>
                    <ul className="text-base leading-[1.7] lg:text-[17px] lg:leading-[1.75]">
                      {items.map((item, i) => <li key={i}>{item}</li>)}
                    </ul>
                  </section>
                ))
              )}
            </>
          )}
        </div>

        {/* Everyone's ratings: wide left column on desktop (under the title), its own phone view otherwise. */}
        <div
          data-testid="ratings-panel"
          className={`row-start-3 mb-6 mt-4 min-h-0 overflow-y-auto px-3.5 lg:col-start-1 lg:row-[3/5] lg:mb-6 lg:px-0
                      ${phoneView === "menu" ? "max-lg:hidden" : ""}`}
        >
          {/* The key starts it fresh on a new day, so a failed load can't leave yesterday's list on screen. */}
          <AllRatings key={schedule.date} hall={hall} meal={meal} refreshKey={refreshKey} />
        </div>

        {/* Fixed: your rating. The bottom padding grows where the iPhone's home bar would cover it. */}
        <footer className="bg-panel px-5 pb-[max(18px,env(safe-area-inset-bottom))] pt-3.5 shadow-[0_-6px_12px_-8px_rgba(35,31,32,0.35)]
                           row-start-4 lg:col-start-2 lg:mb-6 lg:mt-4 lg:rounded-2xl lg:p-4 lg:shadow-none">
          <StarRating activeTab={hall} meal={meal} day={day} onSubmitSuccess={handleSubmitSuccess} />
        </footer>
      </div>
      </>
      )}
    </div>
  );
}

export default DiningHallMenu;
