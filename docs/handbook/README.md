# MLLB Handbook

Last verified: 2026-11-12 against d45f489

This handbook explains how the MLLB (Major Little League Baseball) app works and why it is built the way it is. It is written for people: a developer joining the project, a reviewer, or the product owner checking a decision.

It exists to keep **comprehension debt** low. Every feature adds code; the handbook makes sure understanding keeps up with it.

> This is a folder of Markdown files for now. Each page is meant to become one wiki or Confluence page later, so the pages are self-contained and avoid repo-only tricks (see [Writing style](#writing-style)).

## Pages

| Page | Answers |
|---|---|
| [Overview and glossary](overview.md) | What is MLLB, who uses it, and what do the baseball and league terms mean? |
| [Architecture](architecture.md) | How is the code organised, and how do the main flows work end to end (auth, onboarding, league context, scoring)? |
| [Tech stack](tech-stack.md) | What are we built on, which versions, and what is each piece for? |
| [Decision log](decisions.md) | Why did we choose X over Y? Each significant decision, with its date and what it costs. |
| [Data model](data-model.md) | What tables, views and functions exist, how do they relate, and which migration made them? |
| [Permissions](permissions.md) | Who can do what, and where is each rule enforced (database, app, or both)? |
| [Testing](testing.md) | How do I run the app and every test suite, and what has to be checked by hand? |
| [Production runbook](production.md) | How do I put the web app on the internet, and what do I do when something in production needs attention? |

## Where else to look

| Location | What it is | Audience |
|---|---|---|
| `docs/handbook/` (here) | Durable explanation of how the system works now | Everyone |
| `docs/superpowers/specs/` | Design specs written before each phase; the record of intent at the time | Builders |
| `docs/superpowers/plans/` | Task-by-task build plans for each phase | Builders |
| `docs/portfolio/` | Portfolio pack: case study, personas, features, storyboards with screenshots, ERDs | Presenting the project |
| `docs/HANDOFF.md` | Current build status and what's next; for resuming work | Builders |
| `supabase/migrations/` | The schema as executable SQL; the final authority on the database | Builders |

When the handbook and the code disagree, **the code is right and the handbook is a bug**. Fix the page.

## Keeping it current

The handbook is updated **in the same change as the code it describes**, not afterwards. A change isn't done until its handbook pages are.

| If a change… | …update |
|---|---|
| adds or changes a migration (table, column, view, function, policy, trigger) | [Data model](data-model.md), and [Permissions](permissions.md) if access rules moved |
| changes who can do what, in the DB or in `src/lib/permissions.ts` | [Permissions](permissions.md) |
| adds a dependency, upgrades a major version, or changes build/runtime config | [Tech stack](tech-stack.md) |
| makes a choice someone could reasonably question later | [Decision log](decisions.md): add an entry |
| adds a route, a provider, a `src/lib` module, or changes a main flow | [Architecture](architecture.md) |
| changes how to run, seed, or test anything, or adds a manual check | [Testing](testing.md) |
| changes the deploy or backup workflows, the production secrets, or the hosting setup | [Production runbook](production.md), and [Tech stack](tech-stack.md) ("Web hosting") |
| changes the seed logins or data (`supabase/seed.sql`, or the demo seed in `supabase/seeds/`) | [Testing](testing.md) ("Seed logins", "Demo data" and the manual checks), [Data model](data-model.md) ("Seed data") and the README |
| adds a pgTAP file under `supabase/tests/` | [Testing](testing.md) ("What each suite covers") |
| changes CI (`.github/workflows/ci.yml`) or the commands the root `README.md` names | [Testing](testing.md) ("CI"), and the root `README.md` |
| adds or reshapes a main screen, persona or feature | The portfolio pack (`docs/portfolio/`): features, storyboards and screenshots |
| introduces a new domain term | [Overview and glossary](overview.md) |

A test, `src/lib/__tests__/handbook.test.ts`, enforces the mechanical part. It fails when:
- a migration file name doesn't appear in the [Data model](data-model.md) page;
- a `public` database function (as left by all migrations, in order) isn't named on that page;
- a `public` view isn't named on that page; or
- a page listed in the "Pages" table above doesn't exist.

It runs in `npm test`. "Named" means the name appears on the page as a whole word; the test does not check that the description is right, does not flag documented items that were later dropped, does not check `private.*` helpers, and does not follow `alter … rename`. Everything else is enforced by review: every task review and phase review checks that the handbook pages above were updated.

## Writing style

- **Plain language first.** Explain what something is for before how it works. Define a term the first time it appears, or link to the glossary.
- **Self-contained pages.** Each page must make sense pasted into a wiki on its own. Link to other pages by name, as well as by relative link.
- **Point at the source of truth.** End each page with a "Sources" list of the files the page describes, so readers can check it and maintainers know what to re-read.
- **Say when it was last checked.** Each page starts with `Last verified: <date> against <commit>`. Update it whenever you change the page.
- **Wiki-portable Markdown only.** Use headings, lists, tables, fenced code and Mermaid diagrams. Don't use raw HTML or repo-specific extensions.
- **No secrets.** Never paste keys, tokens or real user data. The one exception is the local seed test accounts (their `@example.test` logins and shared test password), which are published in `supabase/seed.sql` and only exist on a developer's own machine. Local demo keys other than that must not be pasted either; point to the file that holds them.

## Sources

- `docs/handbook/*.md`: the pages listed above; each ends with its own Sources list
- `src/lib/__tests__/handbook.test.ts`: the drift check described in "Keeping it current"
- `AGENTS.md`: the instruction that tells agents to keep the handbook current
- `docs/superpowers/specs/`, `docs/superpowers/plans/`, `docs/HANDOFF.md`, `supabase/migrations/`: the other locations in the table above
