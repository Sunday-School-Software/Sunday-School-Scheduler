# Project log

Time spent on Sunday School Scheduler.

This project is counting for two classes, so I've already started it.

## Estimated hours

These entries, through 11/17/2026, were reconstructed by AI from the repo's commit history, so their hours are estimates.

| Date | What | Hours |
|---|---|---|
| 10/13/2026 | Created the repo and wrote the project description in the README | 0.5 |
| 10/16/2026 | Drafted the design document | 0.5 |
| 10/20/2026 | Revised the design doc after review, replaced whiteboard photos with Mermaid diagrams, moved the services to a Node backend on EC2 | 2.5 |
| 10/21/2026 | Polished and trimmed the design doc, exported it to PDF, added the license summary, status line and git standards | 3 |
| 10/27/2026 | Added the README quickstart and the code of conduct | 1 |
| 10/28/2026 | Added the bug report issue template and drafted CONTRIBUTING.md | 1.5 |
| 10/29/2026 | Wrote the communication norms, finished CONTRIBUTING.md, added the feature request and PR templates | 2.5 |
| 11/2/2026 | Added the task issue template | 2 |
| 11/4/2026 | Scaffolded the Express API with a health endpoint and documented how to run it | 0.5 |
| 11/6/2026 | Updated the design doc's milestones, scaffolded the React UI | 1.5 |
| 11/7/2026 | Set up Jest tests for the API and UI, wrote the definition of done, the roadmap and the local setup guide | 4 |
| 11/9/2026 | Drafted the MVP plan, designed the DynamoDB single-table data model and its access patterns | 2 |
| 11/11/2026 | Cut the MVP plan to one page, wrote a script that creates the DynamoDB table, started the Cognito user pool script | 3 |
| 11/12/2026 | Finished the Cognito user pool script, wrote a script that seeds teachers and their assignments, added login and logout to the auth service | 2.5 |
| 11/13/2026 | Merged login and logout | 0.5 |
| 11/14/2026 | Verified the caller's token on every API request | 0.5 |
| 11/16/2026 | Built the login screen, the API route that lists a teacher's assignments for the next 4 Sundays (503 when DynamoDB is down), the teacher dashboard, the API route that confirms an assignment, and the dashboard's confirm and request-a-substitute buttons | 7 |
| 11/17/2026 | Revised the communication norms, started this log | 0.5 |
| **Total** | | **35.5** |

## Logged hours

Hours logged as I work, starting 11/18/2026.

