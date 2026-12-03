# Launch Retrospective: Sunday School Scheduler

## What held and what didn't

The three claims from the [MVP plan](mvp-plan.md#4-demo-plan-claims-most-doubtful-first) held. Milestone 1 was built specifically to test how easy it was for a teacher to respond to assignments:

- **Usability:** the UI was simple and intuitive enough for the teacher to navigate on her own. She confirmed one lesson and asked for a substitute on another in under 22 seconds, with no help.
- **Need:** the teacher said she would prefer to use it over responding to text messages. Both results are recorded in the MVP plan's live teacher test, run for [#65].
- **Technical:** the data model worked within DynamoDB's free tier. Every access pattern is a Query or a single-item read or write, with no Scan, on on-demand capacity (see the [access patterns](data-model.md#access-patterns) and [billing](data-model.md#billing) in the data model).

The claims from the [proposal] were less solid. The proposal budgeted 20–25 hours for the whole build, and [design §8](design.md#8-implementation-plan) later estimated Milestone 1 alone at 17.5–19 hours. The [project log](project-log.md) adds up to about 47 hours since the build window opened on Oct 26 (53 counting the design work before it). Going over the budget caused a few things to be cut: [deployment](mvp-plan.md#2-whats-deferred) moved to Milestone 2, and the roadmap lists [what was cut from the MVP](roadmap.md#cut-from-the-mvp). This didn't end up being a huge deal because I was planning to spend free time and time for other classes on the project anyway. Still, code review and other administrative overhead took much longer than I had planned for.

The proposal's spike results held up. Email and deployment were green in the spike, and both worked for real: AWS granted SES production access on Nov 20, and the app now runs on EC2 behind Caddy. SMS was red in the spike, and that held too: texts need a registered toll-free number, which can take up to three weeks to register for, so texts are still on the [roadmap](roadmap.md#7-notifications-by-text-planned) instead of in the app.

Some claims are still open because the pilot ([#50]) hasn't started yet:

- The proposal's success criterion that the Sunday School president uses the app for at least 2 Sundays.
- The proposal's risk that teachers won't create accounts. I built the fallback anyway, so leaders can add a teacher by name, with or without an email, and record responses for them ([#49]).

## What the first version proved and what it didn't

The first version ([Milestone 1](https://github.com/Sunday-School-Software/Sunday-School-Scheduler/milestone/2)) proved that the data model fits in DynamoDB's free tier, that a teacher would prefer the app to answering text messages, and that the UI is intuitive enough for a teacher to use without help. However, this was only tested with one teacher, and she never created an account. More feedback will come from the pilot on [Dec 6][#141] and [Dec 13][#142], which will test account creation ([#139]) and leader tools ([#140]).

The first version did not include the schedule, leader dashboard, emails, or deployment ([deferred to Milestone 2](mvp-plan.md#2-whats-deferred)), so it did not prove any of those. [Milestone 2](https://github.com/Sunday-School-Software/Sunday-School-Scheduler/milestone/3) built and deployed all of them, but no leader has used them yet, so whether the presidency will actually use the schedule is the biggest open question going into the pilot.

The first onboarding test was mostly successful. The docs were all in the correct places and the project board was up to date, but my peer reviewer couldn't finish setup in a few minutes and said the setup guide was much too long and overwhelming ([#96]). In response to that feedback, I split the setup guide ([#120]), keeping the quick-start path in the [main file](setup.md) and moving the detail about [development](development.md) and [deployment](deployment.md) into their own files.

The second onboarding test showed that the split worked. My peer got the project set up from the quick start and marked it as a success.

## What I'd do differently

I built the teacher response flow first because the MVP plan ranked the need claim as the most doubtful: if the teacher had failed, Milestone 2 would have moved email-link answers ahead of leader features. That reasoning was sound, but it left the presidency's side untested until the pilot, the week after the MVP was due. Considering that the schedule dashboard and email notifications were high-priority items (they serve the presidency, the [proposal]'s primary users, and three of the five [design goals](design.md#2-goals-and-non-goals)), I should've planned Milestone 1 around those ([#47], [#48]) instead of the teacher response flow. Next time, I'd at least walk the presidency through a rough version of their screen before the first milestone.

On the process side, I would have started recording hours from the very beginning, so my time estimates would be better informed and the project log more accurate (the hours before Nov 18 were [reconstructed from the commit history](project-log.md#estimated-hours)). I'd also build review time into every issue's estimate instead of treating it as overhead, since it ended up being a big part of most issues.

## Where it goes next

Milestones 1 and 2 leave a lot of room for contributions. Apart from the [known issues](known-issues.md) and [roadmap](roadmap.md) items, the upcoming pilot ([#50]) will tell me what the project is missing and how it can better serve its users. Here are the immediate next steps, in order:

1. Run and report on the pilot ([#141], [#142]).
2. Fix [#143], so a teacher a leader added by name who later signs up doesn't get a second person.
3. Work through the other issues in Ready and Backlog on the [project board](https://github.com/orgs/Sunday-School-Software/projects/2), including the [good first issues](https://github.com/Sunday-School-Software/Sunday-School-Scheduler/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22).
4. Start on the roadmap's ["Next" items](roadmap.md#next).

[proposal]: https://docs.google.com/document/d/19jYz_kN3rfb-afqCQExlSvgMchcfi33fQDmuWVzpjow/edit?usp=sharing
[#47]: https://github.com/Sunday-School-Software/Sunday-School-Scheduler/issues/47
[#48]: https://github.com/Sunday-School-Software/Sunday-School-Scheduler/issues/48
[#49]: https://github.com/Sunday-School-Software/Sunday-School-Scheduler/issues/49
[#50]: https://github.com/Sunday-School-Software/Sunday-School-Scheduler/issues/50
[#65]: https://github.com/Sunday-School-Software/Sunday-School-Scheduler/issues/65
[#96]: https://github.com/Sunday-School-Software/Sunday-School-Scheduler/issues/96
[#120]: https://github.com/Sunday-School-Software/Sunday-School-Scheduler/pull/120
[#139]: https://github.com/Sunday-School-Software/Sunday-School-Scheduler/issues/139
[#140]: https://github.com/Sunday-School-Software/Sunday-School-Scheduler/issues/140
[#141]: https://github.com/Sunday-School-Software/Sunday-School-Scheduler/issues/141
[#142]: https://github.com/Sunday-School-Software/Sunday-School-Scheduler/issues/142
[#143]: https://github.com/Sunday-School-Software/Sunday-School-Scheduler/issues/143
