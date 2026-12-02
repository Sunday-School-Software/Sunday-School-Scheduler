# Sunday-School-Scheduler
The Sunday School Scheduler is a web app designed to help a Sunday School presidency coordinate Teacher schedules quickly and efficiently so that every lesson is covered.

**Status**: the MVP (Milestone 2) is deployed: leaders build the 4-Sunday schedule and add people, teachers confirm or ask for a substitute, and leaders get an email for every response. A ward pilot runs on Dec 6 and Dec 13 (see the [milestones](https://github.com/Sunday-School-Software/Sunday-School-Scheduler/milestones) and [#50](https://github.com/Sunday-School-Software/Sunday-School-Scheduler/issues/50)). See [known issues](docs/known-issues.md) for what doesn't work yet.

## Quickstart
You need Git, Node.js 20.19+, 22.13+, or 24+, and Docker. The [quick start](docs/setup.md) takes you from a fresh clone to the app running on your machine, signed in, with the tests passing, in about 10 minutes. No AWS account needed.

After that, the [development guide](docs/development.md) covers the commands, how the code is organized, tests and CI, and the [deployment guide](docs/deployment.md) covers putting the app on a server in AWS.

## Contributing
Looking to become a contributor? See the [contributing guide](CONTRIBUTING.md) for guidance on where to start.
The [project board](https://github.com/orgs/Sunday-School-Software/projects/2) shows what's being worked on now.

## Roadmap
See the [roadmap](docs/roadmap.md) for what comes after the December MVP, what was cut from it, and where you can help.

## License
I chose the GNU Affero General Public License (AGPL) v3.0 for this project.

The AGPL v3 license keeps all the major advantages of an open source project; it allows others to view, copy, modify, contribute to, and share the code freely. It even allows people to sell the code as a product, provided that the source code remains available. However, it does not allow distribution of the code or any of its derivatives without using the same license. If anyone uses AGPL code on another project, that project also has to use the AGPL license. This is slightly less permissive than something like MIT in the fact that it doesn't allow people to use it in a closed-source or proprietary project. AGPL, as opposed to GPL, also applies these restrictions to code hosted on a server, which would include most of my project's code.

See the full license [here](LICENSE).
