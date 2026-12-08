# Message priority (P49-01)

What it is: a person writing a top-level message in a channel or a direct message may mark it **Important** or **Urgent**, ask readers to **acknowledge** it, and (urgent only) ask for **persistent notifications**: the
people it is for are told again every 5 minutes, up to 10 times, until they acknowledge it or reply. Owner request, 2026-12-08, modelled on Mattermost's "Message priority" menu (the menu text below is that menu's).

## Rules (decided here; the owner may change them)
- Levels: Standard (no mark, stored as nothing), Important (blue circle with an exclamation mark), Urgent (red warning triangle). A label (`IMPORTANT`, `URGENT`) shows next to the time of the message.
- Only a **person's top-level message** in a channel or direct message carries a mark: not a thread reply, not a voice message, not a bot's message (400 with a plain sentence). Editing keeps the mark; a forward does not copy it.
- **Request acknowledgement** (Important and Urgent): the message shows an Acknowledge button to every reader, with who has acknowledged (count and the newest five). Pressing again does nothing; Undo takes it back.
  Anyone who can read the channel may acknowledge (not bots). The author sees the full list.
- **Persistent notifications** (Urgent only): for the people the message is *for*: the other person of a direct message, or the people the message mentions in a channel (an `@channel`/`@here` expands as it does for any
  mention, capped at 50 people; more is refused with `persistent_needs_people` / a plain sentence). Every 5 minutes, up to 10 times, each such person who has not acknowledged (when an acknowledgement was asked for) and has
  not replied in the thread or sent a message in the direct message since, gets the notification again. It stops when the message is deleted, the person can no longer read the channel, or the 10 are used.
  A reminder goes through the person's Do not disturb the same way a mention does, and ignores the channel being muted (it is an urgent message the sender chose to repeat).
- Stored: `meta.priority = { level, ack, persistent }` on the message (server writes it from the request's `priority`; clients cannot set `meta`). Acknowledgements and the reminder state are their own tables.

## Contract (done, in `packages/shared`, commit "P49-01: the contract…")
`MessagePriorityChoice` (the request), `MessagePriority` (`meta.priority`), `PostMessageRequest.priority`, `ChannelMessage.ack` (`MessageAckSummary`), routes in `api/channels/acks.ts`
(`POST|DELETE /api/channels/:channelId/messages/:messageId/ack`, `GET …/acks`), push `message.ack_changed` (`MessageAckChangedPush`), events `channel.message.acked` (audited) and `channel.message.nudged` (consumed by notifications).

## Menu text (Message priority)
Title "Message priority". Options with icons: Standard, Important, Urgent (a check on the chosen one). Toggle "Request acknowledgement" / "An acknowledgement button will appear with your message".
Toggle "Send persistent notifications" / "Recipients will be notified every 5 minutes until they acknowledge or reply" (enabled only for Urgent). Buttons Cancel and Apply. The composer's format bar has the button (an
info icon, coloured while a mark is chosen); the mark applies to the next message only and is cleared after sending.
