# Usability: the next ten things to build

Written 2026-11-30 for the product owner to pick from. English only (translation is postponed). Reply typography and the box around bot
answers are left out: that work landed as P40-01.

## Words used here

- **Bot**: an AI member of a team. **Brain**: the built-in bot that answers from the team's own records.
- **Run**: one piece of work a bot does after someone asks it. The **run card** is the line in a thread that shows its progress.
- **Runner**: the machine or hosted program that does a bot's runs (Hermes, Claude Code and Codex are kinds of agent program).
- **Approval**: a question a bot files and then waits on until a person presses a button.
- **Team memory**: facts bots save and look up later. Looking one up is a **recall**.
- **PLAN row**: a numbered task in `PLAN.md`, such as P18-03.
- **Size**: S is one screen, little or no server change. M changes server and web, maybe the database. L is several parts that ship in steps (none here is L).

## Ranked list

Ranked by how much a daily user gains for the work it takes: blocked work first, then small fixes to screens opened all day, then larger or narrower ones.

| # | Item | What a person gets | Size | Owner needed? | PLAN overlap |
|---|---|---|---|---|---|
| 1 | Tell me when a bot waits for my answer | Questions stop sitting unseen for days | M | Two small choices | Part of P18-03 (not built) |
| 2 | "Try again" where a bot failed | One press instead of retyping the request | M | No | New |
| 3 | A thread panel you can read | A readable title, nothing floating over the text | S | Yes, revisits two of your requests | Follows P34-06, P34-12, P32-13 (built) |
| 4 | Approvals that show what you are approving | Decide from the list, in plain words | S | No | Follows P24-04 (built) |
| 5 | No raw code or spilling text in messages | Links, sources and to-do items read properly | S | No | New |
| 6 | Show whether a bot can answer, and hold the first question | No "I couldn't answer" from a bot that is still starting | M | How long to wait | Follows P19-03 (built) |
| 7 | Team memory that answers, or fails gracefully | Bots remember on a busy machine | M | Maybe more machine capacity | New |
| 8 | People and bots within reach in the sidebar | Direct messages and Bots without scrolling | S | Yes, the sidebar order is yours | Follows P21-08 (built) |
| 9 | More phone screen for content | One header row, no keyboard hints | M | No | Follows P34-05 (built); P34-07 and P34-08 not built |
| 10 | Boards you can scan | Whole column names, "my cards" in one press | M | No | New; follows P6-14 (built) |

Evidence paths are inside the repository unless they start with `/`. The `rs-*.png` pictures are in a temporary folder
(`/tmp/claude-0/-root-manythreads/daef2f10-3041-491b-8f76-f5e85142bb02/scratchpad/rs-before/`) and may be removed.

## 1. Tell me when a bot waits for my answer

**Why here:** a waiting question stops work completely, and the pieces for notifications already exist.

**Today**
- The live site showed questions waiting 4, 5 and 6 days (`docs/guide/user-manual/img/approvals.jpg`).
- No notification kind exists for an approval (`packages/shared/src/entities/notification.ts`, `NotificationKind`). Raising one only
  refreshes open tabs (`packages/plugins/approvals/src/notify.ts:13`). A person learns of it from the thread itself, the sidebar number,
  the Threads or Summaries screens, or if the bot happens to @mention them.
- The sidebar number counts every waiting approval in the team (`clients/web/src/screens/approvals/count.ts`), although the server
  already returns how many *you* may decide (`mine`, `packages/plugins/approvals/src/routes.ts`).

**Build**
- A new notification kind `approval`, made when the event `approvals.approval.requested` arrives, for the people allowed to decide it
  (named approvers, otherwise team leads; never the person who asked).
- It appears under the bell, as a browser notification (also with the tab closed) and in the email digest. Pressing it opens the thread
  at the question. It is marked read once anyone decides.
- A row in notification settings to turn each route off.
- The Approvals number shows what you can decide.
- Likely files: `packages/plugins/notifications/src` (consumer, push, digest, a migration for the new kind and for pointing at an
  approval), `packages/shared`, `clients/web/src/notifications`, `count.ts`.

**Done when**
- A bot asks while the approver is on another screen: the bell count rises, and with browser alerts on, a system notification appears.
- Pressing it lands on the question with its buttons.
- A person who may not decide gets nothing, and their sidebar number leaves it out.
- After a decision, no approver still sees it as unread.

**Owner:** should browser alerts be on by default for approvals? May the sidebar number change from "all waiting" to "yours"?

## 2. "Try again" where a bot failed

**Why here:** failures are common enough to appear in many threads, and recovery should cost one press.

