# Polar Plate: System Design Decisions

A personal learning log. Each entry: what we were deciding, the options, trade-offs, what we chose and why.
Newest decisions go at the bottom. Kept untracked on purpose (not committed).

---

## 1. Where the menu scrape happens, and how often
- **Problem:** `backend/routes/menu.js` launched a full headless Chromium on every page load.
- **Options:**
  - **A. Scrape in the browser / cache in localStorage.** Cons: scraping can't run in a browser (CORS), and localStorage only helps one browser.
  - **B. Scrape on every request (status quo).** Pros: always fresh, no storage. Cons: seconds per request, hundreds of MB, hammers Bowdoin's site.
  - **C. Scrape once per day on the server and store it (materialization).** Pros: fast reads, polite to the source, menus become data for history/stats. Cons: needs storage and a "when to refresh" rule.
- **Chosen:** C.
- **Concept:** *materialization*, caching.

## 2. When to refresh: cron vs get-or-scrape
- **Options:** (a) midnight cron job; (b) get-or-scrape on first request of the day (cache-aside), optionally pre-warmed by an external cron.
- **Trade-offs:** free-tier servers sleep, so a cron can silently not run; the site may publish late. Cache-aside needs a **single-flight lock** so simultaneous first requests don't all scrape (*cache stampede*).
- **Chosen:** get-or-scrape + single-flight lock (built in Step 1).

## 3. Redis cache?
- **Chosen:** not yet. ~6 small menus/day read from Postgres takes milliseconds. History, stats and comments need durable storage anyway. Add Redis only if measurements show a need.
- **Would differ at scale:** thousands of requests/second on hot data.

## 4. Dates: UTC vs Bowdoin's day
- **Bug:** `new Date().toISOString().slice(0,10)` is UTC; after ~7-8pm ET it is already "tomorrow".
- **Chosen:** one `dayKey()` helper (`America/New_York`, uses `Intl` so DST is handled by the platform), computed on the **server**; never trust a date sent by the client.

## 5. Database: Mongo vs Supabase Postgres
- **Options:** keep MongoDB; Postgres (Supabase).
- **Why Postgres:** the data is relational (users <-> meals <-> ratings); we'll want joins and aggregates (history, weekly best/worst, streaks) and database-enforced rules (UNIQUE, CHECK, foreign keys).
- **Chosen:** Supabase used as **managed Postgres** (+ Storage later). Express stays the only API. Own JWT auth for now (revisit Supabase Auth in Step 5).
- **Trade-off:** vendor dependence is small, because it's plain Postgres and we can move.

## 6. ORM: Drizzle
- **Options:** raw SQL; Prisma; Drizzle.
- **Chosen:** Drizzle + drizzle-kit migrations. Schema is TypeScript (typed queries), SQL stays visible (good for learning), light runtime.
- **Concept:** *migrations* = version-controlled structure changes; `drizzle/meta/*` is the tool's bookkeeping.

## 7. IDs: UUIDs
- **Options:** auto-increment integers vs UUIDs.
- **Chosen:** UUIDs (`gen_random_uuid()`). Pros: not guessable/enumerable, safe to create anywhere. Cons: bigger, not sortable by creation.

## 8. Menu items as JSONB on the meal row
- **Options:** normalized `menu_items` table vs JSONB.
- **Chosen:** JSONB `[{category, items[]}]`. We only ever read a whole menu; no per-dish queries yet. **Cost of changing later:** moderate (a migration + backfill) if dish-level features appear.

## 9. Data model: `users`, `meals`, `ratings`
- Ratings point at a `meals` row (identity) instead of loose `hall/meal/date` strings, so comments, favorites and stats can attach to the same meal.
- `meals` is also the daily menu cache. `UNIQUE (service_date, hall, meal_type)`.
- `ratings`: `UNIQUE (user_id, meal_id)`, `CHECK` score 0.5-5.0 in half steps.
- `meals.created_at` (not `scraped_at`): consistent naming; `items IS NULL` already means "not scraped yet". If we need scrape time, add a column in Step 1.
- `users.password` holds a bcrypt hash (named "password" by choice; commented in schema).

## 10. Race conditions: check-then-act vs atomic upsert
- **Problem:** `findOne` then `save` (old rating code) can create duplicates when two requests interleave (*TOCTOU*).
- **Options:** app-level lock; transaction with SELECT; **let the database arbitrate**.
- **Chosen:** UNIQUE constraint + one atomic `INSERT ... ON CONFLICT DO UPDATE` (rating) / `DO NOTHING` + select (meal). Tested with 10 concurrent calls.
- **Concept:** *idempotent upsert*; correctness enforced in the DB, not the app.

