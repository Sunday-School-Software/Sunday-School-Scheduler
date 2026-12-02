# Known issues

What doesn't work yet, as of Milestone 2. Each entry says what happens, when it bites, any workaround, and the issue that tracks it. If you hit something that isn't here, please [open a bug report](https://github.com/Sunday-School-Software/Sunday-School-Scheduler/issues/new/choose).

## Throwaway corners

These are temporary on purpose. Don't build on them as if they were the real thing.

### "The next 4 Sundays" is a 28-day window on the server's date

- **What happens:** the dashboard shows assignments from today through 28 days from today, using the server's clock. Near midnight, a class can show up a day early or late, and the window can include a fifth Sunday.
- **When it bites:** near midnight, and whenever today is a Sunday (the window then includes today's Sunday plus the next four).
- **Workaround:** none needed for the demo or the pilot.
- **Tracked in:** [#79], with time zones on the [roadmap](roadmap.md).

### Every failure shows the same error message

- **What happens:** any failed request (a server error or no response) shows "Something went wrong. Please try again.", whatever the cause.
- **When it bites:** when the database or the network is down.
- **Workaround:** try again. Saving the same status twice is safe.
- **Tracked in:** the [roadmap](roadmap.md#3-specific-error-messages-idea). The generic message came from [#40] and [#41].

## Deliberate cuts

### Leader roles are set by hand

- **What happens:** there's no admin screen yet. Everyone who signs up, and everyone a leader adds, is a teacher. Until someone is made a leader (or admin) by hand, nobody can build the schedule, and teachers' responses are saved without emailing anyone: the dashboard warns that the presidency wasn't emailed.
- **When it bites:** setting up a new ward or presidency, and locally, where the seed script makes no leaders.
- **Workaround:** in the table, change the Person's `role` to `leader` and the start of its `gsi1sk` from `teacher#` to `leader#` (see the [data model](data-model.md)).
- **Tracked in:** [admin on the roadmap](roadmap.md#5-admin-accounts-and-roles-in-the-app-planned).

### Signing out doesn't stop a copied token from working

- **What happens:** after `POST /api/logout`, Cognito rejects the access token, but the API checks tokens itself, against the pool's signing keys, without asking Cognito. So the API accepts the token until it expires: up to 1 hour in AWS, or 24 hours in cognito-local.
- **When it bites:** only if someone copied the token before the user signed out.
- **Workaround:** none needed for the demo or the pilot. Asking Cognito on every request would end the session at once, but it makes every request slower and counts against Cognito's request limits.
- **Tracked in:** [#77].

### `npm install` reports vulnerability warnings

- **What happens:** with the current lockfiles, `npm audit` reports about 26 moderate advisories in both `api` and `web`, plus a critical `cross-spawn` advisory in each and a high `ws` advisory in `web`. They come from development tools and their dependencies, including Jest, ESLint, `typescript-eslint` and Vite. The exact counts and severities can change as npm's advisory database changes.
- **When it bites:** when you install dependencies by following the [quick start](setup.md).
- **Workaround:** these advisories are in development dependencies; `npm audit --omit=dev` finds none, so they don't affect the packages the app runs with. Don't run `npm audit fix --force`: it can make breaking changes, including the Jest downgrade reported in [#116].
- **Tracked in:** [#116], which answers [#85].

## Open bugs

### A teacher added by name gets a second Person when they sign up

- **What happens:** a new account links to an existing Person only by email. If a leader added a teacher by name only and then the teacher signs up, the account gets a new teacher Person with no assignments, and the leader's list shows the name twice.
- **When it bites:** when a teacher signs up after a leader added them without an email. No screen can add an email to an existing Person.
- **Workaround:** have the teacher sign up first, then assign their account. If it already happened, reassign their classes to the new Person and delete the old one from the table. Reassigning resets each class to pending and emails them, so record their response again if they'd already confirmed.
- **Tracked in:** no issue yet. The pilot works around it ([#50]).

### The dashboard is cut off on narrow screens

- **What happens:** on phone and small tablet widths, the right edge of the page (the Sign out link and the right side of each assignment card) is cut off.
- **When it bites:** on a phone, or in a narrow browser window.
- **Workaround:** scroll sideways.
- **Tracked in:** [#86].

### Keyboard focus is lost after answering

- **What happens:** after you confirm or ask for a substitute with the keyboard, the button you pressed goes away and focus jumps to the top of the page.
- **When it bites:** for keyboard and screen reader users, on every answer.
- **Workaround:** press Tab to move back down to the card.
- **Tracked in:** [#91].

[#40]: https://github.com/Sunday-School-Software/Sunday-School-Scheduler/issues/40
[#41]: https://github.com/Sunday-School-Software/Sunday-School-Scheduler/issues/41
[#50]: https://github.com/Sunday-School-Software/Sunday-School-Scheduler/issues/50
[#77]: https://github.com/Sunday-School-Software/Sunday-School-Scheduler/issues/77
[#79]: https://github.com/Sunday-School-Software/Sunday-School-Scheduler/issues/79
[#85]: https://github.com/Sunday-School-Software/Sunday-School-Scheduler/issues/85
[#86]: https://github.com/Sunday-School-Software/Sunday-School-Scheduler/issues/86
[#91]: https://github.com/Sunday-School-Software/Sunday-School-Scheduler/issues/91
[#116]: https://github.com/Sunday-School-Software/Sunday-School-Scheduler/issues/116