| Date | What | Hours |
|---|---|---|
| 11/18/2026 | Researched the cost and setup time for text notifications, planned them as Milestone 3 in the design doc, roadmap and data model, and drafted the issues; planned the EC2 server and wrote the Terraform that creates it, its IAM role, security group and Elastic IP | 1.5 |
| 11/19/2026 | Worked out the server's monthly cost, added a setting that stops the instance when nobody needs the app, and created the production table and server in AWS and checked them | 1 |
| 11/20/2026 | Set up Caddy to serve the app over HTTPS and pointed the domain at the server with a Route 53 record; tested it locally, then put it on the live server at sunday-school.echowebprogramming.click and checked HTTPS, the redirect and page refreshes | 1 |
| 11/20/2026 | Built sign-up (#69): the sign-up and verify-email pages, the API routes and Cognito calls behind them, and a new teacher Person for each new account; tested it end to end against cognito-local and DynamoDB Local, then reviewed the pull request in chunks and ran it locally | 1.5 |
| 11/20/2026 | Requested SES production access so the pilot can email real teachers, and confirmed AWS granted it | 0.25 |
| 11/20/2026 | Broke the Milestone 2 epics for leader emails, building the schedule and teachers outside the app into 16 sized tasks, and added repeating classes to the roadmap | 0.5 |
| 11/21/2026 | Set up SES in Terraform so the app can send email from its domain: verified the domain with DKIM records in Route 53, let the server's role send only from it, and wrote the setup steps, including leaving the SES sandbox; then reviewed the pull request piece by piece | 1 |
| 11/21/2026 | Built the one-command deploy (#44): a script that builds the app, uploads it to S3 and installs it on the server through Systems Manager, a systemd service that restarts the API after a crash and starts it on boot, and rollback when the new version fails its health check; tested it in containers, had it reviewed and fixed what the review found; then created the production user pool, applied the Terraform and deployed it to the live server, fixing two bugs the first real deploy found | 1.5 |
| 11/22/2026 | Built the Email Service (#100): the API's one place that sends email, a plain-text message to every leader through SES from no-reply@ on the app's domain, with a timeout so a hung send can't stall a teacher's click; learned how SES, the SDK's retries and SES mocking work first, then had it reviewed and fixed what the review found | 1 |
| 11/28/2026 | Split the setup guide (#97): a local quick start with a checkpoint at every step, a development guide for contributors and a deployment guide for AWS, with every link to the old sections moved; followed the quick start on a fresh clone to check it, had it reviewed and fixed what the review found | 0.5 |
| 11/28/2026 | Emailed the leaders when a teacher responds (#101): after a teacher confirms or asks for a substitute, the API emails every leader with a link to the app, and the dashboard warns if the email couldn't go out, while the answer stays saved; had it reviewed and fixed what the review found | 1 |
| 11/29/2026 | Let only leaders use leader routes (#102): one check the schedule, class and assignment routes will share, which gives teachers a 403, with tests for a leader, an admin and a teacher; had it reviewed and fixed what the review found | 0.25 |
| 11/29/2026 | Listed the schedule for the next 4 Sundays (#103): a leader-only API route that returns every class, who's teaching it and whether it's covered, tentative or uncovered, with tests for each status and for a teacher getting 403; had it reviewed | 0.25 |
| 11/30/2026 | Showed leaders the schedule (#104): leaders now land on a grid of every class on the next 4 Sundays, by date, each cell colored by whether it's covered, tentative or uncovered and listing each teacher's answer, with links between it and their own assignments; teachers never see it. Added an API route that tells the UI who's signed in; had it reviewed, then changed the list to a grid after trying it locally | 1 |
| 11/30/2026 | Let leaders create a class through the API (#105): a leader-only route that adds a class on a Sunday with the number of teachers it needs, refusing a blank name, a date that isn't a Sunday or fewer than 1 teacher, with tests for each and for a teacher getting 403; had it reviewed and fixed what the review found | 0.25 |
| 11/30/2026 | Let leaders create a class from the schedule (#106): a form under the schedule grid that adds a class on one of the next 4 Sundays, suggests the names already on the schedule and shows the class on the grid without a reload, with the API's message next to the form when it refuses the details; the API now refuses a second class with the same name on a Sunday. Had it reviewed and fixed what the review found, then tried it locally and changed the form after my own review | 1 |
| 11/30/2026 | Let leaders assign and reassign teachers through the API (#107): a leader-only list of everyone for the picker, a route that assigns a person to a class and one that replaces one teacher with another in a single transaction, each new assignment pending; refuses a full class, someone assigned twice, or a missing class or person with nothing changed, with tests for each and for a teacher getting 403; tried it against DynamoDB Local and had it reviewed | 0.5 |
| 11/30/2026 | Let leaders assign and reassign teachers from the schedule (#108): clicking a class on the schedule opens a modal where a leader reassigns any of its teachers or assigns someone to an open slot, leaving out people already on the class; the grid updates without a reload and the API's errors show in the modal. Had it reviewed and fixed what the review found, then tried it locally and changed the inline picker to a modal opened from the card after my own review | 0.75 |
| 11/30/2026 | Emailed teachers when they're assigned or replaced (#109): assigning a teacher emails them with a link to confirm or ask for a substitute, and replacing one also tells the old teacher they're off the class; people without an email are skipped and a failed email never undoes the change, with tests for each email, a missing email and an SES failure; had it reviewed | 0.5 |
| 11/30/2026 | Let leaders add a person through the API (#111): a leader-only route that adds a teacher with no account, with an email or without one, refusing an email someone already has, a blank or over-long name and anything that isn't a plain email address, with tests for each and for a teacher getting 403; tried it against DynamoDB Local and had it reviewed | 0.25 |
| 12/1/2026 | Let leaders add a person (#112): a leaders-only People page lists everyone with their role and has a form that takes a name and an optional email and adds a teacher with no account, who then shows up in the assign picker; the API's message, such as an email someone already has, shows next to the form, with tests for an added person, a 409 and a person without an email. Had it reviewed, then tried it locally and moved the form from the schedule to its own page after my own review | 0.5 |
| 12/1/2026 | Let leaders record a response through the API (#113): a leader-only way to confirm or ask for a substitute on a teacher's behalf, using the same conditional write as a teacher's own response, refusing an invalid status or a teacher who isn't assigned, with tests for each status and for a teacher getting 403 | 0.25 |
| 12/1/2026 | Let leaders record a response from the schedule (#114): the modal a class opens now has Confirm and Request a substitute buttons for each teacher, offering only the answers that differ from the current status, and the grid shows the new status and coverage without a reload; the API's message shows in the modal if it refuses, with presenter tests for a recorded response and an error. Had it reviewed | 0.5 |
| 12/1/2026 | Linked a new account to the person a leader already added (#115): on a new account's first request, the person with the same email gets the account instead of a second person being made; a person who already has an account is never relinked, and two first requests at once still give one person, with tests for each case | 0.5 |
| 12/1/2026 | Set up a local demo environment for UI testing: started DynamoDB Local and cognito-local, created and seeded the development table, made Teacher A a leader, and started the API and Vite dev server | 0.25 |
| 12/1/2026 | Explained the npm install warnings (#116): added the current audit guidance to the setup guide and linked it from both install steps and troubleshooting; confirmed `npm audit --omit=dev` finds no production advisories | 0.25 |
| 12/1/2026 | Kept sign-in shared across tabs by storing the access token in local storage and clearing open tabs on sign-out; added tests for a new tab, cross-tab sign-out and expired tokens, and updated the development guide | 0.25 |
| 12/2/2026 | Brought the design doc's §4 diagrams up to date with the code (#146): the component diagram lists every Auth and User Service call the API makes, the sequence diagram and core flow show the ownership check as the conditional write in `update()` (403 when the caller isn't assigned), and a leader records a response through its own route; added a revision row and re-exported the PDF | 0.25 |
| 12/2/2026 | Wrote the retrospective and fixed some other inconsistincies in the docs (#152). | 1 |
| 12/4/2026 | Made the navbar span the full window width on desktop (#149) so the app name sits at the left edge and the page links and Sign out at the right, while it still wraps on a phone and the page content keeps its width; added a layout test | 0.25 |
| 12/4/2026 | Gave the navbar its own background color (#150): light gray in light mode and dark gray in dark mode, with hover colors one step darker or lighter so they still show, and a lighter focus ring in dark mode so it keeps 3:1 contrast; checked each color pair's contrast and added a layout test | 0.25 |
| 12/4/2026 | Set headings (every h1 and h2) and the app name in a self-hosted serif font, Source Serif 4, defined once as a Tailwind theme variable so no visitor data goes to a font CDN; added a layout test and checked the built CSS | 0.25 |
| 12/4/2026 | Folded a leader's navbar links and Sign out into a menu button on phone-width screens (#155), with aria-expanded and aria-controls, Escape to close and return focus, and closing after a link is chosen; teachers keep Sign out in view with no menu; added layout tests | 0.5 |
| 12/8/2026 | Worked on the demo slides and script for the finals day pitch | 0.5 |
| 12/9/2026 | Wrote the CS 452 final project report | 0.5 |
| **Total** | | **21.5** |
