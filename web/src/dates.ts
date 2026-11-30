const dateFormat = new Intl.DateTimeFormat("en-US", {
  year: "numeric",
  month: "long",
  day: "numeric",
  timeZone: "UTC",
});

// A YYYY-MM-DD date from the API, such as "2026-11-22", as "November 22, 2026".
// The date is a day on the calendar, not a moment, so this formats midnight UTC
// on that day in UTC. Formatting it in the browser's time zone would show the
// day before anywhere west of UTC.
export function formatDate(date: string): string {
  return dateFormat.format(new Date(`${date}T00:00:00Z`));
}

const shortDateFormat = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

// A YYYY-MM-DD date as "Nov 22", for tight spaces such as the schedule's
// column headings. Formatted in UTC, as formatDate() is.
export function formatShortDate(date: string): string {
  return shortDateFormat.format(new Date(`${date}T00:00:00Z`));
}

const longDateFormat = new Intl.DateTimeFormat("en-US", {
  weekday: "long",
  year: "numeric",
  month: "long",
  day: "numeric",
  timeZone: "UTC",
});

// A YYYY-MM-DD date with its weekday, as "Sunday, December 6, 2026", so a
// leader picking a Sunday sees it's one. Formatted in UTC, as formatDate() is.
export function formatLongDate(date: string): string {
  return longDateFormat.format(new Date(`${date}T00:00:00Z`));
}

// The next `count` Sundays as YYYY-MM-DD, counting today if it's a Sunday,
// the same Sundays the API's schedule covers (api/src/dates.ts). "Today" is
// the browser's date, which can differ from the server's near midnight (#79).
export function nextSundays(today: Date, count: number): string[] {
  const day = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  day.setDate(day.getDate() + ((7 - day.getDay()) % 7));

  const sundays: string[] = [];
  for (let i = 0; i < count; i++) {
    const month = String(day.getMonth() + 1).padStart(2, "0");
    const date = String(day.getDate()).padStart(2, "0");
    sundays.push(`${day.getFullYear()}-${month}-${date}`);
    day.setDate(day.getDate() + 7);
  }
  return sundays;
}
