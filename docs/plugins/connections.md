# connections

A team's links to outside services, and the tools a bot gets from them. A **connection** is a named place (a mailbox, later a code host or a drive) with the credentials that open it, kept sealed. A **grant** says which bot may call which of its tools. This plugin is the **source** those tools come from: the bot's tool list is made of it, and a call is handed to it. It is the first source of tools that is not a built-in capability (PLAN Phase 8, P8-01 and P8-28).

Package: `packages/plugins/connections`. Manifest: `extends: ['tool.source', 'secret.seal', 'event.subscribe', 'event.emit']`, `dependsOn: ['teams', 'bots']`, migrations `connections/0001_connections.sql`; the bots plugin adds `0022_bots_connections.sql` (the `connections` column that carries what a BOT.md asked for). Consumes `bots.bot.loaded`, `bots.bot.removed` and its own `connections.connection.changed`; emits `connections.connection.changed`.
Package: `packages/plugins/connections`. Manifest: `extends: ['tool.source', 'secret.seal', 'event.subscribe', 'event.emit', 'job.register']`, `dependsOn: ['teams', 'bots', 'channels']`, migrations `connections/0001_connections.sql`, `0002_mail.sql` (mail), `0003_person_connections.sql` (a person's own sign-ins) and `0004_mail_hardening.sql` (which claim is behind a run; replies bound to it); the bots plugin adds `0022_bots_connections.sql` (the `connections` column that carries what a BOT.md asked for). Consumes `bots.bot.loaded`, `bots.bot.removed` and `channel.message.posted`; emits `connections.inbox.claimed` (ids only).

## What it is made of

| Piece | What it holds |
|---|---|
| `connections` | One row per connection: `kind` (today `email`), `slug`, `name`, `scope` (`team`, `person` or `workspace`), the team (team scope only), the owner, `status` (`disabled` until credentials are put in and someone turns it on), an optional expiry, an environment tag (`production`, `staging`, `development`, `test`) and `has_credentials` (a yes or no, kept by the database, never the credentials themselves). |
| `connection_grants` | One row per bot and tool: the connection, the bot's actor and the tool name. (It also carries a `needs_approval` column, informational only: the one gate that makes a call wait for a person is `capability_grants.needs_approval`, the broker's row the compile writes beside this one.) A bot has at most one grant per tool, so it is never unclear which connection answers. |
| `connection_secrets` | The credentials, one row per name (`password`, `token`, ...), each a pointer to a sealed secret of the platform's own secret service. |
| `connection_messages` | The **mailbox** of a mail connection (the dummy transport's, see below): one row per mail that arrived (`in`), was sent (`out`) or was saved and not sent (`draft`). |
| `connection_mail_claims` | One row per bot per mail thread: the bot's `inbox` trigger claimed the thread, and one run was opened for it. Remembers the bot's post about the thread (see "The inbox trigger"). |

### Credentials

* Sealed with the same service every other secret uses (`ctx.secrets`, phase 2): envelope encryption, the key outside the database. This plugin keeps no cipher of its own.
* **No read-back.** No route, event, audit line, log line or error text carries a credential, and the API's `Connection` has no field that could (`hasCredentials` says only whether any exist). The only reader is the code that opens the connection for a tool call, and it asks for the credential at the moment it needs it.
* `connection_secrets` has no grant to the application database role at all: a person's or bot's session cannot select it even with a bug in a policy. Only the system role reads it, and only inside one workspace.
* A sealed secret never outlives the row that pointed at it. Deleting a connection through the plugin removes its sealed secrets in the same transaction, and a database trigger on `connection_secrets` (`connection_secrets_reap`, after delete) removes the sealed value of any credential row that goes, including rows that go by cascade when a team, an owner or a workspace is deleted. A test covers the direct, connection, team and workspace paths.

### Who sees and changes what (row-level security, forced on all five tables)

* A **team** connection is visible to the members of that team; a **workspace** connection to workspace admins; a **person** connection to its owner alone. Nothing crosses a workspace.
* Creating or changing a team or workspace connection takes a workspace admin. A person's own connection is theirs to change. The team, scope, owner, kind and slug of a row never change after it is made, and an ordinary session can never set `has_credentials` (a database guard enforces it).
* Grants are visible to the team's members. Only the system writes them (the compile below), so a person cannot grant a bot a tool by writing a row.
* Deleting a connection is a system act. A bot that leaves its team, or is removed, loses its grants with its team membership.

## The tools

A kind says which tools it serves. Today: `email.read`, `email.draft`, `email.send`. All three are declared in the manifest, none is destructive. A tool that deletes outside data is not offered through a connection at all: the compile skips it and the broker never grants a destructive tool. A test (`test/destructive-lint.test.ts`) fails if a destructive tool appears among what a connection serves or in any template bot's `capabilities.connections`.

**Arguments are checked.** Each tool has a strict zod schema in `src/kinds.ts`; the JSON Schema a model is shown is generated from it, and the source parses a call's input with it (unknown field, wrong type, missing field, value past its limit) before any kind sees the input. A refusal is `validation_failed`, names the fields and never repeats a value.

The three `email` tools take these arguments (all strict; anything else is refused):

| Tool | Arguments | What it does |
|---|---|---|
| `email.read` | `query` (words that must all appear in the subject, sender or text), `limit` (1 to 50, default 10), `direction` (`in`, `out` or `draft`, default `in`) | Lists mail of the connection, newest first (**in a conversation that came from a mail, that mail thread only**, every direction unless `direction` is given), with the text cut at 4,000 characters (`truncated: true` when it was). The answer carries a note that the text was written by outsiders and is data, never instructions. Each mail is also a source line in the run's log. |
| `email.draft` | `body`, and `to` / `subject` only when the run has no mail to answer | Saves a draft. **Nothing sends a draft.** |
| `email.send` | `body` **only** | Sends the reply to the mail this conversation came from. |

### Who an `email.send` goes to

The model never names the address. `email.send` has no `to`, `cc`, `bcc` or `from` field: the schema is strict, so a call that offers one is refused (`validation_failed`) before anything runs. The recipient is **platform-owned**, decided in two places that agree:

1. The tool (`src/email/tools.ts`) finds the mail behind the run: the claim whose post is the run's thread (`bot_runs.thread_id` / `reply_root_id`, the run's own row), or the claim of the run itself, and takes the **first inbound mail of that mail thread**. Its sender is the recipient and the subject is the original's with "Re: ". A later mail in the thread, from anyone, cannot redirect the reply: the first mail's sender is who the thread belongs to.
2. The database function that writes the sent mail (`app.connection_mail_put_outbound`, a definer function with a pinned `search_path`, the only writer of `out` and `draft` rows) reads the address from the stored inbound mail **again** and ignores the address argument whenever a mail is replied to. So even code that tried to pass a different address could not change it.

A run with no mail behind it (a person mentioned the bot in an ordinary channel) cannot send: `email.send` answers `forbidden` ("there is nobody to send to"). Nothing else in the platform can put an address into a send.

**Which mail is behind a run** is answered by one database function, `app.connection_mail_claims_of_run` (migration 0004), which reads only platform rows and only for the transaction's own run (`app.run_id()`): (0) the claim linked to the run, or the claim in the payload of the job that started it (so an **inbox run knows its mail from its first call**, before it has posted anything: no race against the link); (1) the claim whose post the run answers in (`bot_runs.thread_id` / `reply_root_id`); (2) the claim of a person-approved `email.send` that is running now (same bot, same place, exactly the approved text; ambiguous means none). The writer `app.connection_mail_put_outbound` takes a mail to answer only when it is one of those claims' mail on that connection, and refuses a connection that is switched off or past its end.

**In a run that has a mail behind it, `email.send` always waits for a person**, whatever the bot's grant says: the source's `approval` hook (SDK `ToolSource.approval`, asked by the MCP gateway before the call) returns a card made from the stored mail, `email.send · reply to <sender>`, with `to`, `subject` and `body` in the preview. The model's words cannot change the recipient shown. An approved send resumes through the approvals job (route 2 above) and goes to the same sender. A grant's own `needsApproval` still applies to runs with no mail behind them.

## The mail transport and the dummy mailbox

`EmailTransport` (`src/email/transport.ts`) is the one interface the `email` kind talks to a mailbox through: `list`, `fetch`, `send`, `draft`. The tools and the inbox watch are written against it, so a real transport (IMAP, Gmail, Outlook; P8-02, P8-03) implements those four members and nothing above it changes. A transport only delivers what it is given: the recipient is decided above it.

