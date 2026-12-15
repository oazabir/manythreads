# Rate limits and lockouts on credential routes

Every route that grants, recovers or changes a credential or a session carries an explicit, low limit. This page lists each one: the
number, the window, what it is counted per, and the lockout that follows repeated wrong guesses. Over a limit the answer is
`429` with the error code `rate_limited` and a `retry-after` header (whole seconds). The numbers live in one list in the code
(`ABUSE_ROUTES` in `packages/shared/src/common/abuse-limits.ts`); a test fails if this page and that list drift apart, and
`packages/server/test/abuse.test.ts` bursts every route past its limit and checks the `429` and the header.

**Per replica.** All counters are kept in the memory of one server process (PLAN D3), never in the database. With more than one
server replica each replica counts alone, so the effective limit is the number below times the number of replicas, and a restart
clears every counter and every lock. The chart runs one replica today (`docs/deploy.md`). Nothing here is shared across replicas.

**Which address.** "Per address" means the client address the server derives, not what the client writes. The server trusts the
`X-Forwarded-For` header only for as many proxy hops as `MANYTHREADS_TRUST_PROXY` says (the chart: `server.trustProxy`, 2 for
Traefik plus the web pod's nginx; one more behind Cloudflare). Entries a client wrote in front of the proxies' own entries are ignored,
so a client that sends a made-up `X-Forwarded-For` keeps the same counter (tested). An IPv6 client is counted by its /64 network and an
IPv4-mapped IPv6 address as the IPv4 one, so a visitor cannot get a fresh counter by changing the low bits. Three cautions: (1) with no proxy hops configured
the header is ignored entirely, so every visitor behind a proxy would share one counter, the proxy's; (2) a workload inside the cluster
that calls the server's own Service directly, bypassing the ingress and nginx, can pick its own address, because there is no proxy to
append the real one. The chart's team pods cannot do this (their namespace denies every private address, so they reach the server only through the public address and the proxies); keep it that way for any other workload you add; (3) **a k3s node whose Traefik Service has `externalTrafficPolicy: Cluster` (the k3s default) rewrites
the source address of every connection to the node's bridge address (`10.42.0.1`), so the forwarded chain says that address for every visitor, whatever the
hop count.** Found on the live site on 2026-10-30: nginx in the web pod logged `X-Forwarded-For: 10.42.0.1` for a request that came through Cloudflare. Behind
Cloudflare the chart therefore also sets `MANYTHREADS_CLIENT_IP_HEADER=cf-connecting-ip` (a header Cloudflare writes itself; the server uses it when it is
one valid address and ignores a made-up one); outside Cloudflare, give the Traefik Service `externalTrafficPolicy: Local` (and keep the hop count), or the
limits and locks are shared by everyone. Because the header is only trustworthy when nobody but Cloudflare can reach the origin, close the origin to
Cloudflare's ranges (`docs/deploy.md`, Cloudflare step 6). The workspace HTTPS check (Settings > Workspace) shows the address the server derived.

**NAT.** A whole team behind one office address shares each "per address" counter. The numbers are chosen so that ordinary use
(a few sign-ins, a link or two a minute) never reaches them, while a guessing script does within seconds. Counters that guard a
secret someone could guess are tighter per account (the lockouts below), not per address.

## Routes

"Key" is what the counter is per: **address** (client address, even for a signed-in caller), **person** (the signed-in person, so an
office behind one address does not share it), or **failures** (only wrong secrets count, per client address; the route answers `401`
until the limit and `429` after). "Before" is the limit before task P10-14; "none" means the route had no limit of its own.

| Route | Before | Limit | Window | Key | Lockout after wrong guesses |
|---|---|---|---|---|---|
| `POST /api/auth/password/sign-in` | 60 per 60 s (actor, else address) | 30 per 60 s | 60 s | address | 5 failures per email and address lock that pair 15 min; 25 failures per email from any address lock the account 15 min |
| `POST /api/auth/password/reset-request` | 10 per 60 s | 5 per 60 s | 60 s | address | none (also: one mail per account per minute) |
| `POST /api/auth/password/reset` | 20 per 60 s | 5 per 60 s | 60 s | address | 10 refused links per address in 15 min lock the address 15 min; a good reset lifts the account's sign-in lock |
| `POST /api/auth/email/verify` | 20 per 60 s | 10 per 60 s | 60 s | address | 10 refused links per address in 15 min lock the address 15 min |
| `GET /api/bootstrap/:token` | 30 per 60 s | 10 per 60 s | 60 s | address | 10 refused tokens per address in 15 min lock the address 15 min |
| `POST /api/bootstrap/:token` | 10 per 60 s | 5 per 60 s | 60 s | address | same lock as the line above (one count for both) |
| `GET /api/invitations/:token` | 30 per 60 s | 10 per 60 s | 60 s | address | 10 refused tokens per address in 15 min lock the address 15 min |
| `POST /api/invitations/:token/accept` | 10 per 60 s | 10 per 60 s | 60 s | address | same lock as the line above (one count for both) |
| `GET /api/auth/oidc/:providerId/start` | 120 per 60 s (actor, else address) | 30 per 60 s | 60 s | address | none: no secret is guessed here |
| `GET /api/auth/oidc/callback` | 120 per 60 s (actor, else address) | 30 per 60 s | 60 s | address | the one-time `state` is single use and bound to the browser's cookie |
| `POST /api/auth/mfa/verify` | none | 20 per 60 s | 60 s | address | 5 wrong tries end the challenge; 10 wrong second steps per person in 15 min lock the second step 15 min |
| `POST /api/auth/mfa/passkey-options` | none | 20 per 60 s | 60 s | address | none: the challenge is single use |
| `POST /api/auth/passkeys/sign-in/options` | none | 30 per 60 s | 60 s | address | none: no secret is guessed here |
| `POST /api/auth/passkeys/sign-in/verify` | none | 20 per 60 s | 60 s | address | an answer that does not verify is refused and written to the audit log |
| `POST /api/auth/password/change` | 5 per 60 s | 5 per 60 s | 60 s | person | 5 wrong current passwords lock the change for that person 15 min |
| `POST /api/auth/email/verify-request` | 5 per 60 s | 5 per 60 s | 60 s | person | none |
| `POST /api/auth/sign-out` | none | 30 per 60 s | 60 s | person | none |
| `POST /api/auth/sign-out-everywhere` | none | 10 per 60 s | 60 s | person | none |
| `GET /api/auth/sessions` | none | 60 per 60 s | 60 s | person | none |
| `DELETE /api/auth/sessions/:id` | none | 30 per 60 s | 60 s | person | none |
| `GET /api/auth/mfa` | none | 60 per 60 s | 60 s | person | none |
| `POST /api/auth/mfa/totp/begin` | none | 10 per 60 s | 60 s | person | none |
| `POST /api/auth/mfa/totp/confirm` | none | 10 per 60 s | 60 s | person | 5 wrong codes per person in 15 min lock adding a factor 15 min |
| `POST /api/auth/mfa/factors/:id/remove` | none | 10 per 60 s | 60 s | person | 5 wrong passwords lock removing a factor or making recovery codes for that person 15 min |
| `POST /api/auth/mfa/recovery-codes` | none | 5 per 60 s | 60 s | person | same lock as the line above |
| `POST /api/auth/passkeys/register/options` | none | 10 per 60 s | 60 s | person | none |
| `POST /api/auth/passkeys/register/verify` | none | 10 per 60 s | 60 s | person | none |
| `POST /api/teams/:slug/invitations` | none | 30 per 60 s | 60 s | person | none |
| `POST /api/invitations` | none | 30 per 60 s | 60 s | person | none |
| `POST /api/workspace/invitations/:id/resend` | none | 30 per 60 s | 60 s | person | none |
| `POST /api/teams/:slug/bots/:botSlug/pairing-tokens` | 10 per 60 s | 10 per 60 s | 60 s | person | none |
| `POST /api/teams/:slug/bots/:botSlug/pairing-tokens/rotate` | 10 per 60 s | 10 per 60 s | 60 s | person | none |
| `DELETE /api/teams/:slug/bots/:botSlug/pairing-tokens` | 30 per 60 s | 30 per 60 s | 60 s | person | none |
| `POST /api/teams/:slug/runners/:runnerId/token` | 30 per 60 s | 30 per 60 s | 60 s | person | none |
| `DELETE /api/teams/:slug/runners/:runnerId/token` | 30 per 60 s | 30 per 60 s | 60 s | person | none |
| `POST /api/channels/:channelId/webhooks` | 30 per 60 s | 30 per 60 s | 60 s | person | none |
| `POST /api/webhooks/:webhookId/rotate` | 30 per 60 s | 30 per 60 s | 60 s | person | none |
| `DELETE /api/webhooks/:webhookId` | 30 per 60 s | 30 per 60 s | 60 s | person | none |
| `POST /api/webhooks/:webhookId/signing-secret` | 30 per 60 s | 30 per 60 s | 60 s | person | none |
| `DELETE /api/webhooks/:webhookId/signing-secret` | 30 per 60 s | 30 per 60 s | 60 s | person | none |
| `POST /api/channels/:channelId/provider-hooks` | none | 10 per 60 s | 60 s | person | none |
| `POST /api/provider-hooks/:endpointId/rotate` | none | 10 per 60 s | 60 s | person | none |
| `PUT /api/provider-hooks/:endpointId/signing-secret` | none | 10 per 60 s | 60 s | person | none |
| `POST /api/me/bridges/:provider/link-code` | none | 5 per 600 s | 600 s | person | one-time code: 8 digits, ten minutes, single use; a chat gets 5 wrong codes in 15 min before it is locked out |
| `POST /api/channels/:channelId/bridge-links/:provider/code` | none | 5 per 600 s | 600 s | person | one-time code: 8 digits, ten minutes, single use; a chat gets 5 wrong codes in 15 min before it is locked out |
| `PUT /api/admin/bridges/:provider/credentials` | none | 20 per 60 s | 60 s | person | none |
| `POST /api/admin/people/:personId/offboard-connections` | none | 10 per 60 s | 60 s | person | none |
| `POST /api/channels/:channelId/api-tokens` | none | 30 per 60 s | 60 s | person | none |
| `POST /api/api-tokens/:tokenId/rotate` | none | 30 per 60 s | 60 s | person | none |
| `DELETE /api/api-tokens/:tokenId` | none | 30 per 60 s | 60 s | person | none |
| `POST /api/outgoing-hooks/:hookId/signing-secret` | none | 30 per 60 s | 60 s | person | none |
| `DELETE /api/outgoing-hooks/:hookId/signing-secret` | none | 30 per 60 s | 60 s | person | none |
| `POST /api/teams/:slug/repo/app-token` | 120 per 60 s | 120 per 60 s | 60 s | person | none |
| `PUT /api/teams/:slug/projects/:projectId/push-credential` | 20 per 60 s | 20 per 60 s | 60 s | person | none |
| `POST /api/teams/:slug/hermes/connections` | 20 per 60 s | 20 per 60 s | 60 s | person | none |
| `POST /api/admin/bot-runners` | 20 per 60 s | 20 per 60 s | 60 s | person | none |
| `PATCH /api/admin/bot-runners/:id` | 30 per 60 s | 30 per 60 s | 60 s | person | none |
| `POST /api/admin/bot-runners/:id/test` | 20 per 60 s | 20 per 60 s | 60 s | person | none |
| `PUT /api/admin/bot-runners/:id/credentials` | 20 per 60 s | 20 per 60 s | 60 s | person | none |
| `DELETE /api/admin/bot-runners/:id/credentials` | 20 per 60 s | 20 per 60 s | 60 s | person | none |
| `POST /api/admin/bot-runners/:id/check` | 20 per 60 s | 20 per 60 s | 60 s | person | none |
| `POST /api/admin/bot-runners/:id/agent-auth/login` | none | 20 per 60 s | 60 s | person | none |
| `POST /api/admin/bot-runners/:id/agent-auth/answer` | none | 10 per 60 s | 60 s | person | none: the code or key goes to the agent, which decides; the bridge ends a sign-in after 5 answers |
| `POST /api/admin/bot-runners/:id/agent-auth/cancel` | none | 20 per 60 s | 60 s | person | none |
| `POST /api/admin/bot-runners/:id/agent-auth/logout` | none | 10 per 60 s | 60 s | person | none |
| `PUT /api/admin/bot-runners/:id/sign-in-scope` | none | 10 per 60 s | 60 s | person | none |
| `PUT /api/admin/bot-runners/default` | 30 per 60 s | 30 per 60 s | 60 s | person | none |
| `POST /api/admin/bot-servers` | 20 per 60 s | 20 per 60 s | 60 s | person | none |
| `POST /api/admin/bot-servers/:id/code` | 20 per 60 s | 20 per 60 s | 60 s | person | none |
| `POST /api/admin/bot-servers/:id/rotate-key` | 10 per 60 s | 10 per 60 s | 60 s | person | none |
| `DELETE /api/admin/bot-servers/:id` | 20 per 60 s | 20 per 60 s | 60 s | person | none |
| `POST /api/bridge/enrol` | 20 per 60 s | 20 per 60 s | 60 s | address | enrolment code: 160 random bits, single use, 15 minutes; 10 refused codes per address in 15 minutes lock the address for 15 minutes |
| `GET /api/bridge/repos` | 120 per 60 s | 120 per 60 s | 60 s | address | bridge key: 256 random bits; 10 refused keys per address in 15 minutes lock the address for 15 minutes; one poll every 30 seconds per server |
| `GET /api/bridge/connect` | 60 per 60 s | 60 per 60 s | 60 s | address | bridge key: 256 random bits; 10 refused keys per address in 15 minutes lock the address for 15 minutes |
| `POST /api/admin/bot-runners/old-connections/:connectionId/adopt` | 20 per 60 s | 20 per 60 s | 60 s | person | none |
| `PUT /api/workspace/agent-updates` | 30 per 60 s | 30 per 60 s | 60 s | person | none |
| `POST /api/workspace/agent-updates/run` | 10 per 60 s | 10 per 60 s | 60 s | person | none |
| `POST /api/workspace/agent-updates/updater-key` | 5 per 60 s | 5 per 60 s | 60 s | person | none |
| `PUT /api/workspace/backups` | 30 per 60 s | 30 per 60 s | 60 s | person | none |
| `POST /api/workspace/backups/run` | 10 per 60 s | 10 per 60 s | 60 s | person | none |
| `POST /api/workspace/backups/test-s3` | 10 per 60 s | 10 per 60 s | 60 s | person | none |
| `POST /api/backup-job/claim` | 60 per 60 s | 60 per 60 s | 60 s | address | job token: 256 random bits; 10 refused tokens per address in 15 minutes lock the address for 15 minutes; one call every 5 minutes |
| `POST /api/backup-job/report` | 60 per 60 s | 60 per 60 s | 60 s | address | job token: same lock as the claim line above |
| `POST /api/agent-updater/claim` | 60 per 60 s | 60 per 60 s | 60 s | address | updater key: 256 random bits; 10 refused keys per address in 15 minutes lock the address for 15 minutes; one call every 10 minutes |
| `POST /api/agent-updater/report` | 120 per 60 s | 120 per 60 s | 60 s | address | updater key: same lock as the claim line above |
| `POST /api/teams/:slug/connections` | 20 per 60 s | 20 per 60 s | 60 s | person | none |
| `PATCH /api/connections/:id` | 30 per 60 s | 30 per 60 s | 60 s | person | none |
| `PUT /api/connections/:id/credentials/:name` | 20 per 60 s | 20 per 60 s | 60 s | person | none |
| `DELETE /api/connections/:id` | 30 per 60 s | 30 per 60 s | 60 s | person | none |
| `POST /api/me/connections/:provider/start` | 20 per 60 s | 20 per 60 s | 60 s | person | none |
| `GET /api/me/connections/:provider/callback` | 30 per 60 s | 30 per 60 s | 60 s | person | one-time state: single use, bound to the person who started it, ten minutes |
| `DELETE /api/me/connections/:provider` | 30 per 60 s | 30 per 60 s | 60 s | person | none |
| `PUT /api/admin/connections/oauth-apps/:provider` | 20 per 60 s | 20 per 60 s | 60 s | person | none |
| `DELETE /api/admin/connections/oauth-apps/:provider` | 20 per 60 s | 20 per 60 s | 60 s | person | none |
| `POST /api/channels/:channelId/meetings` | none | 10 per 60 s | 60 s | person | none |
| `POST /api/meetings/:meetingId/join` | none | 60 per 60 s | 60 s | person | none |
| `POST /api/meetings/:meetingId/token` | none | 60 per 60 s | 60 s | person | none |
| `POST /api/scheduled-meetings/:scheduledMeetingId/join` | none | 60 per 60 s | 60 s | person | none |
| `POST /api/meetings/media-webhook` | none | 120 per 60 s | 60 s | address | media server signature: a call without a valid signature answers `401` and changes nothing |
| `POST /api/guest-links/peek` | none | 30 per 60 s | 60 s | address | guest link (32 random bytes, kept as a hash, sent in the body, never in the address): 20 refused links per address in 15 minutes lock the address for 15 minutes; an unknown, expired, turned-off and used-up link all answer the same `404` |
| `POST /api/guest-links/knock` | none | 10 per 60 s | 60 s | address | the same lock; also 20 knocks a minute per link, at most 10 guests waiting per call and 3 waiting from one address (`429`) |
| `GET /api/guest/session` | none | 120 per 60 s | 60 s | address | guest cookie (256 random bits, one call): a refused cookie counts in the same lock |
| `POST /api/guest/token` | none | 30 per 60 s | 60 s | address | the same lock; a media token only while the guest is let in and the call is live |
| `POST /api/guest/leave` | none | 60 per 60 s | 60 s | address | the same lock |
| `POST /api/guest/heartbeat` | none | 60 per 60 s | 60 s | address | the same lock |
| `POST /api/guest/consent` | none | 30 per 60 s | 60 s | address | the same lock; only while the guest is let in and the call is transcribed |
| `POST /api/guest/segments` | none | 240 per 60 s | 60 s | address | the same lock; lines only from a guest let in who said yes, at most 20 a request |
| `POST /api/meetings/:meetingId/guest-links` | none | 10 per 60 s | 60 s | person | at most 10 links of one call work at once |
| `DELETE /api/meetings/:meetingId/guest-links` | none | 10 per 60 s | 60 s | person | none |
| `DELETE /api/meetings/:meetingId/guest-links/:linkId` | none | 30 per 60 s | 60 s | person | turns off one link; the starter, a lead or an admin |
| `POST /api/meetings/:meetingId/guests/:guestId/admit` | none | 60 per 60 s | 60 s | person | none |
| `POST /api/meetings/:meetingId/guests/:guestId/deny` | none | 60 per 60 s | 60 s | person | none |
| `POST /api/meetings/:meetingId/guests/:guestId/remove` | none | 60 per 60 s | 60 s | person | none |
| `POST /api/channels/:channelId/surfaces/:surfaceId/events` | none | 60 per 60 s | 60 s | person | at most 100 answers wait for the bot per screen: the 101st is `429` until the bot has redrawn or updated it |
| `POST /api/channels/:channelId/surfaces/:surfaceId/data/:nodeId` | none | 120 per 60 s | 60 s | person | one read tool call as the person looking; at most 4 of a person's calls run at once on a server (the 5th is `429`); a part refreshes at most every 10 s, so 120 a minute carries about 20 live parts |
| `POST /api/mcp/runs` | 60 per 60 s (wrong tokens not counted apart) | 60 per 60 s | 60 s | address | wrong pairing tokens count in the failures counter below |
| `POST /api/mcp/bots/:botId` | 60 failures per 60 s | 60 per 60 s | 60 s | failures | 61st wrong bot token in a minute and onward: `429` |
| `POST /mcp` | 60 failures per 60 s | 60 per 60 s | 60 s | failures | 61st wrong bot or run token in a minute and onward: `429` |
| `GET /api/runs/self` | none | 60 per 60 s | 60 s | failures | 61st wrong or ended run token in a minute and onward: `429`; a run may also ask at most 120 times a minute (the publisher of a Claude or Codex pod asks here) |
| `GET /api/runs/self/push-credential` | none | 60 per 60 s | 60 s | failures | 61st wrong or ended run token in a minute and onward: `429`; a run may also ask at most 120 times a minute (the publisher of an enrolled server asks here for the push credential of one project) |
| `GET /api/runs/self/kubeconfig` | none | 60 per 60 s | 60 s | failures | 61st wrong or ended run token in a minute and onward: `429`; a run may also ask at most 120 times a minute (the bridge of an enrolled server asks here at the start of its deployer's run) |
| `POST /api/llm/runs/:runId/v1/chat/completions` | 60 failures per 60 s | 60 per 60 s | 60 s | failures | 61st wrong run token in a minute and onward: `429` |
| `GET /api/runners/connect` | 60 per 60 s | 60 per 60 s | 60 s | address | none (the socket closes at once on a wrong runner token) |
| `POST /hooks/:webhookId/:secret` | 600 per 60 s (actor, else address) | 600 per 60 s | 60 s | address | 30 calls that name no live webhook or carry a wrong secret in 5 min lock the address 5 min (then failing calls get `429`; a call with the right secret is never refused by the lock, because senders share addresses) |
| `POST /hooks/apps/:endpointId` | none | 600 per 60 s | 60 s | address | a call without a valid provider signature answers `401` and changes nothing; a refused call is recorded per endpoint. Before the signature is checked a call counts only against its own address (120 per 60 s per endpoint and address); the 120 a minute for the whole endpoint counts signed calls only, so a stranger cannot use up the minute of the provider's real deliveries |
| `POST /hooks/bridges/:provider/:accountId` | none | 600 per 60 s | 60 s | address | a call without a valid chat app signature or secret header answers `401` and changes nothing; a refused call is counted per account |
| `GET /hooks/bridges/:provider/:accountId` | none | 600 per 60 s | 60 s | address | answers only a challenge with the right signature |
| `POST /api/slack/chat.postMessage` | none | 30 per 300 s | 300 s | failures | 30 calls with an unknown token in 5 min lock the address 5 min (then failing calls get `429`; a call with a right token is never refused by the lock). Each token also has its own limit of 60 calls a minute, answered `429` with `Retry-After` in the Slack way |
| `POST /api/slack/chat.update` | none | 30 per 300 s | 300 s | failures | 30 calls with an unknown token in 5 min lock the address 5 min (then failing calls get `429`; a call with a right token is never refused by the lock). Each token also has its own limit of 60 calls a minute, answered `429` with `Retry-After` in the Slack way |
| `POST /api/slack/reactions.add` | none | 30 per 300 s | 300 s | failures | 30 calls with an unknown token in 5 min lock the address 5 min (then failing calls get `429`; a call with a right token is never refused by the lock). Each token also has its own limit of 60 calls a minute, answered `429` with `Retry-After` in the Slack way |
| `POST /api/slack/reactions.remove` | none | 30 per 300 s | 300 s | failures | 30 calls with an unknown token in 5 min lock the address 5 min (then failing calls get `429`; a call with a right token is never refused by the lock). Each token also has its own limit of 60 calls a minute, answered `429` with `Retry-After` in the Slack way |
| `POST /api/slack/auth.test` | none | 30 per 300 s | 300 s | failures | 30 calls with an unknown token in 5 min lock the address 5 min (then failing calls get `429`; a call with a right token is never refused by the lock). Each token also has its own limit of 60 calls a minute, answered `429` with `Retry-After` in the Slack way |
| `GET /api/slack/auth.test` | none | 30 per 300 s | 300 s | failures | same lock as the line above |

The two bridge locks (wrong enrolment codes, wrong bridge keys) are counted in memory in one site process: with several site replicas each keeps its own count, so the allowance is ten per replica.

Also locked, though not a route in the table: `POST /api/test/session` (only mounted on a throwaway test server that sets
`MANYTHREADS_TEST_AUTH_TOKEN`): 10 wrong tokens per address in 15 min lock the address 15 min; a right token never counts.

Not on the list: `POST /api/slack-compat/chat.postMessage` (a spike plugin that is off unless `MANYTHREADS_SPIKE_SLACK_COMPAT=1`; it keeps its own 60 per 60 s limit).

Not credential routes, so not on the list: `GET /api/session` (reads who you are), `GET /api/auth/oidc/methods` (60 per 60 s), the
live socket `/ws` (it checks the session cookie it is given and grants nothing), and every ordinary read and write, which keep the
limits they declare.

## How a lockout behaves

- **Temporary.** Every lock lasts 15 minutes (the webhook lock 5) and expires by itself. A call made while a lock holds is refused
  without being counted, so it does not extend the lock: an attacker cannot keep a person out by hammering a locked account, only
  by waiting out each lock and failing again.
- **What the person sees.** `429` with the message "Too many failed attempts … Try again in N minutes." and a `retry-after`.
  The wording never says whether the email exists: unknown emails lock exactly like known ones.
- **A locked-out owner has ways back.** The reset link (`Email me a reset link`) is not blocked by the sign-in lock, and a completed
  reset lifts the account's lock; organisation sign-in (OIDC) is a separate route; and an operator can set a password with
  `pnpm --filter @manythreads/server admin set-password <email>`. Restarting the server also clears every lock.
- **Why two sign-in locks.** The email-and-address lock (5 failures) stops one machine guessing; the account lock (25 failures from
  any address) stops guesses spread over many addresses. The account lock is deliberately higher so one stranger cannot lock an
  owner out cheaply: it takes five different addresses, each locked in turn.
- **Audit.** Each failed password sign-in is already an audit event (`identity.session.sign_in_failed`, with the reason
  `wrong_password`, `suspended`, `method_disabled` or `locked`); see `docs/plugins/audit.md`.

## Adding a credential route

Add the route to `ABUSE_ROUTES` first, read its number with `abuseLimit(method, path)` in the route's `rateLimit`, set
`rateLimitBy: 'address'` when nobody is signed in, and add the line to the table above in the same change. Where a secret is
guessed, add the lockout (`createLockout` and `guardRedemption` from `@manythreads/sdk`). The tests walk the list, so a route
that is listed but not limited, or limited to another number, fails.