**Today**
- A failed run says "It stopped on a problem. Try again; ..." with nothing to press (`clients/web/src/channels/run-card/words.ts:243`,
  shown by `RunCard.tsx:302`; picture `docs/guide/user-manual/img/approvals.jpg`, "Failed after 30 min").
- The fixed "I couldn't answer: ... Try again ..." messages are also plain text
  (`packages/plugins/runtime-hermes/src/failure-notice.ts`).
- Only the one-to-one Chat screen has a retry button (`clients/web/src/screens/chat/ChatColumn.tsx`, `chat-retry`). I found no retry
  route for runs started in channels, threads or direct messages.

**Build**
- A server route that starts a new run with the same bot, thread and triggering message. Anyone who may post there may use it; the usual
  budget and permission checks apply; a second press while one is running does nothing.
- A "Try again" button on a failed run card and on a failure message. If the failed run had already done steps, confirm first: "It did
  5 steps before it stopped. Running again may repeat them."
- The old failure stays, marked "Tried again".
- Likely files: `packages/plugins/runtime-hermes/src` (and whichever code starts runs for other runner kinds), `packages/shared/src/api`,
  `run-card/RunCard.tsx`, `words.ts`.

**Done when**
- With the runner switched off, ask a bot in a channel; switch it on; press "Try again"; an answer arrives in the same thread without
  a new message from you.
- A double press starts one run. Someone who can only read the thread sees no button.

**Owner:** none.

## 3. A thread panel you can read

**Why here:** small change, seen every time anyone opens a thread.

**Today**
- At 1440 px the panel title is cut to "Thre..." because "Autoplay voice" and five icons take the row (`rs-thread-1440.png`; also
  `docs/guide/fresh-install/24-pod-channel-answer-1440.png`). The box is added for every thread
  (`clients/web/src/channels/ThreadPanel.tsx:337`).
- "Jump to latest" and two round up and down buttons sit on top of the text (`rs-thread-1440.png`).

**Build**
- Title and channel name get the space first; Follow and Close stay visible; "Autoplay voice" and the less used tools move into one
  "More" menu. Do the same for the direct message header, which has the same box.
- At most two floating controls at once, in a reserved strip or margin so that no line of text is covered. "Jump to latest" replaces the
  down arrow when both would show.
- Likely files: `ThreadPanel.tsx`, the thread tools component, `channels/voice/AutoplaySwitch.tsx`, `styles/channels.css`.

**Done when**
- At 1440, 1024 and 390 px a thread's title shows at least about 20 characters before any "...".
- Scrolled to the middle of a long thread, every line can be read in full.
- Autoplay still turns on and off, and is remembered.

**Owner:** the header box (P32-13) and the two round buttons (P34-12) were your requests. Say whether they may move as above.

## 4. Approvals that show what you are approving

**Why here:** small, and it makes the questions from item 1 quick and safe to answer.

**Today**
- List rows read "Committer wants to run a command" without the command, so each must be opened
  (`docs/guide/user-manual/img/approvals.jpg`; wording in `clients/web/src/screens/approvals/sentence.ts`).
- The card can say "Waiting for role:on-call.": role tags are printed as stored (`ApprovalCard.tsx:20-24`).
- Other cards print internal names such as `pages.write · pages/release-notes.md` (`ApprovalCard.tsx:216`;
  `e2e/__baselines__/visual/polish/screens.visual.spec.ts/approvals-list-1440-light.png`, an older picture).

**Build**
- Each row gets a second line: the first line of the command, or the page, file or recipient affected, plus team channel and asker.
- Roles read as people: "Waiting for Nadia or Omar (on-call)".
- A sentence for every tool that can need approval ("Change the page Release notes"); the internal name moves under "Details".
- The existing rule stays: anything longer than one line is opened and read before it can be approved.
- Likely files: `sentence.ts`, `ApprovalRow.tsx`, `ApprovalCard.tsx`, `approvals.css`.

**Done when**
- Two command approvals can be told apart in the list without opening either.
- No `role:` text and no dotted tool name appears outside "Details".

**Owner:** none. Worth checking during the work: the pictured thread shows a failed run and a question still offering "Allow once". Say
on the card if allowing can no longer have any effect.

## 5. No raw code or spilling text in messages

**Why here:** three small fixes to text that people read all day and that looks broken.

**Today**
- To-do items show link code literally: `[Bot Board](/t/engineering/boards?board=000...)` (`rs-thread-1440.png`; plain text at
  `clients/web/src/channels/todo-card/TodoCard.tsx:46` and `:50`, `taskview/TodoCompact.tsx:44`, `taskview/ThreadRail.tsx:45`).
