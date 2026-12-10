# Final Project Report: Sunday School Scheduler
This is a report for Sunday School Scheduler as the final project of CS 452.

## Project Summary
Sunday School Scheduler is a web app designed to help a Sunday School presidency coordinate teacher schedules quickly and efficiently so that every lesson is covered. Built for my own ward, this app handles automatic communication to teachers and presidency members via email whenever an assignment is made or a response to an assignment is recorded. It provides a central place for Sunday School leaders to keep track of the teaching schedule and see the coverage of each class, as well as an efficient way for teachers to see and respond to their teaching assignments.

For more information, see [the README](../README.md).

## Diagrams
For up-to-date diagrams and design information, see [the design document](./design.md).

## Demo Videos
Demo videos can be found [here](https://drive.google.com/drive/folders/1DpI-gYPFDLGeuweYmNv3snWr1rHbVHdf?usp=sharing).

## What I Learned
My main focus for this project was learning how to create and maintain an open source project that welcomes new contributors and fulfills a helpful purpose for real people. This includes some main areas of learning:
1. How to document an open source project in a way that welcomes new contributors and streamlines the contribution process.
2. How to interview and find real needs that can be solved by software, and design a system to meet those needs.
3. How to enumerate and mitigate a project's technical risks early, plan milestones, and estimate feature completion time in order to get a minimal working model deployed as fast as possible and plan for future iterations beyond that.

For more details on what I learned after Milestone 1, see [my retrospective](./retrospective.md).

## Does this project integrate with AI?
No. The app in its current form does not use AI, although future AI integrations are definitely possible. Some ideas would be an MCP server to allow leaders and teachers to interface with the app through an agent, or AI-powered suggestions on who to assign as a substitute. If lesson planning and communication become part of the app in the future, AI could be integrated into those as well.

## How did I use AI to build this project?
I used AI lightly for editing and experiments in the design stages of the project, then used it much more heavily to implement planned tasks in a manageable, human-reviewable way. As per this project's standards, every PR has been human-reviewed. My current workflow involves using custom skills I've created to implement issues using Claude Code or Codex, often prompting them to teach and interview me about concepts and design decisions along the way, then reviewing the code they create. I've also automated checks such as testing and linting, and I hope to more fully automate the project in the future.

## Why this project is interesting to me
I've been a Sunday School teacher for a while, and I've known multiple Sunday School presidents. I wanted to find a way to use software to improve a real process or problem in someone's life, and Sunday School in my ward seemed like the perfect place to start. I'm very interested in using the skills I've learned in computer science for a good purpose outside of just completing schoolwork.

## Explanation of technical details
The docs contain many examples of details regarding performance, concurrency, authentication, etc. For starters, see [the design document](./design.md) and [the data model](./data-model.md).
