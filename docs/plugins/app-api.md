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

Memory, knowledge, bots and skills follow in P46-03.

## Giving a bot the operations

A bot holds an operation by listing its name in `capabilities.native` of its BOT.md, like any capability. A bot that only creates its own skills lists `skills.propose` and nothing else of this plugin. An operation is not in a bot's tool list unless it is granted **and** the run has an asker.

## Adding an operation

One file in `src/ops/`: the name, a description written for a model, the strict argument schema, the method and route, how the arguments become the request, the card for a risky one, and what the model is told back (cut short). Add it to `src/ops/index.ts`; the manifest, the source and the tests read that list. Test it in `test/app-api.test.ts` as an admin, as someone who may not, and (if risky) through approval.