- A Brain reply in a channel listed its sources as "message 01a20ea4-c3e5-..." (`docs/guide/user-manual/img/threads.jpg`). The repair
  step for bot text handles only file paths and code blocks (`packages/shared/src/text/paths.ts`, `repairBotMarkdown`).
- On a phone, numbered source labels under an answer run over their own borders
  (`docs/guide/fresh-install/m01-signed-in-390-light.png`; styles at `styles/channels.css`, `.thread .an-cite`).

**Build**
- Draw links and inline code inside to-do items (no headings or blocks) in all four places.
- Show a message id in a bot's message as a link such as "message in #video-check", through the existing `/open` address. Without
  access, say "a message you cannot open" and reveal nothing about it.
- Source labels keep two lines, then "...", inside the border.

**Done when**
- A to-do item containing a link shows a pressable name and no brackets.
- A new bot message that names a message id shows a link that opens it.
- At 390 px no source label overlaps the next one. (The picture predates P40-01, so reproduce first.)

**Owner:** none.

## 6. Show whether a bot can answer, and hold the first question

**Why here:** it hits at the worst moment, just after a bot is added or moved, but less often than the items above.

**Today**
- A just-placed bot answers every question with a fixed "I couldn't answer" message until its runner is ready; the install test asks
  throwaway questions to get past this (`e2e/onboarding/journey-lib.ts`, comment on `warmUp`). The last report measured 10 to 17 s to
  ready and 6 to 13 s more to a first answer, on bots already placed once (`docs/guide/fresh-install/fresh-install-report.json`). A
  first-time placement was reported to take about 70 s.
- The bot list calls such bots "active" and says it does not check. A bot placed with the newer `runs_on` setting is described as
  running "on the server itself", because only the older settings are read (`clients/web/src/screens/bots/availability.ts:23-27`).
- Runners already have states such as "Starting" and "Waiting for sign-in" (`screens/bots/runs-on.ts`); the bot list does not use them.

