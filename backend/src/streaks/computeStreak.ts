/** A user's rating streak, as sent by GET /api/users/me/streak. */
export type Streak = {
  /** Consecutive rated days ending today, or ending yesterday if today is not rated yet. */
  current: number;
  /** The longest run of consecutive rated days ever (never less than `current`). */
  longest: number;
  /** Whether today is one of the rated days (false = "rate today to keep it"). */
  ratedToday: boolean;
};

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Turns a 'YYYY-MM-DD' calendar day into a whole day number (days since 1970-01-01).
 * Reading the string as UTC midnight is safe here: it is a date with no time and no zone, and UTC has
 * no daylight saving, so consecutive days always differ by exactly 1.
 * @param day A 'YYYY-MM-DD' string.
 * @returns The day number.
 */
function dayNumber(day: string): number {
  return Math.round(Date.parse(`${day}T00:00:00Z`) / DAY_MS);
}

/**
 * Computes the current and longest streak of consecutive rated days.
 * Grace rule: if today is not rated yet but yesterday is, the streak is still alive (it only breaks once a whole day passes with no rating).
 * @param days The user's rated days ('YYYY-MM-DD', New York calendar days); any order, duplicates allowed.
 * @param today The server's current day from dayKey(); days after it are ignored.
 * @returns `{ current, longest, ratedToday }`.
 */
export function computeStreak(days: string[], today: string): Streak {
  const todayNum = dayNumber(today);
  // Dedupe and sort ascending; drop days in the future so they can't inflate anything.
  const nums = [...new Set(days.map(dayNumber))].filter((n) => n <= todayNum).sort((a, b) => a - b);

  // One pass: `run` is the length of the run ending at nums[i].
  let longest = 0;
  let run = 0;
  for (let i = 0; i < nums.length; i++) {
    run = i > 0 && nums[i] === nums[i - 1] + 1 ? run + 1 : 1;
    longest = Math.max(longest, run);
  }

  // After the loop, `run` is the run ending at the last (newest) rated day. It is the current
  // streak only if that day is today or yesterday.
  const last = nums.at(-1);
  const ratedToday = last === todayNum;
  const current = last !== undefined && last >= todayNum - 1 ? run : 0;
  return { current, longest, ratedToday };
}
