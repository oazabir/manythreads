# Bots operate the app (Phase 46)

Owner, 2026-12-05: "Allow brain bot to make use of app API to automate operations. For ex, add user, lock user, unlock user etc user management, channel management, memory management, knowledge management, bot creation, existing bot modification, a bot to create its own skills, brain bot to manage skills."

Owner decision (asked, 2026-12-05): **the bot acts with the rights of the person who asked, and only the risky operations wait for a person's approval.** Reversible operations run at once.

## Why this is not a new kind of power

Today the Brain only reads ("you never act"), a destructive capability can never be granted to a bot, and `bots/`, `skills/`, `routines/` and `TEAM.md` change only through a proposal that a lead or admin applies. Nothing here widens that:

- The bot never holds rights of its own. Each operation is one of the platform's existing API routes, called **as the person who asked**, so that route's own role check and row-level security decide. A member who asks the Brain to lock a user is refused by the same code that refuses the member's own click.
- A run without an asker (a schedule, a webhook, a routine, a live call) is offered none of these tools.
- Nothing is hard-deleted by any operation: people are locked, channels archived, skills and bots changed by proposal, knowledge bases are left alone.
- A change to `bots/` or `skills/` is a **proposal**, as now. It is applied at once only when the asker may apply it (a lead of the team, or a workspace admin for adding a bot) **and** a person approved the operation; otherwise it waits as a proposal for a lead.

## Parts

1. **The door** (`packages/server/src/act-door.ts`, SDK `ctx.api`, manifest extension `api.act`). The server can call one of its own routes in-process as a named person. Not a header an outside caller can send: each call mints a one-time secret that never leaves the process, valid for seconds, for one method and one route template. The request the route sees is that person's, carrying the run id, so audit and events say who and through which run.
2. **The operations** (plugin `app-api`, a tool source). One typed tool per operation, each its own capability (non-destructive), granted by name in a bot's `BOT.md`. The catalog lives in `@manythreads/shared` (Zod) so the tool's schema and the call's check are one definition. Each operation says whether it is `free` or `approval`; an approval card names what will happen in plain words.
3. **The groups.** People (`people.list`, `people.invite`, `people.set_role`, `people.lock`, `people.unlock`), channels (`channels.list`, `create`, `rename`, `archive`, `unarchive`, `add_member`, `remove_member`), memory (`memory.concepts`, `memory.confirm`, `memory.deprecate`), knowledge (`knowledge.list`, `create_base`, `add_url`, `remove_source`), bots (`bots.list`, `bots.read`, `bots.propose`), skills (`skills.list`, `skills.read`, `skills.propose`).
4. **The Brain** gets the read operations and the free ones; its instructions say it acts only when asked, only through these tools, and says what it did and what is waiting for approval. A bot that creates its own skills holds `skills.propose` and nothing else of this plugin.

## Risk

| Operation | Runs | Why |
|---|---|---|
| list, read | at once | reads, as the asker |
| `people.lock`, `people.unlock`, `channels.*`, `memory.confirm`, `memory.deprecate` | at once | reversible |
| `people.invite`, `people.set_role`, `knowledge.create_base`, `knowledge.add_url`, `knowledge.remove_source`, `bots.propose` and `skills.propose` with `apply: true` | after approval | changes a live bot or skill at once |
| `bots.propose`, `skills.propose` (a plain proposal) | at once | the proposal and its diff are the review: a lead applies it |

An admin changes which wait for approval with `approvals.needsApproval` in the bot's definition, as for any capability.