**Build**
- The server gives every member a simple state per bot: Ready, Getting ready, Needs an admin (with the reason), Off.
- Show it on the bot list, the bot page, the Chat bot picker and the @mention list.
- A question to a bot that is getting ready waits, with the run card's existing "Getting ready" label, and runs when ready. After the
  time limit it fails with the reason (and item 2's button).
- Likely files: the bots, runners and `runtime-hermes` plugins; `availability.ts`, `BotsSection.tsx`, composer mention list.

**Done when**
- Place a bot and ask at once: no failure message; the card says "Getting ready" and then the answer follows.
- A bot whose runner needs sign-in shows that state before anyone asks.
- No bot on a runner is described as running on the server.

**Owner:** how long may a question wait (suggestion: 3 minutes)?

## 7. Team memory that answers, or fails gracefully

**Why here:** it breaks "the team remembers", but the cause depends on machine load and needs measuring.

**Today**
- In the last install test, the Claude Code and Codex bots both failed to recall a fact: "the team memory didn't respond: I tried it
  twice" and "The memory tool timed out on both attempts" (`fresh-install-report.json`, `memory-claude`, `memory-codex`).
- A recall gives up after 15 s (`packages/plugins/memory-hindsight/src/hindsight.ts:164`). It was already made lighter on 2026-11-24
  (`budget: 'low'`, same file), and still fails on a loaded machine.
- The Hermes bot succeeded but took 41 s to answer (`memory-pod`).

**Build**
- First record how long recalls take and how many time out, and show both on the Health page.
- Then fix what the numbers show: for example a smaller second attempt, a configurable limit, or reserved capacity for the memory engine.
- When recall still fails, the tool tells the bot to look in messages and files instead, and the run card shows "Team memory was not
  available".
- Likely files: `memory-hindsight/src/{hindsight,provider,tools}.ts`, the `ops-health` plugin, deploy settings.

**Done when**
- Twenty recalls in a row on the live site, while a bot is working, all return.
- With the memory engine stopped, a bot still answers from search and says memory was unavailable.
- The Health page shows recall time and timeouts.

**Owner:** the fix may need more processor or memory on the machine.

## 8. People and bots within reach in the sidebar

**Why here:** small and felt by everyone, but it waits for your decision.

**Today**
- Eleven fixed entries plus the "New" button sit above the channels. At 1440 by 900, Direct messages and Bots are off screen
  (`rs-thread-1440.png`, `docs/guide/fresh-install/23-bot-pod-page-1440.png`; order in `clients/web/src/shell/nav.ts`).
- Admins also have the setup card at the bottom. It can already be folded to its title.

**Build** (proposal)
- Group Org chart, Jobs and Deliveries under a "More" row that each person can open, and pin entries out of it.
- Show Drafts only when there is a draft (the list already supports "show only when count is above zero").
- Keep the open section's entry visible even when it lives under "More".
- Likely files: `nav.ts`, `Sidebar.tsx`, sidebar preferences (shared type, server, a migration), `docs/engineering/conventions.md`.

**Done when**
- With the default layout and ten channels at 1440 by 900, the Direct messages heading is visible without scrolling.
- Pinning and unpinning survive a reload and follow the person to another device.

**Owner:** approve the change to the sidebar contract (the fixed order in `conventions.md`, which also omits Drafts and Deliveries today).

## 9. More phone screen for content

**Why here:** large gain on phones, none on desktop.

**Today**
- A Brain chat has three header rows and shows a "Shortcuts" link for a keyboard the phone lacks (`rs-chat-390.png`;
  `screens/chat/ChatScreen.tsx:534`).
- A thread has three header rows: back button, title, tools (`docs/guide/fresh-install/m01-signed-in-390-light.png`).
- The Threads screen spends about 220 px on tabs and filters before the first thread, with the list/grid switch alone on a row
  (`docs/guide/user-manual/img/phone-threads.jpg`).
- The same m01 picture tells an admin "You can read this thread but not reply."

**Build**
- Thread and Brain chat: one row (back, title, "More"). Bot and model pickers move into that menu or beside the message box.
- No "Shortcuts" link on touch screens.
- Threads: tabs in one row, search behind an icon, filters in one row that scrolls sideways; hide the grid switch on phones.
- First find why m01 refuses a reply. If access really is read-only, say why and offer the way in (join the channel).

**Done when**
- At 390 by 844, thread and Brain chat headers are one row, and the first thread on Threads starts within 190 px of the top.
- Every moved control is still reachable.

**Owner:** none. Update the phone pictures with the work (P34-07, P34-08 are not built). Build after item 3 (same header).

## 10. Boards you can scan

**Why here:** it matters mainly to people who plan work on boards.

**Today**
- A column name breaks mid-word, "IN PROGRES / S", and "Add column" is cut off at the right edge
  (`docs/guide/user-manual/img/boards.jpg`; `styles/boards.css`, `.bd-col-head h3`).
- A board can be chosen but not searched or narrowed to one person (`screens/boards/BoardView.tsx`). The pictured board has 10 open and
  53 done cards, many "nobody yet".

**Build**
- Names wrap only between words; the count moves under the name when space is short; "Add column" scrolls fully into view.
- A bar above the board: search by title, and "Everyone / Mine / No owner". The choice is kept in the page address.
- "Done" shows the newest 10 with "Show older".
- Likely files: `BoardView.tsx`, `board.ts`, `ColumnHeader.tsx`, `boards.css`.

**Done when**
- At 1440 and 1024 px no column name breaks inside a word and "Add column" is readable.
- "Mine" shows only your cards, survives a reload, and a copied address shows the same view.

**Owner:** none.

## Noticed, not ranked

- Setup wizard: "A server with that name already exists." offers no way on
  (`docs/guide/fresh-install/14-wizard-servers-command-1440.png`). Admins only, during setup.
- A Brain answer offers both "Save it as a page" and "Save as page" (`rs-chat-390.png`).
- The bell reads "99+" in many pictures. I did not look into why.
- Left out because already fixed: summaries cut off mid-sentence (commit 38977cdb).

## What was looked at

- Rules and plan: `CLAUDE.md`, `MISTAKES.md` (opening part), `docs/engineering/conventions.md`, the relevant parts of `PLAN.md`;
  searches in `docs/plans/`.
- Pictures: a selection from `docs/guide/fresh-install/`, `docs/guide/user-manual/img/`, `e2e/__baselines__/visual/` and `rs-before/`,
  not every file.
- The code files named above.

## What could not be verified

- Nothing was run or tried on a site. "Today" rests on pictures (dated 2026-11-25 to 2026-11-30, baselines older) and on reading code.
  Reproduce each problem before fixing it.
- The `journey-shots` picture folder did not exist.
- The 70 s start-up figure is not in the committed report; it holds the 10 to 17 s rerun.
- Why recall is slow (load, engine or settings) is unknown.
- Why the phone picture refuses a reply (item 9) is unknown.
- `STATUS.md` was not read through. "New" means no matching PLAN row or code turned up in the searches, which were not exhaustive.