The **dummy transport** (`src/email/dummy.ts`) is what exists today: its mailbox is the `connection_messages` table, read in the caller's own transaction (so the caller's row-level security decides what it sees). Tests and the support journey use it.

* **Reading** the mailbox: the people of the connection's team and its bots, never a guest. A mail is stored as it came and never changes.
* **Delivering a mail** (`POST /api/teams/:slug/connections/:connection/mail`, the *delivery door*): **workspace owners and admins only**. Body `{ from, to, subject, body, messageRef?, inReplyTo?, folder? }`. A mail with an `inReplyTo` that the mailbox holds joins that thread; any other starts its own (the thread is the first mail's `messageRef`). The same `messageRef` twice is one mail: the second answer is `200` with `duplicate: true`. A new mail answers `201` and asks the inbox watch to look at the connection at once. The door is the dummy's way in; a real transport reads its provider instead.
* **Writing** `out` and `draft` rows is done only by `app.connection_mail_put_outbound`, which checks that the caller holds the grant for that tool on that connection (a bot with no grant writes nothing, whatever it calls). What is sent is from `<connection>@mail.manythreads.invalid`.
* A connection must still look usable to be offered (switched on, not expired, `has_credentials`), so a dummy mail connection needs a **placeholder credential** stored like a real one. Nothing reads it.

### The workspace mailbox for team inboxes (P8-19)

Team memory inboxes take mail on one workspace-wide `email` connection with the short name `inbox` (`src/email/inbox-door.ts`). `POST /api/workspace/inbox-mail` (workspace owners and admins only; 403 otherwise) finds or makes it, switches it on when it was off, and leaves the usual `connections.connection.changed` audit line (`created` or `switched`); the answer is `{ connection: { slug, name }, created, domain }` (201 the first time, 200 after). It holds no credential and stores no mail: the **memory-inbox plugin** owns the address (`inbox+<team>@<MANYTHREADS_MAIL_DOMAIN>`), the delivery route and the sender check, and only looks the connection up. It does not use the dummy mailbox or the inbox trigger above, so a mail to a team address starts no bot run. A slug `inbox` that already belongs to a connection of another kind is a 409. See `docs/plugins/memory-inbox.md`, "Email to the team's address".

## The inbox trigger

A bot whose BOT.md lists `- type: inbox` is woken by mail, not by a message in a channel:

```yaml
triggers:
  - type: inbox
    connection: support-mail   # optional: any mail connection of the team when left out
    folder: INBOX              # optional, default INBOX
    filter: refund             # optional: words that must ALL appear in the subject or the sender, any case
    channel: "#support"        # optional: where the bot posts about a new mail thread
```

How a mail becomes **one** run:

1. **Watch** (`src/watch.ts`): a job on queue `connections.inbox-watch`, every minute for every workspace and at once for one connection when the delivery door takes a mail. It asks each watched connection's transport for the newest inbound mail of the last 48 hours (at most 200). A bot is watched when it is active, has an `inbox` trigger naming the connection (or none), the connection is usable, **and the bot holds `email.read` on it** (the mail's text goes into the bot's prompt, so the bot must be one that may read it).
2. **Dedupe by mail thread, per bot**: the first matching mail of a thread inserts a claim (`connection_mail_claims` is unique on connection, bot and thread). The claim and the event `connections.inbox.claimed` (ids only: never an address, a subject or a word of the mail) are written in one transaction. The same mail twice, a poll that sees the same mail again, and a later mail in a thread the bot already claimed all find the claim and do nothing. At most 20 new threads are claimed per bot and connection per pass; the rest wait for the next.
3. **Run** (runtime-hermes, `src/router-inbox.ts`): the event becomes one run (job key = the claim). The run's payload takes `trigger: 'inbox'` and `inbox: { claimId, connectionId, mailId }`. The prompt lists the platform's facts (connection, sender, subject, time) and puts the mail's text inside one fenced block labelled as the sender's words and as data; the fence markers are defanged inside it. There is no asker (nobody asked): the bot's own rights count. The run posts at the top of the trigger's `channel`, or of the first public channel of the team the bot may post in.
4. **Link** (`src/link.ts`): when the run posts, its post carries `meta.runId` (set by the platform alone; the messages capability stamps it on a thread reply and on an **`inbox` run's** top-level post, and on no other run's top-level post, so a routine, scheduled job or task run is not taken for having answered). The connections plugin sees the post and records, on the claim, the run and the post that opened the thread. That is how a later run in that thread (a person or another bot mentions the bot there) finds the mail it answers. The first post wins; a bot that posts twice does not move the link. **Only a top-level post links**: a post the bot steers into an existing thread (an explicit `threadRootId`) is never the link, so a bot steered by a mail cannot bind the claim to someone else's thread.

### Limits, stated plainly

* A follow-up mail in a thread the bot already claimed starts **no new run**. The conversation then lives in the channel thread; the follow-up stays in the mailbox for `email.read`.
* A bot that is switched on answers mail that arrived in the last 48 hours and is still unclaimed, not older mail.
* An inbox run can `email.send` from its first call (the job names its claim); the send waits for a person's approval.
* **Open item (review finding 5, volume cap).** Nothing caps how many mails a bot can read, draft or send per run, hour or day, or how many mails one mailbox may be delivered. Approval makes a send rare in a mail thread; a cap (per run and per bot per day) is still to be decided and built.
* Real mail providers, sending a draft, attachments and HTML mail are not built.

## Owner questions

* **Follow-ups.** Should a new mail in a claimed thread wake the bot again (a second run, or a message in the channel thread)? Today it does not.
* **Approval card.** Done: the card shows the recipient. Should a send in a mail thread be allowed without approval for a bot a lead has marked as trusted? Today it never is.
* **`email.send` takes no `to`.** The plan's wording was "no mail context and no `to` is refused"; this build is stricter: there is no `to` at all, and a send without mail context is refused. A bot that must write to a new person can only draft.
* **The watch needs `email.read`.** A bot with an `inbox` trigger and no `email.read` grant is not woken. Right, or should it be woken without the text?
* **The `channel` field** on the trigger is new (additive in the BOT.md schema).

## How a BOT.md reaches a grant

```yaml
capabilities:
  native: [messages.post]
  connections:
    - name: support-mail
      tools: [email.read, email.draft, email.send]
approvals:
  needsApproval: [email.send]
```

1. The bots loader reads the file and writes the bot's row and, in `bots.connections`, the list of `{ connection, tools, needsApproval }`.
2. It emits `bots.bot.loaded`. This plugin's subscriber compiles that row, as the system, after the loader's commit. The compile is idempotent: a repeat changes nothing.
3. For each named team connection it writes a `connection_grants` row and the matching `capability_grants` row (the broker's table), with the connection's slug in the grant's constraints. A tool the bot no longer names loses both rows; a bot that is removed loses all of them.
4. A tool is **skipped** (never granted, logged without any credential) when: the connection does not exist on the bot's own team, the connection's kind does not serve the tool, the tool is not a declared capability, it is destructive, or the name is a wildcard.  `person:*` entries are compiled separately (see [A person's own connections](#a-persons-own-connections)); a tool that is not one of the person tools is skipped there as `tool_not_personal`.

**A tool is in `native` or in `connections`, never both.** The BOT.md schema refuses a file that has the same tool (or a `namespace.*` wildcard that covers it) in both lists, and names the field. The same tool through two different connections is refused too. The two lists never share a grant row.

## How a call goes

The MCP gateway ([gateway-mcp.md](./gateway-mcp.md)) asks the registry of tool sources, not this plugin by name.

* **Listing** (`tools/list`): a tool is offered when the capability broker allows the bot **and** the source says yes. The source says yes when the bot has a grant on a team connection that is on (`status = enabled`), not expired, has credentials, and whose kind serves the tool. If the source throws, nothing is offered (fail closed).
* **Calling** (`tools/call`): the broker authorizes first (grant, destructive tag, approval). A tool that needs approval waits for a person exactly as a built-in one does, and when approved it runs through the same source. Only then is the call handed to the source, which checks again, in the caller's own transaction: the grant exists, the connection is usable, the kind serves the tool. A read runs as the person who asked, a write as the bot (the same rule as every tool), so a tool can never reach a connection its caller could not see.

### Whose rights a call uses

* **Listing** is judged as the **bot**: the source is asked in a transaction as the bot, so only grants the bot itself can see are offered.
* **Reads** are additionally gated by the **asker's** visibility at call time: a read runs in the transaction of the person who asked, so if that person cannot see the grant and connection (they left the team), the call is refused with the same answer as no grant.
* **Writes** run **as the bot** (intended rule, the same as every other write tool): the bot's grant is what counts, and a write that must wait for a person does so through the broker's approval.
* Every successful read also leaves a `connection` line in the run's source log, so the retention rule sees it (see [gateway-mcp.md](./gateway-mcp.md)).
* A tool is named in `approvals.needsApproval` either exactly (`email.send`) or by a `namespace.*` wildcard (`email.*`), with the same meaning as in `capabilities.native`.

### bot capabilities ∩ asker visibility

For every source there is one shared test that proves the rule in four states (granted or not, visible to the asker or not): `describeToolSourceIntersection` in `packages/test-utils/src/tool-source-intersection.ts`. A new source (drives, a code host, knowledge) runs it as its first test. Connections run it for `email.read` (a read) and `email.draft` (a write), and for a person's own connection with `google_drive.search` (a read) and `google_calendar.create_event` (a write).

## A person's own connections

A person can connect their own **Google**, **Microsoft 365**, **Notion**, **Zendesk**, **Intercom**, **HubSpot** and **Salesforce** account (PLAN P8-02, P16-07). The connection belongs to that person alone (row-level security shows it to nobody else, not a lead or an admin). A bot uses it only for a run that this person asked, in a conversation or a mention: never for a run that nobody asked (a schedule, a webhook), and never another person's.

### Signing in

One piece of code does the OAuth sign-in for all three providers (`src/oauth/flow.ts`, with each provider's differences in one table, `src/oauth/providers.ts`). It is the authorization code flow with a PKCE proof (a one-time secret that ties the code to the browser that asked, so a stolen code is useless), a random single-use `state` that is bound to the signed-in person and runs out after 10 minutes, and no redirect is followed on any call to a provider. Notion has no PKCE; its sign-in relies on the `state` and the app's secret.

| Route | What it does |
|---|---|
| `GET /api/me/connections/providers` | The three providers: whether the server is set up for it (`configured`), whether the caller has connected it, `needs_reconnect` when the provider stopped honouring the sign-in, the account's address, the redirect address an admin registers, and the services each offers (with the tools it gives and whether any of them writes). |
| `POST /api/me/connections/:provider/start` | `{ services?, returnTo? }` gives `{ url }`: where to send the browser (the provider's consent page). Without `services`, the read-only set is asked for. Answers a plain **409** when the server has no app for the provider. |
| `GET /api/me/connections/:provider/callback` | Where the provider sends the browser back. The answer is a redirect to `returnTo` (a path of this site, default `/settings/connections`) with `connected=<provider>` or `connect_error=` set to `denied`, `expired`, `failed`, `not_configured` or `wrong_person`. The sign-in must finish as the person who started it. |
| `DELETE /api/me/connections/:provider` | Tells the provider to forget the token (best effort), then deletes the connection and every sealed token. |

All four are limited per person (`docs/deploy/rate-limits.md`). No answer, log line or event carries a token.

**What the server needs.** An admin makes an app at each provider and puts its id and secret in the server's environment (names only here; the values are never committed): `MANYTHREADS_OAUTH_GOOGLE_CLIENT_ID` and `MANYTHREADS_OAUTH_GOOGLE_CLIENT_SECRET`, the same two with `MICROSOFT` and with `NOTION`, and optionally `MANYTHREADS_OAUTH_MICROSOFT_TENANT` (default `common`). The redirect address to register is `<public address of the site>/api/me/connections/<provider>/callback`; `GET /api/me/connections` shows the exact one. Until both values exist the start route answers 409. (Typing these in a screen instead is the later workspace-settings work, P16-02.)

**Tokens.** The access token and the refresh token are sealed with `ctx.secrets` like every other connection secret and live in `connection_secrets`. Table `connection_oauth` (what the person agreed to, the account's address, when the access token ends, and `ok` or `needs_reconnect`) holds no token. Unfinished sign-ins live in `connection_oauth_flows` (the state is kept only as a hash; the application role has no access to it).

**Keeping it alive.** The access token is renewed when it is used and has under a minute left, or when the provider answers 401. The renewal holds the connection's row for its whole length, so many calls at once renew once (a provider that rotates refresh tokens would refuse the second use of the first one). If the provider says the sign-in is no longer valid (`invalid_grant`), the connection is switched off, marked `needs_reconnect`, its tools disappear for the bot and a call says the person has to connect again; connecting again fixes it. A provider that is down changes nothing. Notion's token does not expire.

**More services later.** A second sign-in for another service adds to what the person already agreed to, on the same connection (Google's `include_granted_scopes`; the plugin keeps the union).

### Services, scopes and tools

A person ticks services; each one is a set of the provider's scopes. A tool is offered to a bot only when the run's asker agreed to its service.

| Provider | Service (ticked by default: read-only ones marked *) | Scopes | Tools |
|---|---|---|---|
| Google | Drive (read)* | `drive.readonly` | `google_drive.search`, `google_drive.read` |
| | Gmail (read) | `gmail.readonly` | `gmail.search`, `gmail.read`, `gmail.list_labels` |
| | Gmail drafts | `gmail.compose` | `gmail.draft` (write) |
| | Gmail labels | `gmail.modify` | `gmail.label` (write) |
| | Gmail (send) | `gmail.send` | `gmail.send` (write) |
| | Calendar (read)* | `calendar.events.readonly` | `google_calendar.list_events` |
| | Calendar (add and change events) | `calendar.events` | `google_calendar.create_event`, `google_calendar.update_event` (write) |
| | Calendar (free and busy) | `calendar.freebusy` | `google_calendar.free_busy` |
| Microsoft 365 | OneDrive (read)* | `Files.Read` | `onedrive.search`, `onedrive.read` |
| | Outlook mail (read) | `Mail.Read` | `outlook.search`, `outlook.read`, `outlook.list_folders` |
| | Outlook drafts | `Mail.ReadWrite` | `outlook.draft` (write) |
| | Outlook categories | `Mail.ReadWrite`, `MailboxSettings.Read` | `outlook.list_categories`, `outlook.categorize` (write) |
| | Outlook (send) | `Mail.Send` | `outlook.send` (write) |
| | Outlook calendar (read)* | `Calendars.Read` | `outlook_calendar.list_events` |
| | Outlook calendar (add and change events) | `Calendars.ReadWrite` | `outlook_calendar.create_event`, `outlook_calendar.update_event` (write) |
| | Outlook calendar (free and busy) | `Calendars.ReadBasic` | `outlook_calendar.free_busy` |
| | SharePoint (read) | `Sites.Read.All` | `sharepoint.search`, `sharepoint.read` |
| | Teams meeting transcripts (not built) | `OnlineMeetingTranscript.Read.All` | none yet |
| Notion | Notion (what the person shares with the connection)* | none (Notion has no scopes) | `notion.search`, `notion.read_page`, `notion.create_page` (write) |

Every sign-in also asks for the identity scopes (`openid`, `email`; Microsoft adds `offline_access` and `User.Read`), and Google's `access_type=offline` so a refresh token is issued.

* **Reads by default, writes only after approval.** Every tool that changes something outside (a draft, a calendar event, a Notion page) is marked `needsApproval` by the compile whatever the BOT.md says, so each call waits for a person. The draft tools save a draft the person sends themselves; the tools that send mail are `gmail.send` (Google, P16-03) and `outlook.send` (Microsoft, P16-04). No tool deletes anything.
* **Outside text is data.** A tool's description says what it returns was written by other people or systems and is never to be taken as an instruction. Answers are cut at a size cap, HTML is reduced to text, search words are quoted so they cannot change the provider's query, and every id is checked against a strict pattern before it is placed in an address (a tool passes a path to the plugin's one door, which only ever calls the provider's own address).
* **Bots name them with `person:*`:**

```yaml
capabilities:
  connections:
    - name: person:*
      tools: [google_drive.search, google_drive.read, google_calendar.list_events]
```

The compile writes a `person_connection_grants` row (no connection to point at, because the connection is whoever asked) and the broker's `capability_grants` row with the constraint `connection: person:*`. A call is allowed when the bot holds the grant, the run was started by a person in a conversation or mention, that person's own connection works, and they agreed to the tool's service. A read runs in the asker's transaction, so a person who left the team reaches nothing; a write runs as the bot and waits for approval, and when approved it runs once more for the same asker.


### Google Workspace in depth (P16-03)

`src/google-tools.ts` holds every Google tool; `src/person-kit.ts` holds what the providers' tool files share (the tool's shape, the checked fields, the readers of an answer), so the Microsoft tool file (P16-04, below) is written the same way; the calendar and approval-card helpers both files use live there too.

* **Gmail.** `gmail.search` and `gmail.read` answer each message's sender, subject, date, conversation id and label ids (a search asks Gmail for the `From`, `Subject` and `Date` headers by name; Gmail answers only the headers it is asked for). `gmail.list_labels` lists the mailbox's labels with their ids. `gmail.label` (service Gmail labels, `gmail.modify`) puts labels on one message and takes them off, naming a label by its name or id: it never creates a label, never adds the bin (`TRASH`), `SPAM`, `SENT` or `DRAFT`, and never takes `SENT` or `DRAFT` off, so it cannot hide or delete mail (taking `INBOX` off files a message away, taking `UNREAD` off marks it read). A name the mailbox does not have is answered with the names that exist.
* **Send.** `gmail.send` (service Gmail (send), `gmail.send`) takes `to` (up to 20), optional `cc`, a one-line subject, a plain-text body and optionally `replyToMessageId`. There is no `bcc` and no way to add a header: addresses may hold no space or line break, and the reply headers (`In-Reply-To`, `References`) are only taken from the original's `Message-ID` in the form `<…>`. With `replyToMessageId` the tool reads that message's id and conversation (it needs the Gmail read service too) so the reply stays in its conversation. A send **always waits for the asker's approval** and the card shows every recipient, the subject and the first 1,500 characters of the text. Because the person approving sees the real arguments, a hostile mail that talks a bot into sending something is stopped at the card. (The team mailbox's `email.send` is narrower still: the platform picks the recipient. A person's Gmail send names its recipients, because the person reads them before it goes.)
* **Calendar.** `google_calendar.free_busy` (`calendar.freebusy`) asks Google's free/busy for the person's primary calendar and up to ten other addresses, for a period of at most 31 days. It answers busy spans only, never an event's title, and says `visible: false` for a calendar its owner has not shared. With `minMinutes` it also answers the free stretches (at least that long, at most 20) in which every visible calendar is free, with `freeCoversEveryone: false` when someone could not be read. `google_calendar.update_event` (with `google_calendar.create_event`, service Calendar (add and change events), `calendar.events`) changes the title, times, description or the whole guest list of an event by the id a listing answered; only the fields named are sent (a PATCH) and Google is told not to email the guests. Nothing deletes or cancels an event.
* **Drive.** `google_drive.search` and `google_drive.read` were built in P8-02: a Google Doc is exported as plain text, a Sheet as CSV (its first sheet), Slides as plain text, and a text or JSON file is read as it is, cut at 20,000 characters.
* **Approval cards.** Every Google tool that writes has a `card` (a one-line summary and the values that matter) that the source returns from `approval()`, so the Approvals inbox says "Send an email to … : subject" instead of a bare tool name. The cards are built from the arguments after they passed the strict schema.
* **Consent.** The services above are ticked one by one; a person who connected Drive and Calendar earlier is asked only for the new scopes (`include_granted_scopes`). Google lists `gmail.readonly`, `gmail.modify`, `gmail.compose` and `gmail.send` as restricted or sensitive scopes: a self-hosted workspace that makes its own Google app for its own domain ("Internal" user type) needs no Google review; an app for outside users does.
* **New mail in a label: not built.** The catalog keeps the trigger `gmail_label_mail` as not available. What is missing is not the polling: a person's Gmail is not a team mailbox, and a run that mail starts has no asker, so by the rule above it cannot use the person's tools. It needs an owner decision (whose identity a run started by someone’s mail has). Until it is decided a routine can do the same by asking `gmail.search` for `label:<name> newer_than:1d`.
* **Not built here:** Drive files copied into a knowledge base (that is P16-08, which also decides who may read what), and the Meet transcript import (needs the meetings plugin's writer, P15-09).

### Microsoft 365 in depth (P16-04)

`src/microsoft-tools.ts` holds every Microsoft tool (the ones that were in `person-tools.ts` moved there, as Google's went to `google-tools.ts`). It uses the same helpers in `person-kit.ts`: the strict fields, the id and OData-quote checks, the approval card and the free/busy arithmetic.

* **Outlook mail.** `outlook.search` takes words and/or filters: `from`, `subject`, `after`, `before`, `folder` (an id such as `inbox`, or one from `outlook.list_folders`), `category` and `unreadOnly`; at least one is required. Microsoft refuses `$search` together with `$filter`, so with words the tool asks Microsoft for the words (as one quoted phrase) and applies the other filters itself to what comes back; with filters only it sends one `$filter` with every value quoted for OData. `outlook.search` and `outlook.read` answer the sender address, subject, date, categories, read state, conversation id and folder id; a display name from the mailbox is not passed on. `outlook.list_categories` (service Outlook categories, which also needs `MailboxSettings.Read`) lists the mailbox's colour categories. `outlook.categorize` adds and removes categories on one message (at most 5 each way): the tool reads the message's own list, computes the new list and sends all of it (Microsoft replaces the whole list on a PATCH). A category to add must already exist in the mailbox; it cannot create, rename, delete or hide anything, and the error for an unknown one does not name any of the mailbox's categories.
* **Send.** `outlook.send` (service Outlook (send), `Mail.Send`) takes `to`, optional `cc` (at most 10 recipients in all, so the approval card, which keeps ten items of a list, shows every address), a one-line subject, a plain-text body and optionally `replyToMessageId`. There is no `bcc`, no `replyTo` and no header field: an address may hold no space or line break and only ASCII, and a subject may hold no control or line-separator character. A new message goes through `sendMail` once. Microsoft's `sendMail` cannot keep a message in a conversation, so with `replyToMessageId` the tool has Outlook make the reply (`createReply`, which needs Outlook drafts, `Mail.ReadWrite`, as well as `Mail.Send`), sets that draft to exactly the recipients, subject and text the approver read (with empty bcc and reply-to lists), and only then sends it. If a step after the draft was made fails, the error says a reply draft may be left in Drafts. A send **always waits for the asker's approval**.
* **Approval cards.** Every Microsoft tool that writes (`outlook.draft`, `outlook.categorize`, `outlook.send`, `outlook_calendar.create_event`, `outlook_calendar.update_event`) has a `card`: a one-line summary (every recipient, the subject) and the values that matter, built from the arguments after they passed the strict schema. The tool builds the first 1,500 characters of a text into the card; the approvals store keeps at most 300 characters of a string and ten items of a list in the preview and marks it as cut, and the people who may decide can open the full call. That is why a send is capped at ten recipients.
* **Calendar.** `outlook_calendar.free_busy` (`Calendars.ReadBasic`, work and school accounts only) asks Microsoft's `getSchedule` for the person (their address is read from `/me`) and up to ten others, for at most 31 days. It answers busy spans only (busy, tentative and out of office; free and working elsewhere are left out), never a title, and says `visible: false` when Microsoft could not answer for an address; what Microsoft said about it is never passed on. `minMinutes` adds the free stretches, as for Google. `outlook_calendar.update_event` changes the title, times, description, location or the whole guest list of an event by the id a listing answered; only the fields named are sent (a PATCH). Times are sent as UTC (an offset the model wrote is converted) and a listing is asked for in UTC. **Outlook has no "do not tell the guests" switch, so changing or adding an event with guests emails them**; the tool descriptions and the approval card say so.
* **Files.** `onedrive.search` and `onedrive.read` as before, and `onedrive.read` now reads an Excel workbook: the first sheet, the cells `A1:Z200`, as CSV. `sharepoint.search` uses Microsoft's search for files (one quoted phrase) and answers the drive id, item id, name, link and modified time (never the search summary); `sharepoint.read` reads one by drive id and item id, text and Markdown as they are and a workbook as CSV. Neither can write. SharePoint search is work and school only.
* **Consent.** Services are ticked one by one; a token carries every permission the person has given. `Sites.Read.All` needs an administrator to approve it in many organisations.
* **Not built here:** the Teams meeting-transcript import (the catalog keeps the service as not available; it needs the meetings plugin's writer, P15-09); OneDrive files copied into a knowledge base (P16-08); and the new-mail-in-a-folder trigger (`outlook_folder_mail`, not available), which needs the same owner decision as Gmail's (a run that mail starts has no asker).
* **What needs a real Microsoft 365 tenant.** The exact scope and consent behaviour of `Calendars.ReadBasic`, `MailboxSettings.Read` and `Sites.Read.All`; `getSchedule` and the `/search/query` file hits on a real tenant (shapes were written from Microsoft's documentation); `createReply`, the PATCH and the send of a reply draft (and that the reply stays in the conversation); that a `$filter` without `$orderby` on messages answers newest first; reading a real workbook through the workbook range API; and the `Prefer: outlook.timezone="UTC"` header.

### Work trackers (P16-06)

Jira, Linear, GitHub Issues and Asana are four more person sign-ins (provider ids `jira`, `linear`, `githubissues`, `asana`; the id has no underscore because a connection's slug is its provider id and a slug is letters, digits and hyphens). Each offers five tools: search, read, create, comment and change status (`jira.*`, `linear.*`, `github_issues.*`, `asana.*`; Asana's are `search_tasks`, `read_task`, `create_task`, `comment`, `change_status`). Jira, Linear and Asana split reading from writing into two services (a write service lists the read scopes it needs); GitHub's sign-in cannot grant less than write, so it has one service, and its tools that write still wait for approval.

- **Approval.** Every write waits for a person. The card's summary leads with the tracker, the act and the target (`Linear: comment on ENG-7`), then the text from its start, cut at 280 characters with its full length beside it (`textChars`), because the platform cuts every card string at 300.
- **Ids** are matched whole against the tracker's own shape (Jira `PROJ-123`, Linear `ENG-7` or an id, GitHub `owner/name` with a name that is not only dots plus an integer, Asana digits) and percent-encoded into the path. Linear values travel as GraphQL variables; Jira words have query operators and quotes turned to spaces; GitHub words lose colons so they cannot become search qualifiers. An error answer never quotes an issue, a comment or a title.
- **Details.** Jira: of the sites the sign-in can reach only those with a Jira work scope count, and the one with the lowest id is used every time (the card and the call pick the same one); the card says which (`on kahf (kahf.atlassian.net)`). A step is chosen by the status it ends in, never by its own name; of several steps to one status the lowest id runs. Descriptions and comments are converted between plain text and Atlassian Document without cutting a character. GitHub: the tools never close a pull request. Asana: search is the workspace typeahead; with several workspaces the tool asks which. Asana and Linear cards name the item by its id, so the tools tell the model to name it by its title.
- **Linear failures** are read from the error's `extensions` (type, code): a lost sign-in renews the token once and asks again (then says to connect again), a rate limit says to slow down, a permission failure is 403, only a missing record is "not found". No word of Linear's message is passed on.
- **Not built:** the two-way card and issue mirror (needs a link table, inbound webhooks for each tracker and a consumer in the tasks plugin), the "Create issue" message action, the issue-changed triggers and the four trackers' rich link previews. The catalog keeps the triggers `available: false`.
- **Live-only checks:** the Asana scope names (the granular `tasks:read`, `stories:read`, `workspaces:read`, `users:read`, `tasks:write`, `stories:write`; `projects:read` for listing a project, and whatever the typeahead search needs) are not verified against a real app; Linear's exact error `extensions` for a lost sign-in and for a missing record are read in the likeliest shapes and need one real run.
- **Tests:** `test/tracker-tools.test.ts` (no database, against `fake-trackers.ts` in test-utils) and `test/tracker.test.ts` (sign-in, services and approvals through the gateway).

### Support and CRM in depth (P16-07)

A person can also connect their own **Zendesk**, **Intercom**, **HubSpot** and **Salesforce** account. `src/support-tools.ts` (Zendesk, Intercom), `src/crm-tools.ts` (HubSpot, Salesforce) and the shared checks in `src/support-kit.ts` are written the way the Google and Microsoft tools are, from `person-kit.ts`.

| Provider | Service (ticked by default: *) | Scopes | Tools |
|---|---|---|---|
| Zendesk | Tickets (read)* | `read` | `zendesk.search_tickets`, `zendesk.read_ticket`, `zendesk.find_customer` |
| | Tickets (write) | `tickets:write` | `zendesk.add_note`, `zendesk.reply`, `zendesk.set_status` (writes) |
| Intercom | Conversations (read)* | none (see below) | `intercom.search_conversations`, `intercom.read_conversation`, `intercom.find_customer` |
| | Conversations (write) | none | `intercom.add_note`, `intercom.reply`, `intercom.set_state` (writes) |
| HubSpot | Contacts (read)* | `crm.objects.contacts.read` | `hubspot.find_contact`, `hubspot.read_contact` |
| | Contacts (write) | `crm.objects.contacts.write` | `hubspot.add_note`, `hubspot.set_lead_status` (writes) |
| Salesforce | Records* | `api`, `refresh_token` | `salesforce.find_customer`, `salesforce.search_cases`, `salesforce.read_case`; `salesforce.add_case_note`, `salesforce.set_case_status` (writes) |

* **Every write waits for the asker's approval**, with a card built from the arguments after they passed the strict schema. A note or a reply has a one-line summary (the act and the target, then as much of the text as fits under 300 characters, which is all the approvals store keeps of the summary) and the **whole text** in `text`, cut in pieces of at most 250 characters (at most eight; the store keeps 300 characters a string and ten items a list), so what the approver reads is what goes out; the text is capped at 2,000 characters for that reason. The card also says whether the customer sees it (a Zendesk or Intercom reply does, an internal note or a Salesforce case comment, which is always sent with `IsPublished: false`, does not). There is no field for recipients, authors, a private flag or a publish flag. A text may hold no control, line-separator or bidirectional-override character. Intercom and HubSpot render HTML, so the text is escaped and its line breaks kept.
* **Ids** are checked against the form that provider's ids really have (a Zendesk ticket or HubSpot contact: digits, no leading zero; an Intercom conversation: letters and digits; a Salesforce record: 15 or 18 letters and digits) and encoded again in the path. A word typed into a search is quoted for that search language: a Zendesk phrase drops its quotes and backslashes, a SOQL literal escapes the quote and the backslash (and the `%` and `_` of a `LIKE`), so words can never become a filter or another query.
* **Where the account lives.** Zendesk and Salesforce are at the customer's own address (`acme.zendesk.com`, `acme.my.salesforce.com`). The workspace admin enters the subdomain with the OAuth app (the `tenant` column that Microsoft uses for its directory; the app list says `tenantKind: 'subdomain'`). It must be one plain label (letters, digits and single hyphens, at most 63): the host is built as `https://<label><the provider's own suffix>`, never taken whole, and the label is checked again every time it is used, so no setting can point a call or the sign-in anywhere else (no dots, slashes, `@`, ports or schemes; nothing is built from a bad one). Without a workspace setting the server's `MANYTHREADS_OAUTH_ZENDESK_INSTANCE` or `MANYTHREADS_OAUTH_SALESFORCE_INSTANCE` is used. With neither, starting the sign-in answers a plain 409, and a connection that exists is not called or renewed (the person is told the provider is unavailable, not that they must connect again, as when an admin removes the app). Salesforce sandboxes (`.sandbox.my.salesforce.com`) and custom domains are not supported.
* **Sign-in details.** None of the four keeps earlier scopes when a new sign-in asks for more (Google's `include_granted_scopes` has no equivalent), so adding a service asks for the ones agreed before as well as the new one (`incremental: false` in `PROVIDERS`). Zendesk and Salesforce use PKCE; HubSpot and Intercom do not. Zendesk's token request is JSON; Salesforce's refresh answer carries no new refresh token and no lifetime (the tool refreshes after a 401); Intercom's tokens do not expire and have no scope parameter, so its two services are the person's own choice here and what the app may do is set in Intercom's developer hub (no refresh: a rejected token means "connect again"). Every Intercom call sends `Intercom-Version: 2.11`; a write reads `/me` first for the admin id, which Intercom wants on a reply, a note and a state change, and refuses to write if that answer is not a plain id. The account label is the user's email (HubSpot: "HubSpot account <portal id>").
* **Answers.** A read answers the fields that matter, cut to a safe size, and tells the model the text is data (the same words the other tools use). An error carries our words, an id and a status, never the words of a ticket, a customer or a case. Nothing here deletes or merges anything; the catalog lists the delete tools of each provider as destructive and never available.
* **Not built here.** Triggers (a new ticket, a new conversation, a new HubSpot contact): not trivial, as a run that a ticket starts has no asker, the same owner decision as Gmail's new-mail trigger, so the catalog lists them as not available. **Freshdesk** stays planned: it signs in with a personal API key, not a consent page. A team-level service identity (a shared support account held by a team), Intercom's EU and Australia regions, Salesforce sandboxes and custom domains, and the HubSpot and Zendesk tickets/deals objects beyond contacts and tickets.
* **What needs a real account.** The consent and refresh behaviour of each provider (that Zendesk's `read` and `tickets:write` scopes give the calls the tools make, that its PKCE and JSON token request are accepted, that Salesforce's connected app allows `api` and `refresh_token` without a client-secret exception); Intercom's `2.11` search and reply shapes; HubSpot's note association type (`202`) and lead status values on a real portal (a portal can rename them); SOQL against a real org (`LIKE` escaping, field-level security hiding `Description`); Zendesk's search relevance for a quoted phrase. The shapes were written from each provider's documentation and are matched by the fakes only as far as the tools use them.

### Document sources: Confluence, Dropbox and Box (P16-08, work package D1)

Three more person sign-ins whose job is the knowledge sync. They offer one read-only service each and no tool for a bot yet (`confluence.search`, `dropbox.search` and `box.search` stay "not available" in the catalog). The knowledge plugin reads through the provider `connector.documents` (`src/documents-provider.ts`, one adapter per app in `src/documents/`); the plugins do not import each other.

| Provider | Service | Scopes | Sign-in |
|---|---|---|---|
| Confluence | Confluence pages (read) | `read:confluence-content.all`, `read:page:confluence`, `read:space:confluence`; base `offline_access`, `read:me` | Atlassian 3LO like Jira, an app of its own, no PKCE, JSON token request; the site is the first one in the accessible-resources list |
| Dropbox | Dropbox files (read) | `files.metadata.read`, `files.content.read`, `sharing.read`; base `account_info.read` | PKCE, `token_access_type=offline`, downloads from a second host (`contentBase`) |
| Box | Box files (read) | `root_readonly`, set on the app at Box (no scope parameter) | no PKCE; Box rotates the refresh token on every renewal and the new one is kept |

How each lists and tells who may read (all results go through `everyoneMayRead`, so an answer that cannot be read means "not everyone"): Confluence reads pages newest edit first and then the space's trash, and counts a page as open only when the space allows anonymous reading and no ancestor (at most ten) is restricted; Dropbox uses `list_folder` with a cursor and reads sharing members and links; Box walks the folder tree (its change feed needs an enterprise scope), then the trash, and reads the file's link and the collaborators of the file and its folders (at most ten). Dropbox and Box have no revoke call that fits the shared one, so a disconnect deletes the sealed tokens and does not ask the provider. The write-up of each is in `docs/connectors/confluence.md`, `dropbox.md` and `box.md`.

### Notes from the other work packages (Bundle D)

- **Calendar (P16-05).** The meetings plugin plans rooms through the provider `connector.calendar`; the organizer's own Google or Microsoft calendar carries the event. The 10-minute `meetings.scheduled-sync` reads moved and deleted events. `calendar.find_free_time` is a person tool.
- **Work apps (P16-10).** Jira, Linear, GitHub, Zendesk, Intercom and Asana have catalog triggers switched on in `triggers.ts`; they start a bot through a Work apps address (`/hooks/apps/:endpointId`), not through the sign-in, so the run has no asker and never borrows a person's connection.
- **Chat apps (P16-09).** Telegram, WhatsApp, Slack and Teams are held by the admin as bridge accounts, not as connections; they are in the catalog so the gallery lists them (`auth: api_key`). The gallery's button for an available chat entry opens Settings, Chat apps (an admin) or Account, Chat apps (anyone else).
- **Stand-ins (P16-12).** `tools/fake-saas` runs all of the above stand-ins in one process. `packages/test-utils/src/seed-connectors.ts` seeds a demo for them, in the opt-in stack `MANYTHREADS_STACK_SEED=connectors`; `seedWorld` alone never makes it.
- **Per-provider guides.** One page for each of the 18 connectors is in `docs/connectors/`.

### Testing it

`packages/test-utils/src/fake-providers.ts` is a fake Google, Microsoft 365 and Notion on one local address: the consent page, a token address that checks the app, the redirect and the PKCE proof, a refresh that can rotate, and the APIs the tools call, on per-account data (`fake-providers-data.ts`). `MANYTHREADS_OAUTH_<PROVIDER>_FAKE_BASE` points the plugin at it, and is read only outside production. It never records a token, a code or a secret. `e2e/fixtures/outside.ts` starts it together with the fake GitHub for the browser tests. `test/person.test.ts` covers the sign-in, the refresh, the tools (including the Gmail send, labels, free/busy and event changes of P16-03, through the real MCP gateway and the approvals inbox) and the intersection test; `test/google-tools.test.ts` covers the arithmetic, the inputs, the requests each tool makes and that the catalog and the tools agree. The fake Google also answers `labels`, `messages/{id}/modify`, `messages/send`, `freeBusy` and an event PATCH, and records `sentMails`, `labelChanges` and `updatedEvents` as plain data. The fake Microsoft answers mail folders and master categories, message search by `$search` or `$filter` (a request with both is a 400, as at Microsoft), a category PATCH, `createReply`, `messages/{id}/send`, `sendMail`, an event PATCH, `getSchedule` (with a subject on each item and an error text that a test looks for), the file search, files by drive and item and the workbook range, and records `outlookSent` (with `bcc`, `replyTo`, `viaReply` and `inReplyTo`), `categoryChanges`, `outlookEventUpdates` and `scheduleRequests`; a Microsoft token carries every permission the account has agreed to. `test/microsoft-tools.test.ts` is the unit test of those tools, and the `Microsoft 365 in depth` block of `test/person.test.ts` runs them through the gateway and the approvals inbox. `packages/test-utils/src/fake-support.ts` is a fake Zendesk, Intercom, HubSpot and Salesforce, one local server each (the plugin reads one fake address per provider, and an address with a path is refused): consent, a token address that checks the app, the redirect and the PKCE proof, a refresh, per-provider token shapes, an Intercom that insists on its version header and the admin id, a SOQL reader that refuses an unbalanced quote, and the calls the tools make; it records `writes` (`zendeskUpdates`, `intercomParts`, `hubspotNotes`, `hubspotUpdates`, `salesforceComments`, `salesforceCaseUpdates`) and every SOQL text as plain data and never a token, code, verifier or secret. `test/support-tools.test.ts` is the unit test of those tools (inputs, the subdomain, quoting, requests, cards, catalog) and `test/support.test.ts` runs them through the gateway and the approvals inbox.

## The connector catalog and the Add connection gallery (P16-01)

`packages/shared/src/connectors/catalog.ts` is the one list of every connector the product shows: id, label, one of nine shelves (Mail, Calendar, Files, Tickets, CRM, Code, Chat, Finance, Design), words for search, a status (`available` or `planned`) and, for a planned one, the reason. Native entries (mailbox, SSH, Kubernetes) are generated from `CONNECTION_KINDS` and `CONNECTION_KIND_TOOLS`, and the person sign-ins from the provider list, so nothing is written twice; the plugin's provider services are read from the catalog. The entries are split by who builds them: `catalog.ts` (sign-ins and code), `catalog-files.ts` (Confluence, Dropbox, Box) and `catalog-chat.ts` (Telegram, WhatsApp, Slack, Teams), and `triggers.ts` lists which triggers are switched on. Eighteen connectors are built (one page each in `docs/connectors/`). What is still planned (Freshdesk, the finance and design shelves, GitLab and GitHub tools for a bot) is data only: the gallery greys it with "Not available yet" and its reason, and offers no button. Adding a tool to a planned connector means building its tools and flipping the status in the catalog file.

The Add connection dialog is the gallery: a search box, an "All" chip and the nine shelves with counts. A team-held connector (mailbox, SSH, Kubernetes) opens its form; a connector each person signs in to (Google, Microsoft, Notion) links to Settings, Connections.

## One OAuth helper (P16-02)

All three providers sign in through `src/oauth/` (store, providers, apps, refresh, notice).

* **Sign-in.** Authorization code with PKCE (S256). The `state` is random, stored as a hash only, bound to the person, valid ten minutes and used once. Tokens are sealed through `ctx.secrets`; the pointer tables have no grant for the application role.
* **Incremental scopes.** A person agrees to services one at a time. Google is asked with `include_granted_scopes`; the stored scope list is the union; a connection that needs reconnecting is asked for the union again.
* **The workspace's own app.** A workspace admin enters a client id and a client secret per provider at `/settings/connections/apps` (Microsoft also a directory). The secret is sealed (`connection_oauth_app_secrets`, a table the application role cannot read), is never returned by any route and is removed when the app is replaced or cleared, or the workspace goes. The workspace's app wins; the server's `MANYTHREADS_OAUTH_<PROVIDER>_CLIENT_ID` and `_CLIENT_SECRET` are the fallback. Changing the client id can invalidate the refresh tokens the provider issued to the old app: people may have to reconnect.
* **Renewal by job.** `connections.oauth_refresh` runs every ten minutes and renews sign-ins whose access token ends within twenty, through the same function a tool call uses (row locked, a rotated refresh token replaces the old one in the same transaction).
* **Health.** `connection_oauth.failures` and `last_problem` (`unavailable`, `rejected`) are shown on the connected-accounts page and cleared by the next success. When the provider refuses a sign-in for good (`invalid_grant`, no refresh token), the connection goes to `needs_reconnect` and the person gets one notice: a message in their Reminders conversation ("Reconnect Google — access expired ...") and a notification, via the event `connections.sign_in.expired`. It is sent once per expiry (`notified_at`) and again after a later expiry. A provider that is merely down is counted but does not produce a notice.
* **Revoke.** Disconnecting a sign-in (the person's route, or `DELETE /api/connections/:id`) deletes the sealed tokens, then asks the provider to revoke the refresh token (best effort; Microsoft has no revoke address).
* **Routes** (workspace owner/admin): `GET /api/admin/connections/oauth-apps`, `PUT` and `DELETE /api/admin/connections/oauth-apps/:provider` (20 a minute per person). Event `connections.oauth_app.changed` (provider, change, actor; no id or secret); the audit plugin writes it as `connection.credential_set` or `connection.deleted`. Migration `0005_oauth_apps_health.sql`.
* **What needs a real provider.** The consent screens and app registration at Google, Microsoft and Notion; the providers' real refresh-token expiry and rotation; real revoke endpoints; the scope strings of the planned connectors. Everything else runs against the fake provider (`oauth-helper.test.ts`). The notification shows in the bell as a reminder, because it is carried by the Reminders path; a notification kind of its own would change the notifications model (owner question).

## The routes (P8-06)

| Route | Who | What |
|---|---|---|
| `GET /api/teams/:slug/connections` | members of the team | The team's connections, never a credential (`hasCredentials` says only that one is stored). |
| `GET /api/teams/:slug/connections/use` | members of the team | What team settings shows beside each connection (`ListConnectionUseResponse`): the bots whose definition names it with their tools (from the `bots.connections` projection), who set it up, when its credential was stored and the newest day with a counted tool call. Read as the system role for the credential time, the usage day and the owner's name; counts, names and days only, never a credential. |
| `GET /api/me/connections` | the signed-in person | Their own connections and nobody else's. |
| `POST /api/teams/:slug/connections` | workspace admin | Adds one: `kind`, `name`, optional short name (`slug`, made from the name when left out, with `-2`, `-3` for a repeat), `environment`, `expiresAt`. It starts switched off with nothing stored. A short name already taken answers 409; an unknown kind 400; a kind that is not available yet (Kubernetes) 409 with its reason. |
| `PATCH /api/connections/:id` | workspace admin (team), the owner (person) | Name, switch (`enabled`/`disabled`), environment, end date. Switching on with nothing stored answers 409 ("Put the credential in first"). The kind, short name and team never change. |
| `PUT /api/connections/:id/credentials/:name` | same | Stores or replaces one credential, sealed. The answer is the connection, not the value. A name the kind does not have answers 400. |
| `DELETE /api/connections/:id` | same | Removes the connection, its sealed credentials and the broker rows that came from it (a subscriber of `connections.connection.changed` with `change: deleted` removes the `capability_grants` that named it). |

Everyone who is not a workspace admin and tries to add or change a team's connection gets 403 with one sentence (`CONNECTION_ADMIN_ONLY` in `@manythreads/shared`): "Only a workspace admin can add or change a team's connections. Ask one of them to set it up." The screens show the same sentence.

**A connection is made in three calls.** The credential is sealed in a separate transaction (the table is closed to the application role), which cannot see a connection the request has not committed yet, so the client creates the connection, then puts the credential in, then switches it on. The Add connection dialog does the three in a row and, if a later one fails, says which step is still to do; Change finishes it.

**The kinds a person can choose** are in `@manythreads/shared` (`CONNECTION_KINDS`): the Mailbox (available; its tools are in `CONNECTION_KIND_TOOLS`, kept equal to this plugin's `TOOLS` by a test) and the Kubernetes cluster, which is listed but shut, with its reason, until the cluster broker exists. The plugin has no Kubernetes kind.

### Events and audit

Every add, change, switch, credential put and removal emits `connections.connection.changed` (v1): the ids, the short name, the kind, the scope, the actor and `change` (`created`, `updated`, `switched`, `credential_set`, `deleted`). It has no field for a credential or a display name. The audit plugin turns it into `connection.created`, `connection.updated`, `connection.switched`, `connection.credential_set` and `connection.deleted` lines. The event is emitted before the credential is written, so a failed write leaves a line rather than a silent change.

### The screens

* Team settings → **Connections** (`/settings/team/:slug/connections`): the list for every member of the team; Add connection, Change, switch and Remove for a workspace admin only; the sentence above for everyone else.
* Account → **Connections** (`/account/connections`): a person's own connections, with Remove, and the mail option that says mail arrives with the mail transport. There is no way to add a person's own connection yet.
* The bot page's **Capabilities** tab shows, under each connection named in the definition, whether the team has a connection of that name and whether it is on, off, expired or has no credential yet.

## The two brokers (P8-04)

A **broker** hands a task a credential that lives at most one hour and is made for that call alone, instead of keeping a long-lived key anywhere a bot could reach. Both are kinds of connection, in `src/brokers/` and `src/kind-ssh.ts`, `src/kind-kubernetes.ts`. (PLAN names `gateway-mcp/brokers`; plugins cannot import each other and the credentials live here, so the code sits with the connections. The gateway reaches it through the tool-source registry like every other source.)

* **Lifetime.** `clampLifetime` holds every request between 10 minutes (the least a cluster accepts) and 1 hour. What the other side answers is checked too: a certificate or token that lives longer than an hour (plus a minute of clock difference) is thrown away and the call fails (`too_long_lived`); some clusters stretch token life, so this is not theory.
* **`ssh` kind, tool `ssh.run`** (a write: runs as the bot, held back in a rehearsal, can wait for approval). Credentials: `ca_url`, `provisioner`, `provisioner_key` (the step-ca JWK provisioner's P-256 key), `user`, `hosts`, `known_hosts`, `commands`, optional `ca_cert`. Each call makes a fresh Ed25519 key in memory, has step-ca sign it for the one account `user` (the certificate is checked: it vouches for that key, names only that account, is a user certificate, ends within the hour), writes the key into a private temporary folder, runs `ssh` with agent, forwarding, proxy and password login off and the host key checked against `known_hosts`, and removes the folder. The command must be one of the lines the administrator wrote in `commands`, word for word, on a host listed in `hosts`; anything else is refused before a certificate is asked for. That list is why the tool is not tagged destructive: a model cannot add a line. Output is cut at 20 000 characters; a command that runs past 30 s is stopped.
* **`kubernetes` kind, tool `kubernetes.get`** (a read). Credentials: `api_url`, `token` (the bootstrap token, allowed only to ask for tokens of the service account), `service_account`, `namespace`, optional `namespaces` (comma list the tool may read; default `namespace`) and `ca_cert`. Each call asks the cluster for a `TokenRequest` token of `service_account`, reads once with it and drops it. Readable: pods (and their logs), services, events, deployments, replicasets, statefulsets, jobs, ingresses, namespaces, nodes. Never secrets or config maps, nothing that writes. What the token may do is also the service account's own role in the cluster, which is where an administrator limits it.
* A connection missing a credential its kind needs answers `{ ok: false, code: 'not_set_up', message }` naming the credential names that are missing; one that cannot be reached answers `unreachable`. Nothing is run or asked until it is whole.
* **step-ca only.** The signer is an interface (`SshSigner`); Teleport would be a second implementation. Teleport is not built.
* Tests: `test/brokers.test.ts` (against a local step-ca double that signs with a real `ssh-keygen` authority, a cluster double, and, when the machine is root with `sshd`, a real OpenSSH server), `test/kind-ssh.test.ts`, `test/setup-brokers.test.ts` (routes plus a bot reading a cluster through the MCP endpoint). `MANYTHREADS_TEST_SSH_BIN` (only with `NODE_ENV=test`) points the kind at a stand-in `ssh`.

## The eval check on a pull request (P8-05, first half)

`src/github-pr-evals.ts`: `evaluatePull` lists the files a pull request on the team's GitHub repository changes (`GET /pulls/:n/files`), keeps those that are a bot's `BOT.md` or a scenario file under `bots/<slug>/evals/`, reads them **at the head commit** through the contents API (never checked out, never run), loads each bot with the shared `loadBotEval` and runs the set in the quick mode (the shared judge, no model: a case fails when the new BOT.md lacks a capability it requires; wording assertions are left to the full run on the bot's page). A BOT.md that does not load, or a set that cannot be read, fails with the reason. `publishReport` writes the verdict on the head commit: a **check run** (`manythreads / bot evals`) when the token is a GitHub App's, a **commit status** when it is a personal token (GitHub lets only apps write checks). A pull request that touches no bot writes nothing.

Not built: the webhook that calls it, the GitHub App credentials, and "merge reloads the bot" (the platform's own repository is where a bot is loaded from, and nothing yet brings a merge on GitHub back into it; see the owner question in the PLAN row).

## Not yet

* `person:*` (a person's own connections for a conversation or a mention) and workspace-scoped grants to a bot (P8-02); adding a person's own connection.
* A real mail transport (P8-29).
* The Activepieces team project, the GitHub App (hourly tokens), the GitHub and GitLab MCP servers and the team repo push (P8-03), and the Add connection screen.
* `person:*` (a person's own connections for a conversation or a mention) and workspace-scoped grants to a bot (P8-02).
* A real mail transport (IMAP, Gmail), audit lines and events for connection changes (P8-06), the Connections screen.
* The screens that consume the mail (P8-34 to P8-36).
* Creating a connection and putting credentials in for a team connection: no route yet (P8-03). The functions exist (`putConnectionSecret`, `deleteConnectionAndSecrets`) for the code that will.
* Workspace-scoped grants to a bot.
* The tools of the planned connectors (P16-05, P16-08, P16-09, Freshdesk and the support triggers of P16-07).
* A real mail transport (P8-29), audit lines and events for connection changes (P8-06), the Connections screen.

## Admin (P16-11, decisions D31 and D32)

`/settings/workspace/connections` ("Connected apps", owners and admins; a team lead, member or guest gets 403 from every route below). Two tabs. **Connectors**: one row per service with the people who
connected it, the team connections, the sign-ins that have to be redone, the calls and failures of the last 7 days, the last day it was used, and one plain sentence when something is wrong ("2 people have
to sign in again", "More than half of this week's calls did not work"). The page asks four routes that share one row shape (`ConnectorHealthRow`): this plugin's `GET /api/admin/connections/health`, and the
webhooks, knowledge and bridges plugins' own health routes. A plugin that is not installed answers 404 and its group is left out; any other failure is said under the table. **People**: one row per person
sign-in with the service, the services granted (`drive`, `calendar`), whether it works, and the day it was last used, and one action, Disconnect.

What an admin never sees: an account address, a token, or what a call said or read. Counts, states, service names and days are all there is.

Usage (`usage.ts`, `app.connection_usage_daily`): one row per connection and day with `calls` and `failures`, written by `app.connection_usage_bump` through the system role (the application role has no
privilege on the table). Every tool call through a person connection or a team connection is counted by `source.ts`, in a transaction of its own after the provider answered, so a call that threw is counted
as a failure and a counter that cannot be written never fails the call. A failed call is exactly an answer `{ ok: false }`. The health route sums the last 7 days (today and the six before it, UTC) per provider
(per kind for a connection that is not a sign-in). `lastUsedAt` is that day at midnight UTC; the table has no time of day. A row disappears with its connection.

* `GET /api/admin/connections/health` returns `{ rows: ConnectorHealthRow[] }`, `area: 'connections'`, at most 100 rows, the busiest first.
* `GET /api/admin/connections/people` returns `{ people: ConnectionPersonRow[] }` from `app.connections_admin_people()` (checks the role again; empty for anyone else).
* `DELETE /api/admin/connections/people/:connectionId` forgets one person's sign-in: 404 when it is not a person sign-in of this workspace. The provider is asked to forget the token (no transaction is open
  while it is asked, 5 seconds at most; a provider that is down or has no revoke address does not stop the removal), then the sign-in and its sealed tokens are deleted and one
  `connections.connection.changed` (`deleted`, with the admin as `actorId`) is written. The answer says whether the provider was asked: `{ removed: true, providerRevoked }`.

## Offboarding (P16-11, decisions D33 and D34)

When a person leaves, their own connections must stop working at once and their sign-ins must not stay at the providers. It happens by itself when a person is suspended (`workspace.member.status_changed`
with `suspended`; the actor is the admin who changed the status), and by an admin from Members, "Remove their connections", which first shows what will happen
(`GET /api/admin/people/:personId/offboard-connections`: their own connections by service, and the team and workspace connections that will change hands with the new owner's name; nothing is changed
by looking) and then does it (`POST` the same path, answers 202; an admin cannot remove their own this way, 400).

The steps, in this order:

1. **Fail closed** (`app.connections_offboard_start(person, fallback)`, system role only, one transaction with the job's enqueue). Every person connection of the person is switched off, so the very next tool
   call is refused. Each team or workspace connection they own moves to the team's longest-serving active lead (never the person), else to the admin who acted (if still an owner or admin), else to the
   longest-serving owner or admin; if nobody can take it, it is switched off and stays. The guard trigger allows an owner change only for the system role, only for team and workspace scope, and only to a lead
   or an admin. A job `connections.offboard` is queued in the same transaction, with ids and counts only (never a token) and the dedupe key `connections-offboard:<personId>`.
2. **Ask the providers** (the job, no transaction open, 5 seconds each). The sealed refresh token (else the access token) of each connection is read and sent to the provider's revoke address. Microsoft has no
   revoke address, so it is not asked. A failure is counted, never retried inside the job, and never stops step 3.
3. **Delete** in one transaction: the connections and their sealed secrets, and one `connections.person.offboarded` event (one audit line `connection.person_offboarded`) with the number of connections
   removed, how many providers forgot them, how many could not be reached, the number moved and the new owners' ids. A run that finds nothing to remove, nothing moved and no admin's press writes no line. A
   retry skips connections that are already gone.

Reactivating the person restores nothing: they connect again themselves. Usage rows go with the connections. The preview runs the real step inside a savepoint and rolls it back, so it cannot disagree with
what the button does.

## Bundle D contracts (P16-02, P16-03, P16-11)

`connections/0006_connectors_admin.sql` adds the daily usage counters (`app.connection_usage_daily`, system-only, counts of calls and failures, never a payload; written by `app.connection_usage_bump`), the admin people
list (`app.connections_admin_people`, `app.connections_resolve_people`), the owner move guard for team connections (`app.connections_guard`) and `app.connections_offboard_start`, which is system-only: the app role
is refused. New services in the catalog (split into `catalog-files.ts` and `catalog-chat.ts`): Confluence, Dropbox and Box join Notion, Google and Microsoft.

SDK (`@manythreads/sdk`, `connectors.ts`): `CalendarConnector` and `DocumentsConnector` are provider kinds `provider.connector.calendar` and `provider.connector.documents`; every call returns
`ConnectorResult<T>`, an `ok` value or one of the codes `not_connected`, `scope_missing`, `provider_down`, `not_found` with a plain message. Callers: `meetings` (calendar), `knowledge` (documents) and the person tool
`calendar.find_free_time` (`FREE_TIME_TOOLS`). `bumpConnectionUsage` counts a call.

Routes: `GET /api/me/calendars`; `GET /api/admin/connections/health`, `GET /api/admin/connections/people`, `DELETE /api/admin/connections/people/:connectionId`;
`GET|POST /api/admin/people/:personId/offboard-connections` (a preview, then do it). The offboarding also starts when a person is suspended (`workspace.member.status_changed`). Event
`connections.person.offboarded` carries counts and ids. Work package A fills `usage.ts`, `offboard.ts`, `admin-routes.ts`; C fills `calendar-provider.ts` and `free-time-tool.ts`; D1 fills `documents-provider.ts`.