## 11. Layering: routes -> services -> repositories (dependency injection)
- **Problem:** `server.js` is a monolith mixing schemas, auth, routes.
- **Chosen:** repositories take a `db` argument (`createUserRepository(db)`), so tests use Docker Postgres and production uses Supabase; swapping databases touches one layer. Domain errors (`UserAlreadyExistsError`, `InvalidScoreError`) keep Postgres codes out of routes.
- **Trade-off:** a little more ceremony than calling the DB from routes; pays off at the next DB/cache change.

## 12. TypeScript: gradual migration
- **Options:** big-bang rewrite vs gradual (`allowJs`).
- **Chosen:** gradual; all new code TS, convert old files when a step touches them. Run via `tsx` (no build step).

## 13. Testing: Vitest, tests-first, real Postgres, one `tests/` folder
- **Vitest** over Jest: native TS/ESM, fast.
- **Real Postgres in Docker** (port 54329) vs an in-memory fake (PGlite) or mocks: tests exercise real constraints, upserts and concurrency. Cost: Docker must be running. Tests run one file at a time (they share a DB).
- **Test location:** next to code vs one folder. **Chosen:** one `backend/tests/` folder mirroring `src/` (you wanted everything in one place). Cost: must keep structure in sync.
- **Rule:** write tests first, watch them fail for the right reason, then implement (see CLAUDE.md).

## 14. Row-level security (RLS) on every table
- **Problem:** Supabase auto-exposes tables through a public REST API. With RLS off, anyone with the public key could read `users` (including hashes).
- **Chosen:** enable RLS with **no policies** = public API denied. Express connects as the DB owner, which bypasses RLS. Defence in depth.

## 15. Emails stored lowercased
- **Chosen:** lowercase on write and on lookup, so `A@x.edu` and `a@x.edu` are one account. Cost: original casing is lost (acceptable for emails).

## 16. Supabase connection: Session pooler
- **Options:** direct connection (IPv6 only on free tier), session pooler (port 5432), transaction pooler (6543, needs `prepare: false`).
- **Chosen:** session pooler. Works over IPv4 and behaves like a normal connection.

## 17. One-time Mongo -> Postgres migration: users only
- **Decisions:** keep the 120 users and their bcrypt hashes unchanged (nobody resets a password); **discard old ratings** (new rating system, loose strings, UTC dates); new UUIDs (old ObjectIds not needed since ratings dropped).
- **Design:** pure `planMigration` (easy to test) + transactional `migrateUsers` (all-or-nothing) + thin CLI. Idempotent (re-run skips existing), `--dry-run`, counts-only output so no emails/hashes reach the terminal.
- **Result (2026-11-12):** 120 read, 120 inserted; a re-run inserted 0 and skipped 120.
- **Gotcha:** old app used database `fansDB`, not Mongo's default `test`.
- **Cleanup (2026-11-16):** the script, its tests and the `mongoose` dev dependency were deleted once the data was in Postgres and Mongo was no longer used. The code is still in git history (`d53ef82`) if it's ever needed.

