# app-api

What a bot can ask the app to do for the person it is talking to (PLAN P46, [plan](../plans/bots-operate-the-app.md)): add and lock people, run channels, keep memory and knowledge, propose bots and skills. Package `packages/plugins/app-api`. Owner decision (2026-12-05): **the bot acts with the rights of the person who asked, and only the risky operations wait for approval.**

## How a call goes

```
person ─ asks ─▶ bot run (conversation or mention) ─ tools/call people.lock ─▶ gateway ─▶ broker (is it granted?) ─▶ this source
                                                                                         │ approval: 'always'? → a card in Approvals; a second person decides
                                                                                         ▼
                                                  ctx.api.call(as the asker, PATCH /api/workspace/members/:personId)  ◀ the app's own route
```

- Each operation is **one of the app's own routes**, offered as a typed tool and called **as the person who asked** through the server's door ([security.md](./security.md#calling-the-servers-own-api-as-a-person-apiact)). The route's validation, role check, row-level security, rate limit and events apply as for that person's own click. A member who asks the Brain to lock someone is refused by the same code that refuses the member.
- **A run nobody asked is offered none of them.** `offered` answers an empty list unless the run's trigger is a `conversation` or a `mention` and it has an asker; a call from any other run is refused again at call time.
- **A person locked while a run is open stops acting** at once: the door checks the asker is an active member before every call.
- **Nothing is deleted for good.** People are locked, channels archived; bots and skills change by proposal. No operation is tagged destructive, which is why a bot may be granted them.
- `rehearsal` runs (the bot page's Test, the Workshop) make no write: the gateway holds every write and says it was not done.
- The gateway removes the arguments `personId`, `space`, `spaces` and `ownerPersonId` from every tool, so a model cannot name whose space to read. The people tools therefore call their argument `person`.

## Approval

Each operation says `approval: 'never'` (runs at once) or `'always'` (waits as a card in the team's Approvals inbox, with a sentence that names what will happen). The platform's own rule applies: **the person who asked cannot decide their own request**, so a risky operation needs a second person (a lead of the team or an admin). An admin can hold more operations by listing them under `approvals.needsApproval` in the bot's definition, as for any capability. The approved call runs once, as the person who asked.

| Operation | Runs | Route |
|---|---|---|
| `people.list` | at once (read) | `GET /api/workspace/members` |
| `people.invite` | after approval | `POST /api/invitations` (the link is never shown to the bot) |
| `people.set_role` | after approval | `PATCH /api/workspace/members/:personId` |
| `people.lock`, `people.unlock` | at once | `PATCH /api/workspace/members/:personId` |
| `channels.list` | at once (read) | `GET /api/teams/:slug/channels` |
| `channels.create`, `update`, `archive`, `unarchive`, `add_member`, `remove_member` | at once | the channel routes |
| `memory.concepts` | at once (read) | `GET /api/teams/:slug/memory/concepts` |
| `memory.confirm`, `memory.deprecate` | at once | `POST …/memory/concepts/:path/confirm` and `/deprecate` |
| `knowledge.list` | at once (read) | `GET /api/teams/:slug/knowledge` |
| `knowledge.create_base`, `knowledge.add_url`, `knowledge.remove_source` | after approval | the knowledge routes |
| `bots.list`, `bots.read`, `skills.list`, `skills.read` | at once (read) | the bots roster and the repo's tree and blob routes |
| `bots.propose`, `skills.propose` | a plain proposal at once; `apply: true` after approval | `POST /api/teams/:slug/proposals` |

**Bots and skills are proposals.** `bots/` and `skills/` change only through a proposal that a lead of the team applies (a workspace admin, to add a bot): that rule is kept. `bots.propose` and `skills.propose` file the proposal in the name of the person who asked, with the proposals plugin's own checks (the strict BOT.md parser, the size limit, the open-proposal limit); the proposal itself, with its diff, is the review, so a plain one needs no card. `apply: true` is the one-step "propose and apply" that only a lead or an admin has, and it changes a live bot or skill, so it waits for a second person. The answer says whether the asker could apply it (`canApplyNow`), so the bot never promises a change that a lead still has to make.

**The team.** Every operation that works inside a team takes an optional `team` (its slug). Left out, it means the team the bot belongs to. The workspace Brain belongs to none, so it is told to ask which team.

## Giving a bot the operations

A bot holds an operation by listing its name in `capabilities.native` of its BOT.md, like any capability. A bot that only creates its own skills lists `skills.list`, `skills.read` and `skills.propose` and nothing else of this plugin; it then drafts a skill for the person it is talking to, who or whose lead decides whether it becomes one. An operation is not in a bot's tool list unless it is granted **and** the run has an asker.

## Adding an operation

One file in `src/ops/`: the name, a description written for a model, the strict argument schema, the method and route, how the arguments become the request, the card for a risky one, and what the model is told back (cut short). Add it to `src/ops/index.ts`; the manifest, the source and the tests read that list. Test it in `test/app-api.test.ts` as an admin, as someone who may not, and (if risky) through approval.
