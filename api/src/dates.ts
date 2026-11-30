// Dates as YYYY-MM-DD strings, the format docs/data-model.md stores and sorts.
// The windows use the machine's local date, the "server's date" that the dashboard's
// 28-day window is measured from (#37).

// A range of days, first and last included.
export interface DateWindow {
  from: string;
  to: string;
}

const WINDOW_DAYS = 28;

// "The next 4 Sundays" on the dashboard: today through 28 days from today
// (#37). Measuring it in the ward's time zone is #79.
export function assignmentWindow(today: Date): DateWindow {
  const last = new Date(today.getFullYear(), today.getMonth(), today.getDate() + WINDOW_DAYS);
  return { from: localDate(today), to: localDate(last) };
}

// The next `count` Sundays, counting today if it's a Sunday.
export function nextSundays(today: Date, count: number): string[] {
  const day = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  day.setDate(day.getDate() + ((7 - day.getDay()) % 7));

  const sundays: string[] = [];
  for (let i = 0; i < count; i++) {
    sundays.push(localDate(day));
    day.setDate(day.getDate() + 7);
  }
  return sundays;
}

// A date as YYYY-MM-DD in the machine's local time zone. toISOString() would
// give the UTC date, which is a day off in the evening in the Americas.
export function localDate(day: Date): string {
  const month = String(day.getMonth() + 1).padStart(2, "0");
  const date = String(day.getDate()).padStart(2, "0");
  return `${day.getFullYear()}-${month}-${date}`;
}

// Whether `date` is a real day on the calendar, written YYYY-MM-DD, that falls
// on a Sunday. It's read in UTC, where midnight on that day stays that day.
export function isSunday(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return false;
  }
  const day = new Date(`${date}T00:00:00Z`);
  // An impossible date such as 2027-02-30 either is invalid or rolls over into
  // the next month, so it doesn't come back as the same string.
  return !Number.isNaN(day.getTime()) && day.toISOString().startsWith(date) && day.getUTCDay() === 0;
}