## 18. Moving routes onto Postgres: `createApp({ db, secretKey })` + supertest (done)
- **Problem:** `server.js` creates the app and starts listening in one file, so tests can't call it without a real server and the real Mongo.
- **Options:** (a) test against a running server over HTTP; (b) export an app *factory* that takes its dependencies (DB, JWT secret) and test it in-process with supertest; (c) mock the repositories in route tests.
- **Chosen:** (b). Same dependency-injection idea as the repositories (#11); real Postgres catches real bugs; (c) would only prove we called the mock.
- **Behaviour kept the same (Step 0 is a move, not a redesign):** URLs, request/response shapes, status codes and messages. The frontend still sends `hall`/`meal`/`date`; the route finds or creates the `meals` row. Server-side `dayKey` comes in Step 2.
- **Deliberate changes:** invalid input now returns 400 (bad date, non-numeric or out-of-range score, non-string fields) instead of a 500; GET routes never create meal rows (`findMeal` is read-only); old JWTs holding Mongo ObjectIds get 404 instead of crashing the DB query (users just log in again; same password).
- **Trade-off:** `listRatingsForMeal` now also returns the rating `id`, because the frontend uses `_id` as a React key.

## 19. Input validation: zod at the API boundary
- **Options:** hand-written `if (!x)` checks (what the old code did) vs a schema library (zod).
- **Chosen:** zod. One schema says what a valid body is (types, non-empty, real calendar date), and bad input becomes a 400 instead of a 500 or a surprising DB error. It also rejects objects such as `{"$ne": null}` where a string belongs (a classic injection trick against Mongo; harmless in Postgres but still a bug). The plan already named zod for the frontend forms, so we reuse the same library.
- **Trade-off:** one more dependency.

## 20. Where each concern lives (routes -> auth service -> repositories)
- `routes/*` parse input (zod) and shape responses; `auth/authService.ts` owns bcrypt + JWT; repositories own SQL. Only `app.ts` wires them together, and only `server.ts` reads env and starts listening.
- **Why:** each layer can be tested or swapped alone (for example Supabase Auth later touches `authService` only).
- **Errors:** domain errors (`UserAlreadyExistsError`, `LoginError`, `InvalidScoreError`) become 4xx in routes; anything unexpected reaches one app-wide handler that logs the details and returns a generic 500 (never leak internals).
- **Old `server.js` retired.** Mongoose was kept only for the one-time migration script and was removed together with it on 2026-11-16 (see #17).

## 21. Menu source: Bowdoin's JSON endpoint instead of scraping (Step 1a, chosen: design 2)
- **How we found it (2026-11-12):** the dashboard showed "HTTP 500" for menus. The old Playwright scraper waits for the elements `#u48` / `#u49`, but the live page now builds `#uthorne` / `#umoulton`, so it times out. Reading the page's own script (`/_files/js/dining-menu.js`) showed that Bowdoin's page does not scrape anything: it calls `https://dining-menu.bowdoin.edu/menu/<YYYY-MM-DD>/<thorne|moulton>/<meal>`, which returns JSON `[{course, course_sort, items:[{item, sort_order, ...}]}]`. One test request confirmed it works.
- **Options:** (1) fix the Playwright selectors; (2) call the JSON endpoint with `fetch`; (3) JSON plus a Playwright fallback.
- **Chosen: 2.** Why it is better:
  - **Lighter overhead:** no headless Chromium (hundreds of MB, seconds per request, a browser process to crash or leak) and no `playwright install` step on every machine or deploy. One small HTTPS request instead.
  - **More resilient:** the page's HTML is a presentation detail that the school redesigns at will (that is exactly what broke us). The JSON is the data the page itself is built from, so it changes far less often. Parsing JSON also means we read named fields instead of guessing at element ids and tag order.
  - **Politer:** a few small requests per day instead of loading a full page, scripts and images every time.
  - **Simpler to test:** the parser is a pure function of JSON; real responses are saved as fixtures.
  - Option 1 would break again at the next redesign; option 3 keeps all the Chromium cost for a fallback we would rarely use and have to maintain.
- **Cost / caveat:** it is an undocumented endpoint on the school's site and can change without notice. Mitigations: isolate it in one module, validate the shape of every response and fail loudly on a mismatch, send an honest User-Agent, use timeouts and retries.
- **What to show (agreed):** copy the courses Bowdoin's own page shows: Soup, Salads, Main Course, Starches, Vegetables, Display, Desserts, Deli, Grab and Go (anything else, such as "Salad Bar" or a course named "null", is hidden). If a course is missing that day, we simply don't show its header (they don't serve it); if it has items, we show the header and the items.
- **Error vs empty (agreed):** Bowdoin returns an error (network failure, timeout, 5xx) -> the user sees "Error fetching menus". Bowdoin returns an empty list -> "No menu found". These are different situations and must never be mixed up.

## 22. Concurrent requests and retries: single-flight, no cooldown (Step 1, chosen)
- **Problem:** several students open the app at the same moment, before today's menu is stored. Without protection every request calls Bowdoin (a *cache stampede*).
- **Options:**
  - **A. Nothing:** each request fetches. Simple, but N students = N calls, and an outage makes it worse.
  - **B. Single-flight (request coalescing):** keep a map of fetches currently running, keyed by (date, hall, meal). A request that arrives while one is running waits for the *same* result instead of starting its own. When it finishes (success or failure) the entry is removed.
  - **C. Single-flight + cooldown:** also remember a failure/empty result for a minute or more and answer instantly without calling Bowdoin.
- **Chosen: B.** It fixes the real problem (simultaneous requests) with a few lines (a `Map` of in-progress Promises). Waiters share the first request's outcome, including a failure; the first request has already retried with backoff, so repeating that immediately would only hammer the site. The next request *after* it finishes tries again, which is the "retry later" behaviour.
- **Why not C yet:** at about 120 users, an outage costs at most one retry series every few seconds. A cooldown adds timers and state that must be tested and explained. Add it if logs show Bowdoin being hit too often. At larger scale or on several servers, the in-progress map and any cooldown would move to shared storage (Redis or the database), because each server only knows about its own requests.
- **Owner's reasoning (agreed):** the owner proposed single-flight first (a second request waits for the first fetch instead of starting another); the one refinement is that waiting requests share the first request's *failure* too, rather than each retrying. Tests: 10 simultaneous requests -> one attempt per hall, all 10 get the same result or the same error.
- **Empty menu:** not stored permanently (menus can be posted late); it is simply fetched again on the next request, also coalesced.

## 23. Menu pipeline layout and what "no menu" looks like (Step 1)
- **Layers (each testable alone):** `parser.ts` (pure JSON -> categories, applies the course show-list, throws `MenuFormatError` on a changed shape) -> `menuClient.ts` (one HTTPS call, timeout, 3 attempts with backoff on network/5xx errors, honest User-Agent, `fetch` injected in tests) -> `menuService.ts` (get-or-fetch from the `meals` table + single-flight) -> `menuRoutes.ts` (`GET /api/menus/:meal`, same response shape as before, date from the server's `dayKey()`).
- **Finding:** when Bowdoin has no menu (unserved meal, far-future date) the endpoint answers **HTTP 404** `{"message":"Resource not found"}`, not an empty list. We treat 404 and `[]` as "no menu found" (shown as an empty menu, never stored), and everything else that fails as "Error fetching menus" (HTTP 502).
- **Partial results (owner's choice):** the two halls are independent. If one fails, the other is still returned and stored, and the response carries `errors: {Moulton: "unreachable" | "format_changed"}` (present only on failure) so the backend reports the *real reason* while the frontend can simply show "No menu found". Only when both halls fail does the route answer 502 "Error fetching menus" (with the same `errors`). This is *graceful degradation*: one broken source shouldn't take down the whole page. Retrying later re-fetches only the hall that failed.
- **Risk:** a 404 is also what a *changed URL* would return, so a site change could look like "no menu" forever instead of an error. Mitigation: log every 404 with its URL so it's noticed; revisit if it ever happens.
- **What is stored:** only non-empty menus, in `meals.items`. A stored menu is final for that day. Empty or failed fetches store nothing, so the next request tries again.
- **Old scraper removed (done):** `routes/menu.js`, the `playwright` dependency and the `postinstall` browser download are gone.

## 24. Meal tabs: the server says which tabs exist and which opens first (Step 2, chosen: A1)
- **Problem:** the browser clock picked the meal (`pickMeal()`), the choice never updated, and it jumped to "tomorrow" after 8 pm.
- **Options:** (A1) new endpoint `GET /api/menus/schedule` -> `{date, meals, defaultMeal}`; (A2) add those fields to `GET /api/menus/:meal` (circular: you must already know a meal to learn which meals exist); (A3) rewrite `pickMeal()` in the browser (wrong device clock = wrong tabs; rules untestable without a frontend test setup).
- **Chosen: A1.** *Single source of truth on the server.* The rules are one pure function `getSchedule(now)` (`backend/src/menus/schedule.ts`) tested at every boundary, weekends and both daylight-saving days.
- **Rules:** weekdays Breakfast (12a-10a) / Lunch (10a-5p) / Dinner (5p-midnight); weekends Brunch (12a-5p) / Dinner (5p-midnight). America/New_York via `Intl`. No next-day jump. The two hall tabs (Thorne, Moulton) are separate and unchanged; meal tabs are a second row, ordered left to right as the server lists them.
- **Trade-off:** one more request on page load. **At larger scale:** cache the response; it only changes at 10 am and 5 pm.

## 25. Ratings use the server's day, not a client date (Step 2, chosen: B1)
- **Problem:** the client sent `date` (built from UTC), so evening ratings landed on tomorrow, and the server trusted it. Also any `hall`/`meal` string created a `meals` row.
- **Options:** (B1) server ignores the client and uses `dayKey(now)`; (B2) POST sends a `mealId` from the schedule; (B3) client echoes the schedule date and the server checks it.
- **Chosen: B1.** Smallest change that fixes the bug. The date field is removed from the rating API entirely (POST body, `/user` query, stats query); the all-ratings route moved from `/:hall/:meal/:date` to `/:hall/:meal/all`.
- **Known trade-off:** someone who opens Dinner at 11:58 pm and submits at 12:01 am rates the *next* day's Dinner. Rare at ~120 users; B2 is the stricter fix if it ever matters.
- **Follow-up (code review):** a rating POST is only accepted for a meal the schedule serves that day (no Lunch on a Saturday, no Brunch on a weekday), checked against `getSchedule(now).meals`, so the tabs and what can be rated share one source of truth. GET routes create nothing, so unserved meals there just return empty results. `getSchedule` also takes its date from `dayKey` so there is one definition of "Bowdoin's day".
- **Also:** zod allow-lists (`hall`: Thorne/Moulton; `meal`: Breakfast/Brunch/Lunch/Dinner) so unknown values return 400 and create no rows.

## 26. Half-star input: a quick double-click, timed by us (Step 3, chosen)
- **Problem:** the DB and API already accept 0.5 steps; only the UI (whole stars) blocked them.
- **Options:** (a) click the left or right half of a star (the first agreement; what MUI `Rating` and most premade libraries do); (b) the browser's native `dblclick` event; (c) our own timing of two `click` events; (d) a toggle on every second press.
- **Chosen: (c).** One click = full star; a second click on the same star within 400 ms = half star; a slow second click is just a new single click. Why not (a): splitting a star with a fingertip is hard on phones (the owner's accessibility concern). Why not (b): `dblclick` is unreliable on touch screens (double-tap zoom) and cannot be triggered by keyboard; timing clicks works for mouse, touch and Enter/Space. Why not (d): a saved 4-star rating would turn into 3.5 on one tap.
- **Design:** the rule is a pure function `nextScore` that receives the time as an argument, so tests need no real waiting. Stars are real `<button>`s (keyboard and screen readers), with a hint line under them.
- **Premade components:** none implements "double-click for half", so the custom component stays (rewritten in TypeScript).
- **Also:** bad scores now return a clear 400 message; the frontend got its first test setup (Vitest + Testing Library + happy-dom; jsdom failed on Node 20.18).
- **Trade-off:** the 400 ms window is a guess; if users find it too tight, it is one constant.

## 27. Faster rating save: ONE database round trip (chosen: one statement, performance over readability)
- **Problem:** Submit took ~0.67 s. `POST /api/ratings` ran up to 4 queries one after another (insert meal, select meal, upsert rating, read average), each a network round trip to Supabase.
- **Why not `Promise.all`:** the queries depend on each other (the rating needs the meal id; the average must include the new rating), so they can't run in parallel. The only way to cut time is fewer statements.
- **Options:** (A) measure only; (B) 2 statements (CTE for meal + rating, then the existing average query); (C) 1 statement that also computes the average.
- **Step 1, chosen B** (4 -> 2 trips): the owner measured it and found it clearly faster.
- **Step 2, chosen C** (2 -> 1 trip) at the owner's request: **performance was deliberately chosen over readability** for this one hot path. The statement (`ratingRepository.rateMeal`) is long and harder to read than B. To pay for that, it carries a block comment listing exactly which steps run (`m`: find/create meal, `r`: save rating, `o`: sum of everyone else's ratings, plus the final SELECT that adds this user's new score), so what it does is documented even if the SQL is dense.
- **Why the average is computed that way:** all steps of one statement see the same snapshot, so the step that sums cannot see the rating just written. We sum everyone *else's* ratings and add the new score in the final SELECT (average = (others' total + new) / (others' count + 1)).
- **Details:** the score is validated before touching the DB, so a bad score can't create a meal row. The meal insert uses a no-op `DO UPDATE` because `DO NOTHING` returns no row when the meal exists.
- **Trade-offs:** (1) harder to read and change; (2) a rating saved by someone else at the same instant may be missing from the returned average, corrected on the next read (harmless at ~120 users); (3) each rating briefly locks its meal row (6 rows/day, irrelevant here).
- **Tests:** exactly 1 SQL statement for the save per POST (counted through a Drizzle logger; since Step 5 the test expects 2 because the auth check adds one, see #29); the returned average/count match `getMealStats`; re-rating replaces the user's own score; 10 concurrent calls leave one meal row.
- **Kept:** `getMealStats` stays because the GET stats route and the future stats page (Step 7) use it. The older `upsertRating` and `getOrCreateMeal` became unused and were deleted.
- **Where the time really goes:** locally each round trip crosses the internet to Supabase; deployed in the same region as the database a trip costs a few ms. Optimistic UI was rejected (could show success for a failed save).

## 28. Frontend look: "Hubbard" brick theme, Tailwind tokens only (Step 4, chosen)
- **Problem:** the UI was plain: teal on a light-blue gradient (not Bowdoin), hall tabs positioned over the title, Bowdoin colors defined only inside the dark-mode media query.
- **How we chose:** instead of describing options in words, 8 phone mockups were built on a Claude Design canvas (not in the repo) and compared; the owner picked #1 "Hubbard" and asked for desktop too. Mockups are throwaway HTML, so the real build must be matched to them by hand (the cost of this approach).
- **Chosen look:** brick red `#9B2822` (Bowdoin's own color; first-year housing is "the Bricks", old halls like Moulton are red brick) over cream `#F6F0E4`; near-black `#231F20` text. The header has a running-bond brick pattern drawn in pure CSS (no image) and a small polar-bear SVG mark. Everything else stays plain.
- **Fonts:** Fraunces (headings) + Public Sans (everything you read), exactly as in the canvas boards. (An earlier build used Cormorant + IBM Plex from a misremembered note; the owner saw it did not match the mockups, so the build was redone from the canvas files themselves.)
- **Layout:** the title, hall/meal tabs, average stars and "Your rating" stay put; only the menu sections scroll (flex column with `min-height: 0` on the scroll region, not absolute positioning, which would cover the last items). Section outlines appear only while scrolling (a quiet period of ~900 ms after the last scroll event).
- **Skill review:** the `frontend-design` skill lists cream + serif + warm accent as a common generated look; kept on purpose because the brief (Bowdoin brick) pins the accent. Its other advice is applied: no tracked all-caps eyebrow above the title (the date is plain sentence case), no emoji, no gradient washes, visible keyboard focus, reduced motion respected.
- **Styling approach:** colors, fonts, radii go in the Tailwind `@theme` block in `globals.css` (one styling system); the unused hero CSS and `home.module.css` are deleted.
- **Tabs:** two accessible tab rows (hall, then meal), one Tab stop each, arrow keys move; the header reads "<Hall> <Meal>" (e.g. "Thorne Breakfast").
- **Built (2026-11-17), then redone to match the canvas:** the real `.dc.html` files were read and copied (brick header with hall tabs shaped like folder tabs, pill meal tabs, title + stars under them, tan "Your rating" panel; from 1024px a left column beside a two-column scrolling menu). the outline quiet period is 1000 ms; `useSchedule` re-asks the server when the tab regains focus so a page left open overnight moves to the new day; the "Welcome, name" greeting was dropped.
- **Trade-offs:** fixed top and bottom bars use ~560 px of a 667 px-tall small phone, so the menu area is small there (to be checked at 375x667 and tightened if needed).

## 29. Revoking old logins: a `tokenVersion` counter checked on every request (Step 5, chosen A)
- **Problem:** a JWT is valid until it expires (7 days), so after a password change an old (maybe stolen) token kept working, and the `username` inside it went stale after a rename.
- **Options:** (A) `users.token_version` column + the auth middleware loads the user and compares; (B) move login to Supabase Auth (big rewrite, migrate 120 users' hashes, vendor lock-in on login); (C) 15-minute access tokens + refresh tokens (most code, still needs a lookup to revoke).
- **Chosen A** (concept: *token revocation with a version counter*). A password change does `token_version + 1` in SQL; a token whose claim differs from the row is rejected with 403. A deleted user's token, or an old Mongo-id token, is rejected the same way.
- **Details:** tokens issued before this change have no claim and count as version 0, so nobody was logged out on deploy. A rename does not revoke tokens. `req.user.username` now comes from the DB, so it is never stale (the claim inside the JWT can still be old; nothing server-side reads it).
- **Trade-off (cost):** one extra primary-key lookup per authenticated request. A rating save is now 2 statements (auth check + the single save statement), and its test says so. At larger scale this version could be cached (Redis is where it would go) or we would switch to C.
- **Cheaper lookup (review follow-up):** the check uses `findSessionUserById`, which selects every column except the password hash, and stores `email` and `createdAt` on `req.user`, so `GET /me` no longer looks the user up a second time (1 statement instead of 2) and the hash is never in memory for an ordinary request.
- **Frontend logout on 403:** `lib/authFetch.ts` wraps `fetch` for protected routes: it adds the Bearer token, and on a 403 removes `authToken` and goes to `/login`. Without it a revoked device kept showing the dashboard with failing requests for up to 7 days. (A 401, "no token", is not treated this way; `withAuth` already sends tokenless visitors to /login.)
- **Tests:** `tests/routes/tokenRevocation.test.ts` and the new repository tests (`updateUsername`, `updatePasswordHash`, `findSessionUserById`).

## 30. Avatars: a letter circle with a color from the user id, no uploads (Step 5, chosen)
- **Problem:** profiles need a picture, but the owner pays only for backend hosting (GitHub Education pack for the rest).
- **Options:** (1) uploads to Supabase Storage via Express (cost, file validation, security review, moderation); (2) generated identicon patterns; (3) first letter of the username in a circle, color picked from the user id (chosen).
- **Why 3:** free, nothing stored, nothing to attack, already what `UserBadge` shows. The color comes from a small fixed palette in the brick/cream theme, chosen by hashing the user id, so two "A" users look different (matters for comments in Step 9; the API must return the author's id there). Bio was dropped for the same reason: nobody needs it.
- **Account menu:** the header circle is a *disclosure* button (`aria-expanded`), not a full ARIA menu: it has three items, and a disclosure is simpler to make accessible. Closes on Escape, outside click, focus leaving, and route change; Log out lives in it (and still works if loading the user fails). The page re-mounts the badge after a rename (`key`) so the new name shows.
- **Confirm before saving (username and password forms):** options were a browser `confirm()` popup (off-theme), an inline two-step in the card (chosen), or a modal (most code, needs a focus trap). Save/Change password only validates; a prompt in the card (`ConfirmPrompt`) asks "Change your username to ...?" / "Change your password?" and only Confirm sends the request. The boxes are `readOnly` meanwhile (not `disabled`: the form library drops disabled fields' values), the prompt takes focus itself with no button pre-selected, and Cancel keeps what was typed.
- **Where stats live:** everyone's stats (most rated, least rated, lowest rated meal of the week) go on the main dashboard (Step 7); personal stats and history go in the profile (Steps 6 and 8).

## 31. Credential rules and rate-limiting password changes (Step 5 slice 2, chosen)
- **Rules (one place: `backend/src/users/credentialRules.ts`):** username 3-20 chars of letters, digits, `_`, `-`; password 8-72 bytes (bcrypt silently ignores bytes past 72, so a longer one would be only partly checked). Used by registration, rename and password change. Login is NOT checked, so older accounts with weaker credentials still get in. The register form mirrors the rules for friendly errors; the server is the authority.
- **Status codes:** rename to a taken name is 409; a wrong current password is 400 (not 403, because 403 means "your token was revoked" and the frontend logs people out on it via `authFetch`, see #29). A successful password change returns a fresh token, since it revokes the caller's old one too (#29).
- **Rate limit (`express-rate-limit`):** 5 failed password changes per user per 15 minutes, then 429. Concept: *rate limiting*; it stops someone holding a stolen token from guessing the current password. Keyed by user id, not IP (shared dorm wifi must not lock people out); only a wrong current password counts (not successes, not format errors like a too-short new password, which are caught before any password is compared).
- **Two changes at once:** `updatePasswordHash` only applies if the stored hash is still the one the current password was checked against (`WHERE password = <old hash>`), so of two simultaneous requests one wins and the other gets "Current password is incorrect", instead of both succeeding and the version being bumped twice.
- **Trade-off / scale:** the counters live in server memory, so they reset on restart and are not shared between servers. Fine for one server; at scale use a shared store such as Redis.
- **Not changed (DON'T FIX):** usernames stay case-sensitive (`Alice` and `alice` can coexist).

## 32. Favorites = pinned meals, max 3, in their own table (Step 6, chosen)
- **Problem:** users can pin their favorite rated meals to the top of their history.
- **First idea, dropped:** unlimited favorites (a star) plus a separate pin (max 3). The owner wanted one idea: a favorite IS a pin, max 3.
- **Options for storage:** (A) a `favorites` table (user, meal, `slot` 1-3) (chosen); (B) `is_favorite` columns on `ratings`. A is a separate concept with its own lifecycle and easy to extend later; B couples preference to the score and is hard to split out.
- **Only rated meals:** `add` inserts only if the user has a rating for the meal (404 from the route otherwise). Deleting a rating deletes the favorite in the same statement.
- **The 3 limit lives in the database:** `slot` is required, 1-3 (`CHECK`), and `UNIQUE (user_id, slot)`, so a 4th row or a repeated slot is refused even if two requests race. Alternatives: a trigger counting rows (more code) or counting in app code (racy). Concept: *constraint-enforced invariant*.
- **Racing for one slot:** `add` takes the lowest free slot in one statement; if two requests pick the same slot, the database rejects one (unique violation) and we retry.
- **A 4th favorite is rejected with 409** ("remove one first") instead of silently replacing the oldest.
- **Favorites sort first**, in slot order, whatever the chosen sort, so they appear on page 1 only.
- **Delete rating** (`DELETE /api/ratings/:mealId`) removes the user's score, so the meal's average changes; it asks for confirmation in the UI.
- **Menu preview:** each history row shows only the "Main Course" dishes (`lib/mainDishes.ts`), with "View full menu" per row; the full menu is already in the history response (`meals.items`).
- **Migration history:** 0003 created the table with a nullable `pin_slot`; 0004 changed it to a required `slot` (the table was empty).

## 33. History pagination: offset + limit (Step 6, chosen)
- **Options:** offset/limit (chosen) vs keyset (cursor) pagination.
- **Why offset:** one user has at most a few hundred ratings, the UI wants sorting by score and a total count, and keyset makes both awkward. Query: `?sort=newest|highest|lowest&limit=1-100&offset>=0`, default 30; returns `{entries, total}`. Ties break by meal day then rating time so pages stay stable.
- **Cost:** two statements (the page and the count, run together) plus the auth lookup, tested to stay at 3 or fewer.
- **At larger scale:** with millions of rows per user or infinite scroll, switch to keyset pagination (offset gets slower the deeper you page).

## 34. Look and layout polish after trying Step 6 (chosen by the owner from mock-ups)
- **Hall tabs:** the unselected folder tab gets a faint cream fill (`bg-cream/15`, 25% on hover) so it reads as a tab instead of text floating on the brick. Options compared: a darker "back folder", an outline, the translucent fill (chosen).
- **All ratings:** desktop shows it in the left column (between the average and "Your rating") with the menu scrolling on the right; below 1024px a "Menu | Ratings (n)" switch shows one at a time. One `AllRatings` is in the page and CSS (`max-lg:hidden`) hides one below the breakpoint, so the ratings are fetched once (a JS "is desktop?" hook would flash the wrong layout on first paint and could fetch twice). Rejected: ratings under a scrolling menu (nested scroll traps the thumb on phones), a switch on desktop too.
- **Tab keys are by position:** `SegmentedTabs` keys buttons by index, because the "Ratings (n)" label changes when votes load and a label-keyed button was replaced mid-click, swallowing the click.
- **History dishes:** main dishes are menu-card lines (heading font, brick diamond bullet); the full menu adds the other categories as labelled chips. No emoji or photos (a keyword guess would be wrong sometimes; images cost money).
- **Favorite tile:** a favorite is marked on the tile itself with a brick outline and a round star "pin" badge on the corner. No separate Favorites section (the owner felt it took away from the normal ratings); the server already sorts favorites first, so they stay at the top of page 1. Rejected: tinted tile, solid brick tile, bookmark ribbon.
- **Favorite badge star is yellow** (`--color-gold` #F2B705 in the theme block, used only here) so the star stands out on the brick circle. **History sorts:** Newest, Oldest, Highest, Lowest (all keep favorites first).
- **Bug found by the owner:** All ratings did not show in the desktop left column. Cause: `lg:gap-12` also set a 48px gap between every grid ROW; with 4 rows that is 144px, which left the ratings panel almost no height on a normal laptop window. Fixed with `lg:gap-x-12` (columns only) and a test.
- **Toasts:** default 2.5 s (was 1 s); error toasts in the history menu 4 s so "remove one first" can be read.
- **Ratings-first dashboard (layout 5E, replaces the narrow left-column ratings above):** the owner felt All ratings was too small for the app's main purpose. Compared: three columns (info | menu | ratings), the old centered layout with the menu across and ratings full-width below, and ratings-first (chosen). Desktop grid is `1.35fr | 1fr`: left = title/average + All ratings (names in 2 columns, with a 5-to-1 star count bar chart on top); right = the menu, then "Your rating". The menu opens on **main dishes only** (`mainDishes()`, as on the history page) with a "View full menu" toggle; a hall with no "Main Course" shows the full menu with no toggle; the toggle resets when the hall or meal changes. The breakdown counts a half-star score toward the star it rounds up to (4.5 is a 5) so the counts add up to the total. The phone layout (Menu | Ratings switch) is unchanged.
- **5E fixes after the owner's browser check:** the page drops its 1120/1216px max-width caps (header, meal tabs, content) and uses the full window width, so All ratings gets the room shown in the mock-up; the All ratings card stretches to the full height of its panel (`min-h-full`); "Your rating" gets a 16px gap above it so it no longer sits flush against the scrolling menu. Trade-off: on very wide monitors lines get long; a larger cap (e.g. 1600px) is the fix if that bothers anyone.
- **Bug: All ratings still short with empty space below it.** `lg:row-span-2` compiles to the shorthand `grid-row: span 2 / span 2`, which overrode the panel's `row-start-3`; the browser then auto-placed the panel in rows 2-3 and left row 4 of the left column empty. Fixed with one explicit range, `lg:row-[3/5]`. Lesson: the unit tests check class names (the test DOM has no real CSS), so they could not see this; measuring the layout in headless Chrome with the dev server's compiled CSS found it.
- **Rating rows, style A1 (owner's pick from 5 styles + 3 number variants):** each rating is a small white card with a letter avatar, the username, five stars (half stars drawn) and the number after them; no more "4.5 / 5". The caller's own card gets a "You" tag. **How "You" works:** `GET /api/ratings/:hall/:meal/all` (already login-only) adds `isMine` to each row; the server compares the rater's id with the caller's and **never sends user ids** (tested). Rejected: sending ids and comparing in the browser (exposes ids), or fetching `/api/users/me` again and comparing usernames (an extra request). Avatars use one sand color, not the per-user palette, because the palette is keyed by user id, which this list does not have.

## 35. Rating animations: always-on breakdown, star burst, sliding bars (Step 6.5, chosen)
- **Breakdown always shows** the 5★-1★ rows (zeros and empty bars when nobody rated); under the line: "No ratings yet." or the list.
- **While a new hall/meal loads, the bars keep the old numbers** until the new ones arrive (the list below says "Loading ratings..."), so the bars slide from one hall's numbers to the next. A failed request sets everything to 0, so the wrong hall's data can't stick. Rejected: reset to 0 on every load (bars flash empty, even after your own submit).
- **Bars slide with a CSS transition** on `width` (700 ms, ease-out): a bar that gains grows left to right, one that loses shrinks right to left. Concept: CSS transitions. At larger scale prefer animating `transform: scaleX()` (GPU, no layout work per frame); for 5 small bars `width` is clearer.
- **Star burst on submit:** 12 brick-red stars (thin cream outline so they show while crossing the brick button) pop out of the Submit button in a ring and fade. Fires **only after the server confirms the save** (never celebrate a failed save). Skipped entirely when the user has "reduce motion" on (`prefers-reduced-motion`). Rejected: `canvas-confetti` (new dependency, generic look).
- **Changed: CSS keyframes → Web Animations API.** The first version used `@keyframes` in `globals.css`. The running dev server kept serving an old `globals.css`, so the stars had no position or animation and sat stacked in a column inside the button. Now `StarBurst` animates each star with `element.animate()` and inline styles, so it depends on no stylesheet. Lesson: for one self-contained component, keep its motion inside the component; check the CSS the server actually serves before blaming the code.
- **Tests:** the owner chose not to require new tests for this polish; existing tests were kept passing (one changed because the agreed behavior changed).

## Planned / open
- Comments: validate with zod, rate limit, never `dangerouslySetInnerHTML`.
