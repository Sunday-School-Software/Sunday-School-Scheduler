type Env = Record<string, string | undefined>;

const shortDate = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

// A name on one line, so it can't break the subject line.
export const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

// "Nov 22" for 2026-11-22. The date is a day on the calendar, so it's
// formatted in UTC, where midnight on that day stays that day.
export const dayOf = (date: string) => shortDate.format(new Date(`${date}T00:00:00Z`));

// The line that links an email to the app. APP_URL is read on each call, like
// EMAIL_FROM. Without it, the email still goes out, just without the link.
export function appLink(env: Env): string {
  const appUrl = env.APP_URL?.trim();
  return appUrl ? `\nOpen Sunday School Scheduler: ${appUrl}\n` : "";
}
