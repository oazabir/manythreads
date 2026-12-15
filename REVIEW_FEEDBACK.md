# Review feedback: Settings screens

Date: 2026-12-15. Task: P55-01. Site reviewed: the live deployment, as an admin, 26 screens (20 workspace pages, 5 team pages for "Engineering", and the Setup page that the Settings menu links to), each at 1440 px and at 390 px (phone).

## How the review was done

- Five independent Opus agents, each given a group of screens and the screenshots. None was told what we think of the product, and none could change anything on the site (read-only).
- Each agent answered three questions for every screen: **Q1** is it intuitive, **Q2** is this how similar products in the market do it, **Q3** is the UI design perfect. Each ended every screen with a fix list rated high / medium / low.
- Comparisons with other products are the agents' own, **mostly from memory** (they say where they are unsure). Treat them as pointers to check, not as verified facts.
- The agents judged screenshots, not the code. Statements about what the software does (for example "this switch does nothing") come from what the page says. I checked a few against the screenshots (the Roles page says "No role tags yet" while Members shows three role tags; "Chat apps" appears twice in the left menu; the Domain & HTTPS page is 412 px wide in a 390 px window; model names are cut off in the Aliases table). I did not check the rest against the code.
- Screens: People = General, Sign-in, Members, Roles. Bots and models = LLM, Runners, Brain, Memory sharing, Connected apps, Chat apps. Security and setup = Data protection, Domain & HTTPS, Audit, Setup, System health. Operations = Jobs, Maintenance, Agent updates, Backups, Usage, Import. Team = Roster, Template, Channels, Connections, Usage.

## Fixed in this task (before the review)

- **LLM → Guard:** the four presets had no styling and ran together; they are now four cards with a clear selected state.
- **LLM → Aliases:** the "Fallbacks" column of seven unlabelled switches is now "If it fails, try": an ordered list of chips (1, 2, 3), an "Add a fallback" list, "Nothing. The call fails." when empty, and a one-line explanation above the table.
- Both are live. The review below was taken after these changes, so the reviewers saw the new versions.

## Themes that appear on several screens (my reading of the five reports)

1. **One fact, two places, two names.** The password sign-in switch is on General and on Sign-in. Job retention is on Jobs, Maintenance and the log settings. "Connected apps", "Connections", "Connectors" and "Connected accounts" all exist. "Chat apps" appears twice in the left menu (once under Account, once under Bots and models).
2. **Pages contradict each other or themselves.** Roles says "No role tags yet" while Members shows role tags. Setup marks "Address and HTTPS" done while that page shows failing checks, and the page says both "Let's Encrypt" and "through Cloudflare". Team Usage shows 15 Brain answers and "No answers in this range" for Brain quality. Usage shows $12.30 (30 days) next to $0.15 of $25 (calendar month). Agent updates shows "this machine 2.1.347 · newest 2.1.333".
3. **Controls that look real but do nothing yet, or do nothing visible.** The per-team "hosts a team may reach" switch says in its own intro that it does not stop anything yet. The log and memory-note retention fields only count unless an environment variable is set. Import's upload is disabled with no reason.
4. **When does a change take effect?** Five different ways on the LLM page alone: instant switch, a Save per row, "Save guard", no Save at all, "Set up". Disabled Save buttons are dark grey blocks with barely readable text, on almost every page.
5. **Dangerous actions look like ordinary buttons.** Remove (people, connections, providers), Archive team, Delete runner, Closed (pod network), Run now (removes data), a new key that kills the old one: no danger styling and usually no sign of a confirmation.
6. **Status is drawn many different ways** (the agents counted up to seven badge styles), and "state" is often missing where operators expect it (runners all say "Ready", no busy/offline/last seen; backups do not say which copies still exist).
7. **Dates, selects and pickers are inconsistent.** At least three date formats (some without a time zone), three kinds of day/time picker, native selects about 20 px tall next to 40 px inputs.
8. **First-time setup gaps.** Sign-in never shows the callback URL to paste into Google or Microsoft; no list of configured providers; Chat apps asks for ids with no help and no next step; Backups has no restore, download or verify and no warning that the chosen destination does not survive losing the machine.
9. **Phone layout.** One real defect: Domain & HTTPS scrolls sideways (the app-address box and the command blocks do not wrap). Several pages are long stacks of label/value cards (Members about 230 px per person; Audit is 8,500 px tall).
10. **Team settings versus workspace settings are not distinguishable** on the page (titles do not say "Team", the team menu is below the fold on desktop, and some names repeat).

## Most severe findings per group (from the agents' own summaries)

**People:** Roles and Members contradict each other; the password switch is on two pages; Sign-in leaves a first-time admin stuck (no callback URL, no provider list); "Second sign-in step" hides a lock-out warning for the admin and needs a confirmation.

**Bots and models:** Budget row shows the limit but not the spend; providers can only be removed, not edited or given a new key; the Aliases table cuts off model ids; Runners rows carry up to nine same-weight buttons and no busy/offline state; Pod network has no Save and one click could cut every pod's network access; Chat apps enables "Set up WhatsApp" with its required id empty and disables Teams with no reason; Brain and Connected apps are read-only but sit in Settings.

**Security and setup:** the per-team allowed-hosts switch enforces nothing; "Workspace default" cannot be understood (the same two sentences repeated on every row, no effective value shown); pages disagree about HTTPS; one disk is counted twice in System health; about 20 hourly "Tested a model alias: Failed" rows drown the Audit log; cause of the Domain & HTTPS phone overflow identified.

**Operations:** job retention contradicts itself across pages; Backups has no restore or verify; Maintenance offers settings that do nothing; Agent updates shows a self-contradicting version line and an orphaned Save; Usage puts two spend numbers side by side that read as a contradiction; Jobs shows no jobs.

**Team:** the pages describe a template that looks unapplied rather than the live team; the roster does not show the real bots (Usage lists a bot that appears nowhere else); Usage numbers contradict each other; destructive actions are unguarded and look like ordinary buttons; nothing says you are in team settings.

## Suggested order of work (mine, not the agents')

1. Fix the contradictions and the things that mislead (themes 2 and 3): they erode trust in every page.
2. Guard the dangerous actions (theme 5): confirmation plus danger styling.
3. Remove duplicates and unify names (theme 1), starting with the password switch and the doubled "Chat apps".
4. Fix the phone overflow on Domain & HTTPS and truncated fields (small, visible).
5. One style each for status badges, disabled buttons, selects, dates and "when does it save" (themes 4, 6, 7): a shared-components change, not page by page.
6. The first-time setup gaps (theme 8) and the missing features the agents name (restore, provider edit, runner state).

None of items 1 to 6 has been started except the two LLM fixes above. The full reports follow, unedited except that a private cluster address was replaced by a description.

---

# Part 1. People

## Settings review: workspace General, Sign-in, Members, Roles

Reviewer: independent, first look. Sources: desktop 1440 px full-page shots (`d-workspace-*.png`) and phone 390 px slices (`s390-workspace-*-N.png`). Everything below points at what is visible in those shots. Where I compare with other products from memory and am not certain, I say so.

---

### Things that apply to all four screens (the shared left menu)

These problems show on every page, so I list them once here.

- **"Chat apps" appears twice** in the left menu: under *Account* (between Connections and Security) and under *Bots and models* (after Connected apps). With the same name and icon, an admin cannot tell which is personal and which is for the workspace.
- **"Connections" (Account) and "Connected apps" (Bots and models)** are near-synonyms with the same link icon. Same problem.
- **The "People" group holds "General".** General holds the workspace name, session info, sign-up policy and voice transcription, and only some of that is about people. A first-time admin looking for "workspace name" will not look under *People*. Most products put a *Workspace* / *Organization* group first, holding General, Members, Roles and Sign-in/Authentication.
- **"Bots and Personal"** (Account group) is an unclear label: personal what?
- **No marker that a page is admin-only.** Account pages and workspace pages sit in one flat list. Only small grey group captions separate them, and none of them says "Workspace" or "Admin". GitHub, Slack and Linear all keep personal settings and org/workspace settings visibly apart.
- **The phone layout** swaps the menu for a native `<select>` ("Settings section"). It works, but you cannot see what other sections exist without opening it. It is acceptable for a settings area this large. On phone, "Back to the app" reads differently from desktop's "Back to manythreads" (small inconsistency).

---

### /settings/workspace/general

#### Q1. Is it intuitive?
Mostly yes for the name field. The rest of the page is less clear.
- The subtitle "The workspace name appears in the header and in invitations." describes only the first field, while the page has three sections. It reads as if the page were only about the name.
- **The Workspace card mixes an editable setting with read-only facts.** *People 7*, *Teams 3* and *Your session ends 14 Jan 2027, 13:24 UTC* sit under the name input with no visual separation, in the same small grey-label style. "Your session ends" is a personal fact about the signed-in admin, not a workspace setting. It belongs on Profile/Security (where you would also sign out), and it reads oddly on a workspace page.
- *People 7* and *Teams 3* are not links, though an admin would expect to click through to Members or Teams.
- **The Access section is a sign-in policy, on the wrong page.** "Let people create their own account" (self-sign-up for an allowed SSO domain) and "Members can sign in with a password" are both sign-in policy. The Sign-in page has its own **"Username and password" on/off switch**. That gives two switches for what looks like the same setting on two pages. Are they the same flag? If they are, why twice? If not, what is the difference? An admin cannot tell.
- "Let people create their own account": the helper text says it depends on "an allowed single sign-on domain". No SSO is configured (the Sign-in page shows Google and Microsoft "not configured"), yet the switch is offered with no hint that it currently does nothing. It should say "Needs a single sign-on provider. Set one up in Sign-in", with a link, and be disabled until then.
- Voice messages: the helper copy is good: it says what happens, where the audio goes and what happens to old messages. "The first 20 seconds" is a surprising limit. Saying why (or "only the first 20 seconds are transcribed") would help.
- "Save name": it is clear what it does. But the button is grey and looks disabled even though the field holds text. A first-time user may think they lack permission. If it is disabled because nothing changed, that is fine but should look different from "not allowed" (see Q3).

#### Q2. How do similar products do it?
- **Slack** (workspace settings, from memory): workspace name and URL sit on one "Settings & permissions → Settings" page. Sign-up rules ("Joining this workspace": allow anyone with an approved email domain) and authentication sit on a separate **Authentication** tab. Slack keeps join policy and authentication together, not on General.
- **GitHub org settings**: *General* holds the profile (name, email, URL). *Authentication security* holds SAML/2FA. *Member privileges* holds the permissions.
- **Linear** (from memory): *Workspace → General* holds name, URL and logo. *Security* holds the allowed email domains, the sign-in methods (Google/SAML/email) and invite restrictions, all together.
- **Mattermost** System Console: *Authentication → Signup / Email / Password / SAML / OpenID* are one group.
Every one of them keeps "who may join" and "how they sign in" on the same page, and keeps counts and stats off the General form. That approach is better, because the policy and its dependency (an SSO domain) are seen together. Most of them also have a workspace logo/icon and, where relevant, a URL/slug field. Here the workspace has only a letter avatar "K" and no way to change it is visible.

#### Q3. Is the UI design right?
- **The disabled-looking primary button.** "Save name" is a mid-grey fill with light text. It is the lowest-contrast button on the page (the light text on #8a8580-ish grey likely fails WCAG AA 4.5:1). It is also shorter than the 42 px input beside it and not vertically centred on it: the button's top sits lower than the input's top. Match the input height, or put Save below / save on blur.
- **Uneven label/value grid.** "Your session ends" wraps onto two lines in a fixed narrow label column, while *People* and *Teams* sit on one line. The value "14 Jan 2027, 13:24 UTC" is centred against the two-line label, so it does not line up with the other values. Widen the label column or shorten the label.
- **The toggles have no visible state text.** The Sign-in page puts "on" next to a toggle, but this page does not. Green versus beige is the only cue (a colour-only state, which is a problem for colour-blind users). Screen readers need `role="switch"` with `aria-checked`. I cannot verify that from a picture, but the label and helper text should be the switch's accessible name and description.
- **Card headers** ("Workspace", "Access", "Voice messages") are tinted bars with a hairline below. They are fine, but at 14 px semibold they are barely heavier than the setting titles inside (15 px regular), so the hierarchy is flat.
- **Content width.** The cards stop at about 1225 px, leaving about 215 px empty on the right at 1440. That is acceptable. But the name input spans almost the full card (about 850 px) for a 15-character value. A max width of about 420 px would read better.
- Phone: good. The cards stack and the toggles stay right-aligned. "Write transcripts of voice messages on this server" wraps to two lines, and the toggle is centred on the whole block rather than on the title. That is minor.
- There is no visible confirmation or error area for the toggles. Does flipping one save at once? Nothing on the page says so. The name has a Save button but the toggles do not, which is a mixed model.

#### Fixes
1. **High:** Remove the duplicate password switch. Move "Let people create their own account" and "Members can sign in with a password" to the Sign-in page and merge them with "Username and password" there. Keep one switch per fact.
2. **High:** Disable "Let people create their own account" while no SSO provider is configured, with the text "Set up Google, Microsoft or OIDC in Sign-in first" and a link.
3. **Medium:** Restyle the disabled "Save name" so it does not read as "forbidden" (outline style, normal text contrast). Enable it on change, give it the same height as the input and align it with the input. Or save on Enter/blur with a toast.
4. **Medium:** Move "Your session ends" to Profile/Security. Make People and Teams counts links to Members and Teams, or drop them.
5. **Medium:** Say how the toggles save: "Changes save immediately" under the Access header, and a toast after each change.
6. **Low:** Add a workspace icon/logo upload next to the name. Rewrite the page subtitle to cover the whole page ("Name, who can join, and voice message transcription").
7. **Low:** Put a text state ("On"/"Off") on every toggle, the same way on every page.

---

### /settings/workspace/sign-in

#### Q1. Is it intuitive?
This page has the most problems of the four.
- The **title is a question**, "How will people sign in?", while every other page has a noun title (General, Members, Roles). The left menu says "Sign-in", so the page title should match it.
- **"Presets"** is jargon. An admin thinks "Google", "Microsoft", "Single sign-on" or "Identity providers", not "presets". The subtitle "Add a preset for Google or Microsoft, and decide whether username and password stays on alongside it" helps a little, but the box title still leads.
- **No redirect / callback URL is shown.** To create a Google or Entra app registration you must paste this server's redirect URI into Google or Microsoft. Nothing on the page tells the admin what it is. This is the single most likely place a first-time admin gets stuck.
- **Placeholders that read as values.** "app registration" fills both Client ID and Client secret. It looks like greyed sample text, not help, and it is identical for two different fields. "from Entra ID (a GUID)" is better. Replace these with real helper text under the field ("Google Cloud Console → APIs & Services → Credentials → OAuth client ID"), plus a "How do I get this?" link.
- **"Add"** under each form is vague. Add what, and does it go live at once? It should say "Save Google sign-in" or "Turn on Google sign-in". The footnote "A provider whose discovery fails is saved switched off, with the reason shown here" means the button may create a provider that is off. The user cannot predict the outcome.
- **Allowed domains:** Google says "Required: only these domains can sign in." Microsoft says "Optional. Also limits sign-in to the tenant above." OIDC says "Optional." The same field has three rules. That may be correct, but it should be explained (why is Google required?). Is it one domain or a list (comma? one per line?)? The placeholder shows one.
- **"Username and password"** shows a toggle labelled "on" and a *Password policy* box "min 8 characters". The box looks like a disabled input (filled beige background): is it editable? If it is read-only, it should be plain text. If it is editable, it should look like the other inputs. As noted above, this toggle duplicates "Members can sign in with a password" on General.
- **"Second sign-in step"** shows an "optional" pill and then a toggle. The pill makes it look like a status ("this is optional") when it is really the off state. The description is long and hard to parse: "People without one can still sign in, but see only the page to set one up until they have, you included." "You included" at the end of the sentence is easy to miss, and it warns that turning this on will lock the admin into the setup page. That needs a confirmation dialog, not one clause. Most products call this "Two-factor authentication" or "Require 2FA", which admins recognise straight away.
- **"Any other OIDC provider"** is fine for experts. Name examples (Okta, Auth0, Keycloak, Authentik) so less technical admins know it covers them.
- **There is no list of configured providers.** The page shows only empty creation forms. Once one is added, where does it appear, and how is it edited, disabled or deleted? From this state I cannot tell, and the page gives no empty state such as "No single sign-on providers yet".

#### Q2. How do similar products do it?
- **Slack** (from memory): Authentication lists methods (Google, SAML) as rows with a "Configure" button that opens a guided flow. That flow **shows the ACS/redirect URL to copy**. Slack has a separate "require 2FA for all members" setting under Authentication.
- **GitHub org**: "Require two-factor authentication" is one checkbox with a clear warning that non-compliant members are removed. SAML SSO is a separate section that shows the "Assertion Consumer Service URL".
- **Mattermost** System Console: a separate page per provider (GitLab, Google, Office 365, OpenID Connect). Each page states the callback URL to register and links to docs.
- **Okta / Auth0**: provider creation always shows the callback URL and a copy button. Secrets are write-only ("••••, Replace").
- **Linear** (from memory): Security has "Authentication methods": Google, email/passkey and SAML as toggles in one list, with domain restrictions below.
The market pattern is a **list of providers with status (On / Off / Error) and a Configure or Edit button**, then a focused form (often a modal or sub-page) that shows the callback URL. That is better than three open blank forms side by side: it scales, it shows state at a glance, and it puts the setup instructions where they are needed.

#### Q3. Is the UI design right?
- **Uneven two-column layout.** On desktop the left column (Presets, holding two nested cards) is about 870 px tall, and the right column holds three separate cards. The columns do not line up: the right column ends about 80 px earlier, and the footnote under them spans both. Reading order is unclear: the eye goes Google → Microsoft → back up to Username/password. A single column would read better, with the most common choice first.
- **Nested cards**: Presets is a card that contains cards. That makes a double border and double padding (about 16 px plus 16 px) on the left only, so the left inputs are narrower than the right ones (416 versus 450 px). The extra container adds nothing.
- **Toggle alignment**: on "Username and password" and "Second sign-in step" the toggle sits several px higher than the title baseline. The "on" label is tiny (about 11 px), grey and set below the toggle's centre line. The "optional" pill and the toggle crowd each other with about 4 px between them.
- **The state cue is inconsistent**: "Username and password" has an "on" text, "Second sign-in step" has no "off" text, and Google/Microsoft carry "not configured" pills. Three different ways to show state on one page.
- **"Add" buttons** are small (about 50×32), dark and left-aligned. On "Any other OIDC provider" the button sits under "Optional.", which reads as if the button were optional. The touch target on phone is about 32 px tall, below the 44 px guideline.
- **The footnote** "Secrets are stored encrypted and are never shown again" is important and should be at the secret fields, not at the very bottom in 13 px grey that most people will not reach.
- **The secret fields** show no type cue (no masked dots, no eye toggle). I cannot tell whether they are `type=password`.
- **Phone**: the whole page is one long column of 13 inputs (about 2100 px). It is usable but tiring. With a provider list plus a per-provider sheet this would be shorter. The "optional" pill and the toggle squeeze together at the right edge.
- **Contrast**: the placeholder grey on near-white is light, and the helper text (13 px grey) is on the edge of readable.

#### Fixes
1. **High:** Show the redirect/callback URL (read-only, with a copy button) in each provider form, plus a "How to set this up in Google / Entra" link.
2. **High:** Show configured providers as a list with status (On / Off / Discovery failed with the reason) and Edit/Disable/Remove buttons. Open the add form from an "Add provider" button. Today an admin cannot see what is live.
3. **High:** Make "Second sign-in step" read as "Require two-factor authentication". Put the "you included" consequence in a confirmation dialog, and do not let the admin lock themself out without seeing it.
4. **High:** Merge the password switch with the one on General (one place, one switch).
5. **Medium:** Replace the "app registration" placeholders with helper text under each field. Rename "Presets" to "Single sign-on". Rename "Add" to "Save and turn on" (or "Save"), and say what happens if discovery fails.
6. **Medium:** Use one column, or align the two. Remove the outer Presets card.
7. **Medium:** Make "Password policy" a plain read-only line, or a real input with an "Edit" control. Show the same On/Off text on every toggle and drop the "optional" pill next to a switch.
8. **Low:** Move "Secrets are never shown again" under the secret fields. Give the Add buttons a 44 px touch height on phone. Name Okta/Auth0/Keycloak as examples under the OIDC heading.

---

### /settings/workspace/members

#### Q1. Is it intuitive?
This is the clearest of the four screens: a title, a count, search, a table and "Invite people". Problems:
- **The "Tags" column shows values like `role:release-owner`, `role:on-call` and `role:support-agent`.** They start with "role:", right next to a column called **Role** that holds owner/member/guest. A first-time admin will think these are a second kind of role, and the Roles page (below) then says "No role tags yet". That is confusing at best and wrong at worst.
- **"none"** in the Tags column is shown as text. An empty cell or a muted dash is more usual. "none" repeated four times adds noise.
- **The "…" row menu** gives no hint what it holds (change role? remove? reset password? deactivate?). That is fine as a pattern, but with no visible way to change a role a first-time admin has to guess that it lives there.
- **Your own row is not marked.** As the signed-in admin I cannot see which row is me ("(you)"). This matters because you should not demote yourself by accident.
- **No pending invitations.** After pressing "Invite people", where does an unaccepted invite appear? The table shows no "Invited" state or tab.
- **There is no admin among the 7 people** (one owner, five members, one guest), even though the Roles page names "admin" as a workspace role. That is not a UI bug, but it shows that nothing on the page explains the roles. A hover or help link on the Role header would.
- **Bots are not listed.** The product says bots work next to people. Are bots members? An admin might expect them here or a link to them.
- **"Last active: Active now"** for one row and dates for the others mixes a status with dates in one column. That is fine, but use relative times consistently ("2 days ago") or absolute dates consistently.

#### Q2. How do similar products do it?
- **Slack** "Manage members": a table with Name, Account type (Owner/Admin/Member/Guest), Billing status, Authentication method and a "…" menu. It has filters by account type and status (active/deactivated/invited) and an "Invite people" button at the top right. This page follows that layout closely, which is good, but it is missing the **filter by role/status** and the **invited/deactivated** views.
- **GitHub org People**: tabs for Members, Outside collaborators, Pending invitations, Failed invitations, and a role filter. The role is shown as text and changed via a dropdown in the row.
- **Linear Members**: a table with role and status, invites listed inline with "Invited", and a role dropdown inline.
- **Notion Members**: groups members, guests and groups as tabs, with an inline role dropdown per row.
Inline role dropdowns (Linear, Notion) make the most common admin action, changing a role, visible and one click away. Here it is hidden behind "…". For a small team product, inline is better. All of them show pending invites, and this page should too.

#### Q3. Is the UI design right?
- **Badge colours**: guest is beige and member/owner are blue, so owner and member look the same. Owner, the most powerful role, should stand out (bolder or a distinct colour) and guest should look restricted. Today only the word differs.
- **The tag chips** (beige, 11 px) look almost like the guest badge (also beige). The two are visually confusable across columns.
- **Column widths**: Tags gets about 210 px and is mostly empty, while Email is a fixed width and long addresses would truncate. The "…" button is very small (about 34×20). That is a hard target, and on desktop a 20 px-high button is below comfortable click size.
- **Header row**: the Name/Email/Role column headers do not say whether they sort. No sort affordance is visible, and the order is alphabetical by first name.
- **The search box** (about 340 px) does not line up with anything. It is narrower than the table and has no role/status filter beside it. Putting filters next to search would use the space.
- **Wide right gap**: the table ends at about 1225 px, the same as other pages. That is consistent.
- **Phone**: each person becomes a card with labels repeated (Name/Email/Role/Tags/Last active) and a big "…" button alone at the bottom right. Seven people take about 1650 px, about 230 px each. The repeated "Name" label next to an avatar plus name is redundant. A compact row (avatar, name, role badge, "…", with email on line two) would fit 3–4 times more. The "…" sits far from the name it belongs to.
- **Accessibility**: the "…" buttons need accessible names ("Actions for Lena"). The role badges should not rely on colour (they do not, since they have text, which is good).
- No empty state for search with no results is visible. I could not check it from a still.

#### Fixes
1. **High:** Clear up "Tags" against "Role". Either rename the tags (for example "Team role tags", shown without the `role:` prefix, with the team name), or show them on the Roles page so the two pages agree. Today Members shows three role tags and Roles says there are none (see Roles).
2. **Medium:** Make the role editable inline (a dropdown in the Role cell) and give the "…" menu a label/tooltip. Mark the signed-in user's row "(you)".
3. **Medium:** Add filters (role; status: active/invited/deactivated) next to search, and show pending invitations (a tab or rows with an "Invited" badge plus Resend/Revoke).
4. **Medium:** Make the phone layout a compact two-line row instead of label/value cards. Put the action button on the name line.
5. **Low:** Give owner/admin distinct badge styles from member, and make guest visibly different from the beige tag chips. Show an empty cell instead of "none". Make the "…" target at least 32×32 on desktop and 44×44 on touch.

---

### /settings/workspace/roles

#### Q1. Is it intuitive?
No. This page has the biggest trust problem.
- The page says **"No role tags yet."** But the Members page, in the same session, shows three people with the tags `role:release-owner`, `role:on-call` and `role:support-agent`. Either the Roles page lists something else, or it fails to find them. Either way the admin sees two pages that disagree and will trust neither.
- The title is "Roles", but the page is about **role tags**, a different concept. The subtitle says "Workspace roles are owner, admin, member and guest" and then shows nothing about them: no description of what each can do, no counts, no link. A first-time admin who opens "Roles" expects a list of the four roles with their permissions (and maybe custom roles). They find an empty tag table.
- "Role tags are set in each team's own settings." The admin is told to go elsewhere but given no link to any team's settings, and does not know which team.
- Nothing explains what a role tag is for. It may matter for bots or approvals ("ask the on-call person"), but the page does not say.
- No action is possible on this page, which is fine if it is meant as an overview, but then it must be a correct overview.

#### Q2. How do similar products do it?
- **Slack** (from memory): a "Roles" page under admin lists the system roles (Workspace Owner, Admin, etc.) with what each can do and who holds them, and lets you assign admin roles. Custom roles are an Enterprise feature.
- **GitHub org → Roles / Repository roles**: lists the base roles with permission summaries, and custom roles on higher plans.
- **Mattermost**: System Console → User Management → System Roles: each role with members and a permission list.
- **Discord** (server roles, a looser analogue): roles are the tags, with members and colours, all on one page.
- **Microsoft Teams**: has team-level roles (Owner/Member/Guest) and "tags" (for example @oncall) managed per team. The admin centre can view tags across teams. That is the closest analogue to this page's idea, and Teams calls them **"Tags"**, not roles, which avoids the clash.
The better approach: one Roles page that (a) explains the four workspace roles with permissions and counts, linking to Members filtered by role; and (b) shows team tags in a separate, clearly named section ("Team tags"), each linking to its team.

#### Q3. Is the UI design right?
- **The empty state is a bare table row.** It has a header (Tag / Team / People) and one grey line "No role tags yet." There is no icon, no explanation and no call to action ("Add a tag in a team's settings → Teams"). Below it about 700 px of the desktop viewport is blank.
- **The table headers** show even when there are no rows, which adds chrome for nothing. Hide them in the empty state.
- **Phone**: the empty state is a box with centred text, while desktop has a left-aligned row with headers. Two different empty-state treatments for one component. The phone's centred version is the nicer one.
- **The subtitle** is one long line of about 680 px holding two unrelated facts. Split it, and turn "each team's own settings" into a link.
- **Typography and spacing** are the same as on the other pages (good), but with one empty table the page looks broken or unfinished rather than intentionally empty.

#### Fixes
1. **High:** Fix the contradiction: the Roles page must list the tags that Members shows (release-owner, on-call, support-agent), with the team and the people. If those are a different kind of tag, rename one of them so they cannot be confused.
2. **High:** Add a "Workspace roles" section listing Owner, Admin, Member and Guest, each with a one-line permission summary and a member count that links to Members filtered by that role.
3. **Medium:** Rename the tag section "Team tags" (or "Role tags in teams") and link each team. Give the empty state an explanation and a link: "Tags like @on-call are set in a team's settings. Open Teams →".
4. **Low:** Hide the table header when empty, and use the same empty-state style on desktop and phone.

---

### Inconsistencies across these four screens

1. **Two password switches**: "Members can sign in with a password" (General → Access) and "Username and password" (Sign-in). Same concept, two places, two labels.
2. **Sign-up policy separated from sign-in**: "Let people create their own account" (General) depends on the SSO domains configured on Sign-in, but the two are not on the same page and not linked.
3. **Role tags**: Members shows `role:*` tags; Roles says "No role tags yet."
4. **Toggle state display**: General shows no text; Sign-in shows "on" on one toggle, nothing on another, and an "optional" pill beside a third. Pick one way (for example "On"/"Off" text to the left of every switch).
5. **Page titles**: General, Members and Roles are nouns. Sign-in's title is a question ("How will people sign in?") that does not match its menu label.
6. **Save model**: General has an explicit "Save name" plus toggles that (apparently) save on their own. Sign-in has "Add" buttons and toggles. Members has no saving at all (everything via "…"). No page states which model applies.
7. **Primary button styles**: "Invite people" (dark, with a + icon, top right), "Add" (dark, small, under a form, bottom left) and "Save name" (grey, inline right of the input). Three placements and two looks for primary actions.
8. **Empty-state styles**: Roles desktop (left-aligned row under headers) against Roles phone (centred box). Sign-in has no empty state for providers at all.
9. **Neutral pills used for different meanings**: "not configured" (status), "optional" (a property), guest (a role) and `role:…` tags (data) all use similar beige rounded pills, so the colour carries no meaning.
10. **The back link** says "Back to manythreads" on desktop and "Back to the app" on phone.

---

# Part 2. Bots and models

## Admin Settings review: Bots and models screens

Reviewer: independent, read-only, from screenshots (desktop 1440 px full page and readable 1440 x 1300 slices; phone 390 px slices). Taken 2026-12-15 on the live site, signed in as an admin.

Where I compare with other products I go from memory. I name a detail only when I am fairly sure of it, and I mark the ones I am not sure of.

---

### /settings/workspace/llm

#### Q1. Is it intuitive?

Only partly. The page explains a lot in prose, but the controls often do not show what they do.

- **The page is five products on one scroll** (providers, aliases, budgets, guard, spend), about 4,400 px tall. There is no in-page table of contents and no anchor links. An admin who comes to check spend has to scroll past three forms.
- **Model providers table.**
  - Rows have only **Remove**. You cannot edit a provider or rotate its key. Yet the note under the table says "Changing a provider's base URL clears 'Runs inside this deployment'…", which refers to an edit flow the user cannot see. I would expect an "Edit" button or a clickable row with a drawer.
  - The **Local** and **On** columns are toggles inside a table. Nothing says whether flipping one applies at once or needs a save. Turning a provider off is a big change, and it looks like a one-click action with no confirmation.
  - **Key: "none" / "stored"** badges: "none" in grey reads as an error, though for an in-cluster endpoint it may be fine.
  - "Speech to text (inside)" is a provider name, and it also serves the `embed` alias (`openai/BAAI/bge-base-en`). An embedding model served by a provider called "Speech to text" will confuse every admin.
- **One concept, three names.** The table says **Local**. The form says **"Runs inside this deployment — never egress"**. The names say "(inside)". The Guard says "the local alias". Pick one word.
- **Add a provider is always open**, so it looks like an edit form for the provider above it. Its help text is heavier than its labels: "Only for endpoints you host inside this deployment." and "Tick it for a model you host yourself…" are set at about 16 px, while the field labels are at about 12 px. The eye lands on the caveats, not the fields. The words "the gate's classifier" are jargon the page never explains.
- **Aliases.**
  - The intro sentence ("…which is why the row says so before anyone finds out the hard way") is chatty and does not say what an alias *is* in terms an admin knows: "a stable name bots use, like `smart`, mapped to a real model".
  - There is **no "Add alias"** anywhere. If the set is fixed, say so. If it isn't, the page has no way to add one.
  - **Unbound rows** show grey placeholder text (`anthropic/claude-sonnet-4`) in the Model box. It looks almost like a real value, so you cannot tell at a glance which rows are bound except by the badge. The provider select reads "from the model name", which is unclear: is that a provider, or "work it out for me"?
  - **"If it fails, try" column** (redesigned): "Nothing. The call fails." followed by an "Add a fallback…" select is clear on first read. But the same grey sentence repeated 8 times is noise. And the explanation sits in a paragraph above the table, far from the column. The column itself works, but nothing shows the order or the up-to-three limit until you add items, and I cannot see how an added item is reordered or removed.
  - **State column mixes three different visual languages.** "bound" is a small blue pill. "answers" is a green outlined pill. "failed" is a larger red rectangle. The failure explanation is a 7-line paragraph squeezed into a narrow column. A failed test is the most important thing on the page, and it is drawn as a cramped footnote.
  - **Actions:** every row has a dark-grey **Save** that is disabled. Disabled Save is drawn darker and heavier than the enabled Unbind and Test buttons, so it reads as the primary action while doing nothing. It is unclear that editing the Model box enables it.
- **Budgets and rate limits.**
  - The existing budget row shows "$25.00 / month" but **not how much of it is used**. The Spend section below has the number ($0.15), but nothing ties the two together. An admin cannot answer "are we near the limit?" here.
  - "Set a limit" uses placeholders "50" and "60" that look like filled-in values.
  - "Leave empty for a rate limit only" / "Leave empty for a budget only" is a puzzle. It would be clearer as a choice: "Limit by: money / calls / both".
- **Guard** (redesigned).
  - The four preset cards are the clearest part of the page: a title and one line each, and the selected card has a heavy border.
  - "Strict egress" and "Air-gapped" are still engineer words. "Customer-facing" names an audience, not a behaviour: the card actually means "refuse instead of redact". "Detections" in the Air-gapped line is undefined.
  - The **Egress allowlist** box is always shown and editable even when Standard is selected. Its grey text (`api.anthropic.com`, `localhost:11434`) could be a placeholder or real entries; I cannot tell which.
  - The **cache toggle** ("Answer identical requests from the proxy's cache") is not a guard setting but lives inside Guard. Its help line "which costs more and hides nothing" is odd: is "hides nothing" a privacy point?
  - **"Save guard"** is an explicit save, while the provider toggles above appear to apply at once.
- **Spend.** Empty `mm/dd/yyyy` date boxes plus "Show" make the default range ("This month") invisible: the boxes should show the dates in use. Tokens "272967 (271133 in · 1834 out)" have no thousands separators. In "By team", **"the workspace"** appears as if it were a team, in grey; an admin will not know what spend "belongs to the workspace" rather than a team. "Other model calls" in By bot is likewise unexplained.

#### Q2. How do similar products do it?

- **LiteLLM admin UI:** separate tabs for Models, Keys, Teams, Budgets, Usage and Guardrails. Each model is a row with an edit drawer. Fallbacks are set on a Router Settings page as "model → [fallback list]". Usage has charts by key, team and model. manythreads puts all of this on one page. Splitting into tabs (Providers · Aliases · Limits · Guard · Spend) would match what LiteLLM users expect and shorten every task.
- **Portkey:** "Configs" express fallbacks and retries as an ordered list of targets. "Guardrails" are named checks with an action (deny, or log/flag). Budgets show a spent/limit bar on each virtual key. The **spent-vs-limit bar** is the thing manythreads lacks most.
- **OpenRouter:** the account page has Credits with a usage graph and a per-key credit limit that shows remaining credit. Its fallbacks are a `models` array per request, not an admin table; manythreads' admin-side fallback is friendlier for non-developers.
- **Vercel AI Gateway:** a clean overview with spend and request charts, then API keys and BYOK provider credentials as cards (from memory; not sure of current layout).
- **Open WebUI admin:** Settings → Connections lists OpenAI/Ollama endpoints as rows with a gear icon to edit and a toggle. Models is a separate list where each model can be renamed or hidden. Again, editing is always available.
- **Azure AI Foundry:** deployments list, then a deployment detail page with rate limits (tokens per minute) and content filters. Filters are configured as named policies attached to a deployment, rather than one workspace-wide preset.

Better for the user: tabs or separate sub-pages; edit-in-drawer for providers and aliases; a progress bar showing each budget's usage; a usage chart. The manythreads guard presets as four cards are actually *simpler* than Portkey's or Azure's per-check toggles. That is a good choice for a self-hosted team product; keep it.

#### Q3. Design problems

- **Truncated values:** every Model input in the alias table cuts the model id: "anthropic/claude-sonnet-", "openai/BAAI/bge-base-en", "openai/nemo-parakeet-tc". The column is about 160 px wide while the "If it fails, try" and Actions columns have room. On the phone the full ids show (e.g. "anthropic/claude-sonnet-5-5"), which proves the desktop is the worse layout.
- **Mixed control styles:** the Provider select under "Add a provider", the Scope and Window selects and the alias Provider selects are small, native, unstyled, about 20 px tall boxes. Next to them, the text inputs are styled and 42 px tall. The fallback select is styled and rounded. That makes three select styles on one page.
- **Inverted hierarchy:** section headers ("Model providers", "Aliases", "Guard") are about 14 px semibold on a tinted bar, smaller than the in-card sub-headings "Add a provider" and "Set a limit" (about 18 px bold). Help paragraphs are larger than labels.
- **Actions column:** "Remove · updated 8 Nov 2026, 14:39 UTC" wraps under the button with a leading middle dot. On the phone the dot starts its own line ("· updated / 8 Nov / 2026, 14:39 / UTC"). Timestamps belong in their own column or a tooltip.
- **Alias rows vary in height** (row 1 is about 230 px because of the failure text; others are about 80 px), so the table is ragged. Put the failure message in a full-width sub-row under the alias, with a red left border.
- **Disabled Save** buttons look heavier than enabled secondary buttons. They should be hidden until the row changes, or drawn as a light outline.
- **Input widths:** "Name", "API key", "Base URL", "Budget (USD)" and "Calls a minute" span the full 950 px for values of 2 to 40 characters. Budget and calls should be about 160 px fields. The date boxes in Spend are 435 px each, and the "Show" button is shorter than them and not aligned to them.
- **Cache toggle row** is indented 15 px more than the rest of the Guard card.
- **Radio alignment in Guard cards:** the radio dot sits slightly above the title baseline. That is minor, but the cards are new, so worth fixing.
- **Spend tables:** "Spent" and "Calls" are not right-aligned, so the numbers don't line up by digit. There is no chart.
- **Phone:**
  - Tables collapse to label/value lists, which is acceptable. But each alias takes about 450 px, so eight aliases make about 3,600 px of scrolling.
  - The failure text in `smart` wraps at 2 or 3 words per line in a 75 px column while 200 px to its right sit empty.
  - The buttons stack oddly: full-width disabled Save, then a small "Unbind" and a wide "Test".
  - The native selects (Scope, Window, Provider) are about 22 px tall, below the 44 px touch minimum.
- **Accessibility I can infer:** the Local/On toggles in table cells need labels such as "Speech to text (inside): runs locally". The badge colours (blue "bound", beige "unbound") carry meaning by colour and small text. The grey placeholder in unbound Model boxes is probably below 4.5:1 contrast.

#### Fixes

1. **High.** Show each budget's use: a "$0.15 of $25.00 this month" bar in the Budgets row, plus a warning colour at 80%.
2. **High.** Let admins edit a provider (base URL, key rotation, Local) through an Edit button and drawer. Confirm before turning a provider Off or Removing one that bound aliases use, and name those aliases in the confirmation.
3. **High.** Stop truncating model ids: widen the Model column (shrink "If it fails, try" to a chip list) or show the id as text with an edit icon.
4. **Medium.** Split the page into sub-tabs or anchored sections: Providers, Aliases, Limits, Guard, Spend. Collapse "Add a provider" behind an "Add provider" button.
5. **Medium.** Make alias state one visual system: one badge, Bound/Unbound/Failing/OK. Put the failure explanation in a full-width row under the alias. Hide Save until the row is dirty.
6. **Medium.** Use one word for "Local / inside / never egress / local alias". Rename "Speech to text (inside)" or split providers so the embed model is not served by "Speech to text".
7. **Medium.** Spend: pre-fill the date boxes with the current month, format numbers (272,967), right-align them, rename "the workspace" to "Not assigned to a team" (or explain it), and add a daily-spend chart.
8. **Low.** Style all selects the same way and at least 40 px tall. Move the cache toggle out of Guard into a "Performance" line. Make the allowlist read-only or dimmed unless Strict egress is selected.
9. **Low.** In "If it fails, try", show "No fallback" once, quieter, and the "up to three" limit next to the select ("Add fallback (0 of 3)").

---

### /settings/workspace/runners

#### Q1. Is it intuitive?

The intro is good: "A runner is a place where bots run. You set each one up here once, choose which teams may use it, and a team lead picks it by name." After that it gets hard.

- **Button soup:** a runner row has up to **nine** same-weight buttons: On, Test, Teams, Sign-in, Who signs in, Full access, Network, Machine, Change, Delete. "Sign-in" vs "Who signs in", and "Change" vs "Network"/"Teams"/"Full access", are not separable without trying them. "Full access" appears both as a status word in the row and as a button; the button's effect, granting or revoking, is not shown.
- **The star icon** is the "default" marker. The filled star on `host (workspace Brain)` has the word "Default" next to it, but the outline stars on the other rows do not say they are clickable ("make default"). The help text "Make another runner the default first" (explaining why its toggle is greyed) is the only hint.
- **Status is always "✓ Ready".** Nothing says when the runner was last checked, whether it is busy, or what it is running. "Running on ubuntu-vm" appears in bold green on one runner only. It looks like a status but means "hosted on server X".
- **Names mix three schemes:** "host (workspace Brain)", "Claude Code (shared pod)", "Claude Code over ACP (devbox)", "Devbox · Claude Code", "host (Customer support)". "ACP", "bridge", "Hermes gateway" and "pod" are not explained for a first-time admin. Two runners at the same address (`a cluster address:8650`) differ only by name.
- **The shared sign-in warning** ("Teams on this runner share its sign-in. With full access a bot of any of these teams can use or copy that account…") is the most important security sentence on the page. It is set as plain body text, the same as the metadata, and repeated per runner.
- **Pod network** is a workspace-wide policy placed under the list of runners.
  - "For every pod, unless its runner chooses" is clear.
  - **There is no Save button anywhere in this section.** The radios and checkboxes must apply at once, but nothing says so. Switching to "Closed: allowed sites only" would cut network for every pod with one click.
  - The disabled checkbox for "This platform and its model gateway — Always on" is fine.
- **"Team-owned (old)"** with an **Adopt** button: "old" is internal history. "Adopt" is explained well in the paragraph, though.
- **Servers** are at the bottom, but runners refer to them above ("Running on ubuntu-vm", the "Machine" button). A first-time admin adding a server-based runner has to scroll to the bottom first. The server card is good: Connected badge, OS/arch, agent versions with Sign-in per agent, and a clear warning sentence.

#### Q2. How do similar products do it?

- **GitHub Actions self-hosted runners** (Settings → Actions → Runners): a table with name, labels, and status **Idle / Active / Offline** (coloured dot). Clicking a runner opens a detail page with Remove. Runner groups control which repositories (≈ teams) may use them, on a separate "Runner groups" tab. "New self-hosted runner" opens a page with the install command. GitHub's split between *list (status at a glance)* and *detail (all settings)* is better than nine inline buttons.
- **Buildkite agents:** a list with connection state, hostname, version, the job currently running and "last seen"; queues map agents to pipelines. The **current job and last-seen** columns are what manythreads' runners lack.
- **Jenkins nodes** (Manage Jenkins → Nodes): a table with name, architecture, clock difference, free disk and response time; actions live on the node's own page (Configure, Disconnect, Delete). Old-fashioned, but it shows health numbers rather than a constant "Ready".
- For the **network policy**, GitHub Codespaces and Gitpod have per-organization policies on separate pages with explicit saves (from memory, not sure of exact screens).

Better for the user: a compact table (Name · Kind · Status with last check · Teams · Bots · Default) and a detail drawer per runner holding the settings buttons. Servers either on their own tab or above runners. The network policy on its own tab with an explicit "Save" and a confirmation when closing.

#### Q3. Design problems

- **Buttons jump position:** on short rows (`acp-claude`, `host-*`) the On toggle and buttons sit top-right on the title line. On long rows (`claude-shared`, `codex-shared`) they drop to a separate line at the bottom left. The eye cannot find "Delete" in the same place twice.
- **Delete is not styled as dangerous.** It sits right next to Change with the same outline.
- **Meta lines are inconsistent:** "No bots" sometimes sits inline after the Teams text and sometimes on its own line (`Devbox · Claude Code`). "9 bots" is on its own line.
- **Monospace slugs** (`host-workspace`, `claude-shared`) appear next to bold names. They are useful for operators but compete with the name; they should be lighter or move into the detail view. The grey "· A key is set" in monospace reads like code output.
- **Default star:** the outline stars on non-default rows are very faint, below 3:1 against the background.
- **The default runner's On toggle** is shown greyed, with no tooltip; the reason is in a separate line.
- **Pod network:** the domain lists are long monospace runs that wrap mid-group (`*.azure.com` on its own line). The fieldset legends ("For every pod, unless its runner chooses", "Sites to allow", "Your own sites") are fine. The "Add" button beside the site input is disabled and nearly invisible, and smaller than the input.
- **Phone:** the action buttons wrap into three rows ("On Test Teams Sign-in / Who signs in Full access Network / Machine Change Delete"), so each runner is about 330 px tall and 11 runners need about 3,500 px. "This platform and its model gateway" wraps so "gateway" falls under the checkbox column.
- **Keyboard and screen reader:** nine buttons per row × 11 rows is about 100 tab stops before the network settings. Buttons labelled "Test", "Teams" and "Delete" need context (an `aria-label` such as "Delete runner Codex (shared pod)").

#### Fixes

1. **High.** Pod network: add an explicit Save, and a confirmation when switching to Closed ("All N pods will lose access to sites not listed"). If changes are already instant, say "Changes apply at once" and show a toast.
2. **High.** Turn each runner row into a summary (name, kind, status with "checked 2 min ago", teams, bot count, default) plus a single "Manage" button that opens a drawer with Test, Teams, Sign-in, Who signs in, Full access, Network, Machine, Rename, Delete. Delete goes in a danger zone at the bottom.
3. **Medium.** Make the shared-sign-in warning a warning callout (icon, tinted background), shown once per runner kind or in the drawer.
4. **Medium.** Show real health: Idle / Busy / Offline, last seen, and the current job or bot. "Ready" alone is not enough.
5. **Medium.** Order the page Servers → Runners → Network, or use tabs. Rename "Team-owned (old)" to "Older team connections".
6. **Low.** One naming scheme for runner names, and a one-line glossary or tooltip for ACP, bridge, gateway and pod.
7. **Low.** Mark the default with a "Default" badge, and offer "Make default" as an explicit menu item instead of a faint star.

---

### /settings/workspace/brain

#### Q1. Is it intuitive?

It is easy to read but almost entirely read-only, and the page states that itself at the bottom: "This page only shows the Brain… cannot be changed from here yet." An admin who clicked "Brain" in a settings menu expects settings. They find a status sheet, and they learn that only at the end.

- **The "On" pill** next to "Brain" looks like a toggle or a button, but it is a status.
- **"Which AI it uses"** says "The Brain uses a careful model for questions and a quick one for small jobs" but lists only **"Careful answers"**. The quick model is missing (or unbound?), and nothing says which.
- **"What it may read"** is the best part: three scopes, one line each. The closing sentence "The server checks these rules on every tool call; no setting on this page changes them" is reassuring but technical.
- **"The old team Brains"**: "This page cannot list them: the server gives no list of switched-off bots." That is an internal limitation exposed to the user. Either list them or leave the sentence out.
- **Link labels do not match the menu:** "Each person decides under **Account, Bots**", but the menu item is "Bots and Personal".

#### Q2. How do similar products do it?

Closest products: **Slack AI** admin settings, **Glean** admin (data sources and permissions), **Notion AI** workspace settings, and the **ChatGPT Enterprise/Team** workspace settings for memory and data controls. From memory, Slack AI and Notion AI show a few toggles (enable AI features, which surfaces), and Glean shows connected data sources with per-source status and a permissions note. They are all controls first and explanations second. manythreads' explanation of *what the Brain may read* in each context is clearer than most of these, which hide permission rules in documentation. But there is nothing to act on here. Even the two links ("Runners", "LLM page") are passive.

Better approach: keep the "What it may read" explainer, but put real controls first: a Brain on/off switch, the model aliases it uses with a link to edit each, and the runner it uses.

#### Q3. Design problems

- **Inverted type scale:** item titles ("Who can ask it", "Careful answers") are about 15 px, descriptions about 13 px grey, and the closing paragraphs in each card are about 16 px dark. Free-floating prose outranks the structured items.
- **Uneven spacing:** big empty gaps inside cards. "Which AI it uses" has about 40 px of blank space between "Uses anthropic/claude-sonnet-5-5." and the paragraph. The "Personal space" and "Old team Brains" cards have about 30 px top padding before text, versus about 12 px in the other cards.
- **The "Runners" button** is right-aligned on desktop but drops to a large, lonely button on its own line on the phone.
- **Footer paragraph** sits outside any card at body size. It reads as leftover text.
- **Phone:** fine overall, a single column. Two slices.
- **Accessibility:** the "On" pill must not be focusable or announced as a button. The links are underlined (good).

#### Fixes

1. **Medium.** Move the "cannot be changed here" message to the top as a one-line info banner, or better, add the real controls (model aliases used, runner) as links with the current value: "Careful answers → alias `smart` (anthropic/claude-sonnet-5-5) · Edit".
2. **Medium.** List both models (careful and quick), and show the state of each: bound or unbound.
3. **Medium.** Remove "the server gives no list of switched-off bots". Either list the old Brains with links or say "Old team Brains stay readable in each team's history."
4. **Low.** Fix the type scale (titles above descriptions above notes) and use the same card padding everywhere. Make the "On" status a plain badge, not a pill that looks like a button.
5. **Low.** Make link text match the menu labels ("Bots and Personal").

---

### /settings/workspace/memory-sharing

#### Q1. Is it intuitive?

The single control is understandable: "Memory sharing is **on**", with a toggle. The description says what happens: a team offers, the other team accepts, a lead approves.

The admin cannot see the consequences, though.
- How many teams share now?
- Are there pending approvals?
- What happens to digests already shared if I turn this off: are they deleted, or just no new ones?

The intro says "Each team still chooses what leaves it", but there is no link to where a team does that.

#### Q2. How do similar products do it?

- **Slack Connect** admin settings (Enterprise Grid): a policy toggle, plus a list of connected organizations and pending requests on the same page.
- **Microsoft Teams** shared channels policies: a policy toggle per scope (from memory).
- **Confluence** space permissions: shown as a matrix.

All of these pair the policy with **a view of who is currently sharing**, which is better because an admin flipping it off can see what breaks.

The page could also live inside the Brain page: it is one toggle about what the Brain or bots know.

#### Q3. Design problems

- About 80% of the desktop page is empty below a single card. That isn't wrong in itself, but it shows the page is too thin to stand alone.
- The card title "Teams may share memory" and the row "Memory sharing is on" repeat each other.
- The toggle sits vertically centred against three lines of text. The "Last changed 3 Nov 2026, 06:10 UTC" line uses a different date style from LLM ("updated 8 Nov 2026, 14:39 UTC" after a "·").
- Nothing shows a confirmation for turning it off.
- **Phone:** fine.
- **Accessibility:** the toggle needs an accessible name ("Memory sharing") and state; the visible "on" in bold helps.

#### Fixes

1. **Medium.** Under the toggle, list current shares (team A → team B, since when) and pending approvals, with links to each team's sharing page.
2. **Medium.** When the admin turns it off, confirm and say what happens to existing shared digests.
3. **Low.** Merge into the Brain page as a "Sharing between teams" card, or give the page more substance. Drop the duplicated title.

---

### /settings/workspace/connections

#### Q1. Is it intuitive?

- **Naming mismatch:**
  - The URL is `/connections`.
  - The menu item and page title are "Connected apps".
  - The tabs are "Connectors" and "People".
  - The section heading is "Connected accounts".
  - A different menu entry, "Connections", exists under Account.

  An admin will not know whether they are looking at apps, connectors, accounts or connections.
- **The page is a usage report only.** No action is available: you cannot add a service, turn one off, revoke all tokens, or force a re-sign-in. The subtitle says so ("How the apps… are being used, and who connected what"), but an admin who arrives via "Settings" expects to manage.
- **Column meaning:** "Team connections 2" next to "People connected 0" is clear enough. "Sign in again 0" is unclear: is it a count of people whose sign-in expired? The intro explains it ("where people have to sign in again"), but the column could say "Need to sign in again".
- With one row ("Mailbox") the table is fine. "Last used: Never" next to "Team connections: 2" deserves an explanation: two teams connected it, but nothing has used it.

#### Q2. How do similar products do it?

- **Slack app management** (admin): installed apps with who installed them, scopes, and the actions Restrict, Remove and Approve requests.
- **Google Workspace** "API controls → third-party app access": apps, user counts, and Trusted/Limited/Blocked per app.
- **Okta** applications: each app with assignments and status (active/inactive), plus Deactivate.
- **Zapier** (Team/Company admin): app restrictions (allow/deny lists) and the connections owned by users.

All of them pair the usage list with **controls** (block or allow an app, revoke). manythreads gives counts only. The privacy promise ("only counts are shown, never an account or what a bot read") is good and unusual; keep it.

#### Q3. Design problems

- Lots of empty space below the single-row table. There is no empty-state text for services not yet connected (it should say what *could* be connected).
- Zeros are drawn at full strength, so "0 0 0 0" is as loud as "2". Dim the zeros and highlight the non-zero numbers, especially "Failed" and "Sign in again" when above 0.
- Numbers are left-aligned; right-align them.
- Tab underline style ("Connectors" active) is used only on this page among mine; the other pages use stacked cards.
- **Phone:** the table becomes a label/value card. Labels wrap ("People / connected", "Team / connections") because the label column is about 70 px; widen it.

#### Fixes

1. **High.** Unify the names: one term in the URL, menu, title, tabs and heading. Rename or relocate the separate Account → "Connections" item if it is a different thing.
2. **Medium.** Add admin actions per service: Turn off for workspace, Revoke all, Ask people to sign in again. Or link to where those live.
3. **Medium.** Highlight problems: a red count when "Failed" or "Sign in again" is above 0, with a link to the People tab filtered.
4. **Low.** Add an empty state listing available services. Right-align and dim the zeros.

---

### /settings/workspace/chat-apps

#### Q1. Is it intuitive?

- Four cards (Telegram, WhatsApp, Slack, Microsoft Teams), each with a "Not set up" badge, a description and a "Set up X" button. That part is clear.
- **The first field in every card is "Name"**, pre-filled with the app's own name ("Telegram"). It is the least important setting, it is shown first, and it looks like it must be changed.
- **Where are the credentials?** Telegram needs a bot token; Slack needs a signing secret and bot token; WhatsApp needs an access token. Only WhatsApp (Phone number id) and Teams (Application id) ask for anything. I cannot tell from the screenshot whether "Set up Telegram" opens a next step that asks for the token. If it does, a "Step 1 of 2" hint is needed. If it doesn't, the page is incomplete.
- **Inconsistent button state:** "Set up WhatsApp" is **enabled** with its required "Phone number id" empty, while "Set up Microsoft Teams" is **disabled** with its "Application (client) id" empty. Either both fields are required or neither is. The disabled Teams button gives no reason.
- "Only people who linked their own account are ever heard" is a good, important sentence.

#### Q2. How do similar products do it?

- **Intercom** (Settings → Channels)
- **Zendesk** (Messaging → Channels)
- **Chatwoot** (Inboxes → Add inbox)
- **Botpress** (Integrations)

All of these show a **grid of channel tiles with logos**. Choosing one opens a step-by-step wizard (credentials → webhook URL to paste → test → done), with a link to the provider's docs.

Slack's own approach is an "Add to Slack" OAuth button, so no ids are typed.

A wizard is better than four always-open forms: it hides the fields until the admin picks a channel, and it can show the webhook URL to paste back into Meta/Azure/Telegram.

#### Q3. Design problems

- **Monospace font bug:** "Phone number id", "Application (client) id" and their help text ("From the WhatsApp section of your Meta app…", "The long id with dashes that Azure shows…") render in a **monospace font**, unlike the "Name" label and help text right above. It looks like a missing font class.
- **Full-width dark primary buttons** (about 530 px wide) in all four cards. Four equal-weight primary buttons compete. Elsewhere in Settings, primary buttons are small and left-aligned ("Add provider", "Set limit", "Add runner").
- **Form width:** fields are capped at about 530 px while the descriptions span about 950 px, so the right 40% of each card is empty.
- **Uneven vertical rhythm:** there is a larger gap between "How it is shown…" and the next label than between other fields, and about 36 px gaps between cards versus about 20 px on the other pages.
- **The "Not set up" badge** is a white rounded box with a border. It looks like a button.
- No logos, so all four cards look identical.
- **Phone:** stacked cards work, and the full-width buttons are appropriate there. The disabled Teams button is low-contrast grey on grey, with text about 2:1.
- **Accessibility:** a disabled button with no explanation is hard for screen readers. Better to keep it enabled and show a field error on submit.

#### Fixes

1. **High.** Make required-field behaviour consistent (WhatsApp enabled vs Teams disabled with the same kind of empty field). Show which field is missing.
2. **High.** Make the whole setup flow visible: what "Set up" will ask next (token, webhook URL) and a docs link per channel. Better, a wizard per channel opened from a tile.
3. **Medium.** Fix the monospace labels and help text on "Phone number id" and "Application (client) id".
4. **Medium.** Move "Name" (display name) below the credentials or into an "Advanced" section. Add each app's logo. Make buttons normal-width primary buttons, and make the status badge look like a status (dot + text), not a button.
5. **Low.** Even out the spacing between cards and fields to match the other settings pages.

---

### Inconsistencies across these screens

1. **When does a change take effect?**
   - LLM provider toggles: probably instant, no Save.
   - Alias rows: per-row Save.
   - Guard: "Save guard".
   - Pod network: no Save at all.
   - Memory sharing: a toggle.
   - Chat apps: "Set up X".

   The admin cannot predict which. Pick one rule, for example "toggles apply instantly with a toast; forms need Save", and label it.
2. **Select controls:** native tiny selects (LLM Add a provider, Scope, Window, alias Provider), a styled rounded select (alias fallback), and the styled full-width phone menu select. Use one component.
3. **Primary button size:** small left-aligned (LLM, Runners, Servers) vs full-width (Chat apps).
4. **Status badges:** "bound"/"unbound" small pills; "answers" green outline; "failed" red rectangle; "✓ Ready" green tint with check; "Connected" green pill; "On" outline pill (Brain); "Not set up" white bordered box. That makes seven styles for "state".
5. **Timestamps:** "· updated 8 Nov 2026, 14:39 UTC" (LLM providers), "· 15 Nov 2026, 12:53 UTC" (budgets, no verb), "Last changed 3 Nov 2026, 06:10 UTC" (Memory sharing). Runners and Connections have none.
6. **Page header spacing:** LLM and Memory sharing have a gap between title and subtitle. Runners, Brain, Connections and Chat apps put the subtitle tight under the title.
7. **Naming:**
   - "Local" / "inside" / "never egress" / "local alias" (LLM).
   - "Connected apps" / "Connections" / "Connectors" / "Connected accounts".
   - "Chat apps" appears twice in the menu (under Account and under Bots and models), as does "Connections" vs "Connected apps".
   - "Account, Bots" (Brain link) vs menu "Bots and Personal".
   - "Back to manythreads" (desktop) vs "Back to the app" (phone).
8. **Section title vs sub-heading scale:** the card header bar is smaller than the in-card h3 on LLM, the reverse of Runners' "Your runners 11", where the header is the only heading.
9. **Empty menu group:** the desktop menu ends with a "Security" group label that has nothing under it in view (and a separate "Security" item exists under Account). That may be the cut-off, but on the Brain, Memory sharing, Connections and Chat apps shots, where the menu is fully visible, the label is still alone at the bottom.
10. **Help text size:** sometimes help text is smaller than the labels (Chat apps, Spend) and sometimes larger (LLM's "Runs inside this deployment" notes, the Brain closing paragraphs).
11. **Monospace use:** meaningful for ids and URLs (Runners, LLM endpoints), but it also leaks into ordinary labels (Chat apps) and the alias names column (LLM) where it isn't needed.

---

# Part 3. Security and setup

## UI/UX review: Data protection, Domain & HTTPS, Audit, Setup, System health

Reviewer: independent, screenshots only (desktop 1440 px full page, phone 390 px slices). Product comparisons are from memory; where I am unsure I say so.

---

### /settings/workspace/guardrails ("Data protection")

#### Q1. Is it intuitive?
Partly. The page title and intro say clearly what the page is for. The detail is where it gets lost.

- **"Workspace default" is never explained in a way a person can act on.** Every row that uses it repeats the same 2-line sentence: "Follows the workspace's model setting: stopped under the strictest one, hidden otherwise. Tool calls from bots always count as the standard setting, so there it is hidden." That is a riddle. A first-time admin cannot tell (a) what "the workspace's model setting" is or where it lives, (b) what "the strictest one" is, (c) what "the standard setting" is, (d) what will actually happen to *this* API key today. I would expect the row to state the effective result in plain words ("Today: hidden (replaced with [api-key])"), with a link to the setting it inherits from.
- **The available actions are not visible.** Only "Workspace default", "Do nothing" and (in the pattern form) "Hide the match" can be seen. An admin has to open each dropdown to learn what the choices are (hide? block? ask a person?). Products in this space show the action set up front.
- **"Not looked for."** under each "Do nothing" row duplicates the dropdown value. It reads like a status, but it is just the same fact again.
- **When does a change take effect?** The dropdowns in the first card have no Save button, while the host section has a Save button per team. Nothing tells me whether a dropdown change saves at once. A cautious admin will look for a Save button that doesn't exist.
- **"Personal data: These are off until you switch them on"**, but "Payment card numbers" is on "Workspace default", so it is not off. The heading contradicts the row under it.
- **Own patterns:** "Ignore capital letters" is a clumsy way to say "case-insensitive" or "Match upper and lower case". It's good that the regex limits are stated, but "groups, |, ?, *, + and {3,6}" is developer language. That's fine for this audience, but give an example match next to the example pattern.
- **Try it:** this is a good idea, and the privacy note ("nothing is saved, logged or sent on") is reassuring. But "A pattern to try as well (optional, not saved)" sits on its own, away from the pattern form above it. I would expect a "Test" next to the pattern I am writing.
- **"Which hosts each team's bots may reach" misleads.** The intro admits: "Today no built-in tool does that, so switching it on does not yet stop anything." So the toggle looks like a security control but does nothing. An admin who skims (most do) will switch it on and believe the team is restricted. This is the most serious issue on the page.
- The placeholders `api.github.com / registry.npmjs.org` and `http://proxy.internal:3128` are dark enough that they look like saved values. With "No limit set" above them, it reads as a contradiction.
- "plus the workspace list (empty)": there is no workspace list on the page to see or edit. Where is it?

#### Q2. How do similar products do it?
- **Microsoft Purview DLP** and **Google Workspace DLP** are built around *policies/rules*: condition (sensitive info type, with confidence and count thresholds) → action (block, block with override, audit only, notify user/admin) → scope (who/where). They show a list of rules with status, and a "test/simulation mode" that reports matches before you enforce. Purview's "run in simulation mode" is the closest thing to "Try it", but it runs on real traffic over time. That is much more useful for tuning false positives than a paste box.
- **Slack Enterprise Grid DLP** (from memory, details may be off): admins create rules with built-in detectors plus custom regex, choose an action (alert admin, tombstone/hide the message, notify the sender), and get a review queue of alerts.
- What they do better: (1) the action set is explicit and the same everywhere (Block / Redact / Alert only / Off). (2) "Audit only" or simulation exists as a named mode, which is the honest version of the "toggle that does nothing yet" in the hosts section. (3) Each detector shows what it does *now*, not where it inherits from.
- What this page does better: one flat page instead of a rule wizard is much quicker for a small self-hosted team. The descriptions of each detector ("pass the card checksum", "the whole block is covered") are concrete and good. Keep the flat list, but borrow the explicit action vocabulary and a "log only" mode.
- For the allowed-hosts part, comparable controls are egress allow-lists (for example GitHub Actions larger-runner network config, or Cloudflare Zero Trust gateway policies, from memory). They are never shown as enforced until they are.

#### Q3. Is the UI design perfect?
- **Repetition and density:** the same 2-line inheritance sentence is printed 5 times in the Secrets/Personal data list. That's about 10 lines of identical grey text that hides the one line that differs (the description). Say it once at the top of the card; per row, show only the effective action.
- **Low contrast:** the descriptions are small grey text on a cream background (about 11–12 px at desktop scale). They look below WCAG AA for body text, and they are where all the meaning lives.
- **Inconsistent selects:** the row dropdowns are styled (rounded, padded, ~150 px), while "When it is found → Hide the match" is a small unstyled native select (desktop ~90 px wide, tighter height). It looks like a different product.
- **Disabled buttons:** "Add pattern" and "Check" are full-width grey-brown blocks with grey text. The text is barely readable (very low contrast), and nothing says *why* they are disabled (e.g. "Enter a name and pattern"). The disabled fill is also darker than many enabled controls, so they don't look disabled. They look broken.
- **Form widths:** in the pattern form the Name/Pattern inputs are ~half-width and "Add pattern" matches them. In "Try it" the textarea and Check button are full-width. That's two width rules in the same card.
- **Hierarchy:** "Secrets", "Personal data", "Your own patterns" and "Try it" are all the same small bold heading inside one big card titled "What to do when a bot is about to send something sensitive". Patterns and Try-it are different jobs and deserve their own cards (as the hosts section has). The card-title bar is visually weaker than the section headings inside it.
- **Hosts section:** three identical blocks (textarea + proxy + full-width dark "Save for <team>" button) stacked down the page. That's three heavy black buttons, a lot of vertical space, and it scales badly with 20 teams. The toggle on the far right is about 600 px away from the team name on desktop, and its state ("No limit set") is under the name, not next to the toggle.
- **Empty space:** on desktop the content column stops at ~1230 px in a 1440 window, and the page is 3800 px tall. A table layout for the detectors (Detector | What it matches | Action) would halve the height.
- **Phone:** it works (no sideways scroll seen), but it is very long (4 slices). The selects drop below the text, which is correct. The pattern "When it is found" select stays tiny and is cramped against its label.
- **Accessibility guesses:** the toggles have no visible label next to them (only the team name far away). Check that each has an accessible name like "Limit Customer support to these hosts". Disabled buttons without a reason can't be understood with a screen reader either.

#### Fixes
1. **High:** do not show an enforcement toggle that enforces nothing. Either hide the hosts section until something enforces it, or label it plainly: "Recorded only, not enforced yet" as a badge on each toggle, and rename the toggle to "Log requests to other hosts".
2. **High:** replace "Workspace default" plus the repeated riddle with the *effective* action per row ("Hidden (inherits from LLM → Guard: Standard)", linked). Explain the inheritance once at the top.
3. **Medium:** fix the "Personal data … off until you switch them on" vs "Payment card numbers: Workspace default" contradiction.
4. **Medium:** say how changes save. Either show an inline "Saved" toast per dropdown, or add a Save bar. Make the hosts section use the same model.
5. **Medium:** disabled buttons: lighter disabled style with readable text, plus a hint saying what's missing. Style the "When it is found" select like the others.
6. **Medium:** split into cards: Detectors / Your own patterns (with an inline test) / Try it / Allowed hosts. Turn the detector list into a compact table.
7. **Low:** lighten the placeholders, or use "e.g. api.github.com". Rename "Ignore capital letters" to "Match upper and lower case". Remove "Not looked for."

---

### /settings/workspace/https ("Domain & HTTPS")

#### Q1. Is it intuitive?
For a technical admin, mostly yes. The structure (Current setup → Checks → Switch to another mode) is logical. But the page contradicts itself:
- **"Current setup: Let's Encrypt"**, while the line right under it says "We see you as a cluster address (through Cloudflare)". The "Request path matches the chosen mode" check says the request came through Cloudflare but the install is not set to Cloudflare. A first-time admin can't tell which is true or what to do first. The page knows there is a mismatch, but it only says so in the 4th check row, in small grey "check" text.
- **Status words "ok / skipped / check"** are tiny, grey and lower-case, with no colour or icon. "check" is a verb, not a status. I would expect "Passed / Skipped / Needs attention", with the warning ones visually loud.
- The checks explain the problem but not the fix. "The number of proxy hops the server trusts is probably wrong": where do I set that? There's no link and no command.
- "Switch to another mode" gives shell commands (`tools/devbox/deploy.sh …`). That's honest for a self-hosted product, but nothing says which mode the checks recommend. Given the checks, it should say "Recommended: Cloudflare proxy, Full (strict)". There's no Let's Encrypt command (the current mode), so you can't switch back from this page.
- "Replace the example file names and email with yours": no command on the page contains an email, so the instruction refers to something that isn't there.
- "Domain" and "App addresses" look like inputs (filled, bordered boxes), but they are read-only. There's no edit affordance and no copy button.

#### Q2. How do similar products do it?
- **Vercel Domains** (from memory): each domain is a row with a clear status ("Valid Configuration" with a green check, or "Invalid Configuration" in red). It shows the exact DNS record to add (type/name/value) with copy buttons, and refreshes on its own. **Netlify** is similar, plus an HTTPS panel showing certificate issuer, expiry date and a "Renew/Verify DNS" button. **Cloudflare SSL/TLS** has one radio choice (Off / Flexible / Full / Full (strict)) with a diagram of the browser → Cloudflare → origin hops.
- What they do better: one big status at the top (green/red). Certificate details (issuer, expiry). Copy buttons. One recommended action. Cloudflare's hop diagram would explain "Flexible vs Full (strict)" far better than the prose here.
- Fair point for this product: since mode changes need a redeploy, showing the command is reasonable. But each command should come with a copy button and a "recommended for you" marker.
- Missing compared with all three: certificate expiry date and issuer. That's the main thing admins come to an HTTPS page to check.

#### Q3. Is the UI design perfect?
- **Phone overflow (the cause):** in slice 1 the "App addresses" read-only box holds the app address (an https address ending in `/apps/<team>/<app>/`) in a monospace, non-wrapping line. The text runs past the box's right edge and past the card ("<app" is cut at the screen edge). This unbreakable string sets the minimum width of the card, which pushes the page to ~412 px. The `deploy.sh` command blocks in "Switch to another mode" also don't wrap (`--tls cloudflare` is cut off at the card edge, with no visible scroll hint). If they don't scroll inside, they add to the overflow too. Fix: `overflow-wrap:anywhere` / `word-break:break-all` on the address box, `min-width:0` on the grid/flex children, and `overflow-x:auto` (with a visible fade) on the code blocks.
- **Status column:** "ok / skipped / check" are the faintest text in the card, with no colour or icon. The warnings look the same as the passes. On the health page the same idea uses coloured dots and bold "Over limit / Fine". It should match.
- **Check row typography:** the title and description of each check run together in the same weight and size ("Public address works over HTTPS" then "https://… answered…"). Make the title bold or the description grey/smaller, as everywhere else.
- **Cards touch:** the three cards ("Current setup", "Checks", "Switch to another mode") have ~2 px between them on desktop, so their borders nearly merge. Other pages use ~12 px gaps.
- **Code blocks** have a green-tinted fill that is used nowhere else, and no copy button.
- "Run again" is the only action. There's no "last checked at" time.
- The "&" in "Domain & HTTPS", while the Setup checklist calls the same thing "Address and HTTPS". Two names for one page.

#### Fixes
1. **High:** add a top-level verdict banner that resolves the contradiction: "Your site is reached through Cloudflare, but this install is set to Let's Encrypt. Switch to Cloudflare Full (strict) →". Mark that option as recommended.
2. **High:** fix the phone overflow: wrap the App addresses value, and make the code blocks scroll inside themselves (`min-width:0`, `overflow-x:auto`).
3. **Medium:** replace "ok / skipped / check" with coloured icon + word ("Passed", "Skipped", "Needs attention"), using the same component as System health.
4. **Medium:** show certificate issuer and expiry date, plus "last checked" time.
5. **Medium:** add copy buttons to the domain, app address and every command. Add the Let's Encrypt command too. Remove the "email" instruction or add the email argument.
6. **Low:** gap between cards, bold check titles, and one name for the page across Settings and Setup.

---

### /settings/workspace/audit ("Audit")

#### Q1. Is it intuitive?
Mostly yes. Columns (When / Who / Did what / To what / Team / Outcome) read like a sentence, which is good. Problems:
- **Filter chips have no visible state.** "Omar", "Done", "Refused", "Failed" and "Withheld" all look the same (outlined pills). I can't tell whether they are filters that are on, off, or quick-add buttons. "More…" is a dashed-border select pretending to be a chip.
- **"Group" vs "Did what"**: two dropdowns whose difference isn't clear ("Everything" vs "Anything").
- **"Withheld"** as an outcome is not explained (withheld by data protection? the intro mentions "what the platform held back on purpose", but the word differs).
- **Grouped rows** ("› Signed in ×6", with a time range "15 Dec 13:24 to 15 Dec 13:22"): the small chevron is the only hint that the row expands. The range is written newest-first ("13:24 to 13:22"), which reads backwards.
- **Who = "Unknown (system)"** next to "System (system)": the badge "system" repeated after the name "System" adds nothing, and "Unknown" with a system badge is puzzling (unknown *who*?).
- **No row detail.** No IP address, client or request id is visible, and nothing suggests a row can be opened for more. For a security log that's a gap.
- **Export**: what format? What scope (filtered, or all)? The button doesn't say.

#### Q2. How do similar products do it?
- **GitHub audit log**: one search box with a query language (`action:repo.create actor:octocat`), clickable values that add filters, an expandable row with full JSON, and export to JSON/CSV (stating it applies to the current search). It also has streaming to SIEM.
- **Slack audit logs** (Enterprise): an API-first log, plus an admin UI with filters for actor, action and date, and IP/user-agent context per event (from memory).
- **Okta System Log**: a search bar with filter syntax, a time range picker with presets (last hour / 24 h / 7 days), a histogram of event counts over time, and expandable events showing actor, client (IP, geo, browser), target and outcome. "Outcome: SUCCESS/FAILURE" is shown as a coloured badge.
- What they do better: a search box. Date presets (instead of two raw mm/dd/yyyy inputs). Expandable detail with IP/client. Export that states its format. Okta's count histogram makes bursts (like the hourly failures here) obvious at a glance.
- What this page does better: plain-language event sentences ("Ran the retention sweep — Preview only, nothing deleted") are much friendlier than `system.retention.run`. Grouping repeated sign-ins (×6) is a nice touch. Keep both.

#### Q3. Is the UI design perfect?
- **Noise:** about 20 of the 37 visible rows are the same hourly "System — Tested a model alias — Did not answer: auth — Failed". Sign-ins are grouped but these are not, so the log is drowned by one repeating failure. Group identical consecutive events the same way ("Tested a model alias ×20, 18:41 → 12:41").
- **Outcome typography:** "Done / Failed / Refused" are in a tiny monospace font at the right edge. It's the smallest text in the table, and it's the column people scan most. Use a normal-size badge (green/red/amber) with an icon.
- **Column widths:** "To what" wraps ("bot runner: / claude-shared", "knowledge / document"), while the Team column holds mostly "—" and wastes space. Give "Did what"/"To what" more room and shrink Team.
- **Filter card layout:** two rows of chips with labels on the left ("Who", "Outcome"), then a row of labelled selects with labels above. That's two label styles in one card. "Clear filters" is faint grey text in the same row as a dark primary "Export". Export isn't a filter action, so it belongs in the page header.
- **Date inputs** show the raw browser "mm/dd/yyyy" placeholder (US order), while the table uses "15 Dec 2026". Mixed formats.
- **Pagination:** "Show older" at the bottom with no count ("showing 40 of N").
- **Phone:** the table becomes label/value cards, which is right. But (1) the filters take the whole first screen before any event shows. Collapse them behind a "Filters (0)" button. (2) **Layout bug:** on grouped rows the second half of the time range ("to 15 Dec 2026, 13:30 UTC") falls into the *label* column under "When", wrapped across 3 lines, instead of the value column. Visible in slices 1 and 2. (3) Each event is ~6 lines tall, so only ~3 events fit per screen. A compact 2-line card (sentence + time/outcome) would be better.
- **Accessibility:** chip toggles need `aria-pressed`. The expand chevrons need an accessible name ("Show 6 sign-ins"). Outcome shown only by colour and tiny font is a weak signal.

#### Fixes
1. **High:** give filter chips a visible on/off state (filled when on, with a check mark). Make "More…" a real chip menu.
2. **Medium:** collapse repeated identical events (the hourly model-alias failures) like sign-ins are collapsed.
3. **Medium:** fix the phone grouped-row bug where "to <time>" renders in the label column.
4. **Medium:** add a search box and date presets (Last 24 h / 7 days / 30 days / Custom). Show the date inputs in the same format as the table.
5. **Medium:** expandable row detail (IP, client, request id, full target). Label export as "Export CSV (current filters)" and move it to the header.
6. **Low:** bigger outcome badges. Drop the redundant "system" badge after "System". Show time ranges oldest→newest. Collapse filters on phone.

---

### /onboarding ("Finish setting up")

#### Q1. Is it intuitive?
The concept is clear and well explained ("Each step is ticked by what is really true … never by a click"). That is an excellent principle. Problems:
- **Step 0.** Numbering starts at 0, while the progress says "9 of 13". People count from 1. "Step 4" is really the 5th step.
- **The open step's first line is cryptic:** "code, fast answered, but Brain uses smart. Connect and test that one." Lower-case "code", "fast" and "smart" are alias names, but nothing says so. A first-time admin reads it as broken English. Expected: "Your 'code' and 'fast' models answer. Brain needs the 'smart' model, which failed: fix its key."
- **The "failed" fix doesn't match the alias display.** All three aliases point at the same `anthropic/claude-sonnet-5-5`. Two answer, one "refused the key". If they use the same model and provider, how can the key be wrong for one? Either the display hides that they use different providers/keys, or the message is wrong. Either way the admin can't act on it. Show which provider/key each alias uses.
- **"start here"** badge on step 4, while steps 0–3 are already done and step 8 is still "to do". "start here" really means "next". Plus the bottom bar repeats "Next: step 4, Models. Go to it", while step 4 is already open right above. The button does nothing useful in this state.
- **"Open model settings"** is plain text with no link style, so it doesn't look clickable.
- **"Continue"** is disabled with "Finish this step to go on". But the intro says you can leave and come back, and steps 5–10 below are already done, so the order is clearly not enforced. Why can't I continue?
- **Status vs reality:** step 3 "Address and HTTPS — done", while the Domain & HTTPS page shows two failing checks (mode mismatch, wrong visitor address). "Ticked by what is really true" is undermined.
- "9 of 13 steps done or set aside": "set aside" is not explained, and no step shows a "set aside" state.

#### Q2. How do similar products do it?
- **Stripe** onboarding/activation checklist: a short list with a clear progress indicator, one primary CTA per item, and items that are done collapse with a check mark. It doesn't force order except where needed.
- **Linear** onboarding: short, linear, skippable steps with one clear primary action each (from memory, it's more a first-run flow than a checklist).
- **GitLab** admin "Learn GitLab" / getting-started checklist (from memory): tasks grouped by theme with links and percent complete.
- What they do better: check marks instead of "done" pills (faster to scan). Grouping (e.g. "Basics", "Models & bots", "Teams"). The ability to skip/dismiss an item explicitly. Step titles that say the action ("Connect a model provider"), not a noun ("Models").
- What this page does better: verifying real state (a model really answered) is stronger than most checklists, which tick on click. Inline test buttons inside the step are great. Keep both.

#### Q3. Is the UI design perfect?
- **Status pills:** "done", "to do", "optional" and "start here" are all similar outlined pills in different colours, next to the title. That makes 13 pills to read. Use a check icon in the number circle for done steps (the circle already turns green-ish) and keep pills only for exceptions.
- **Progress bar** sits in a cream band that is flush with the left edge of the text column but not with the card below (the band has no inner padding on the left: "9 of 13" touches the edge). The bar is only ~260 px, and ends far from the right edge.
- **Open step panel:** a light blue-grey fill, unlike the cream used everywhere else. Within it, the "failed" badge is a large red-bordered box that is visibly bigger than the "answers" pills (different size/padding for the same component). The "Test" buttons align right, the badges are indented under the model name, and "code / fast / smart" are monospace while the model id is not.
- **Button hierarchy:** "Connect another provider" (outlined), "Open model settings" (plain text), "Continue" (disabled, outlined), "Go to it" (dark, filled). The only primary button on the page is the redundant one at the bottom.
- **Big empty space** to the right on desktop (the card stops at ~1060 px of 1440).
- **Phone:** works. "Check that Brain answers" wraps to two lines and pushes its "to do" pill to the right, which breaks the pill column. The model id is right-aligned on the same line as the alias, while on desktop it is left-aligned. Test/answers stack well.
- **Accessibility:** the rows are presumably disclosure buttons (chevrons). Check `aria-expanded`. The number circles carry meaning only by colour.

#### Fixes
1. **High:** make "done" mean really done. Step 3 should reflect the HTTPS checks (show "needs attention" when Domain & HTTPS has failing checks).
2. **High:** rewrite the Models step message so aliases are named as such. Show the provider/key per alias so "refused the key" can be acted on. Make "Open model settings" a real link/button.
3. **Medium:** number steps from 1. Replace "start here" with "next". Hide the bottom "Go to it" bar when the next step is already open.
4. **Medium:** explain or allow "Continue". If later steps can be done out of order, let the user move on and mark the step "needs attention".
5. **Low:** check icons instead of "done" pills. Use one size for status badges. Fix progress-band padding. Group steps under 3–4 headings.

---

### /settings/workspace/health ("System health")

#### Q1. Is it intuitive?
Mostly yes. "Checks — 2 problems" with Over limit / Fine is clear, and the intro explains the email alerts. Problems:
- **Both problems are the same problem.** "Attachment store used 88 %" and "Team repositories used 88 %" show identical numbers and both say "11.5 GB free of 95.8 GB". They are one disk. Counting it as "2 problems" exaggerates, and an admin may try to clean both.
- **Nothing says what to do.** "Over limit" with no next step (what to delete, where retention is set, how to grow the volume).
- **"Bot run slots full — 0 s (limit 10 min)"**: the title reads as a statement ("slots are full") while it's fine. It means "time the slots have been full". Same for "Outbox lag" (jargon) and "Fullest model budget".
- **"Background jobs waiting: … 108 given up on"** is listed in Numbers with no check and no warning. 108 failed jobs is probably the most interesting number on the page, and it isn't flagged or linked to anything.
- **"Server running for 3 min"** (desktop) and "2 min" (phone, taken later, since the approval age had gone from 5.6 h to 5.8 h): the server restarted between the two shots. The page has no check for restarts or crash loops. A short uptime is shown as a neutral number.
- **"since 12/9/2026, 8:15:12 PM"**: ambiguous date order (9 Dec or 12 Sep?), and seconds precision isn't needed.
- "Refresh" with no "updated at" time. It's unclear whether the page refreshes on its own.

#### Q2. How do similar products do it?
- **Grafana / Datadog** dashboards: every number has a time-series sparkline or graph, so you see the trend (is the disk going from 80 to 88 in a day or a year?). Thresholds are drawn on the graph. Alerts link to the panel. Datadog monitors show OK / Warn / Alert with "triggered X ago" and a link to the runbook.
- **Statuspage**: a public-facing component list (Operational / Degraded / Outage) with 90-day uptime bars. It's a different audience, but the idea of one overall status line at the top is relevant.
- What they do better: trends over time, a single overall status, a link from each alert to what to do, and warning vs critical levels (here there is only one limit: 85 % fine/over).
- What this page does better: plain-language names and the stated limit next to each value are very readable for a non-SRE admin. For a self-hosted team app this is the right weight; it doesn't need a Grafana. Adding sparklines and a "what to do" link would close most of the gap.

#### Q3. Is the UI design perfect?
- **Storage card duplicates Checks** (same two 88 % rows, shown again), and its layout puts the big number in the *label* column ("88 %") and the name in the value column. That's the reverse of the Numbers card above (name left, value right). Use a usage bar per volume, and show one volume if both paths share a disk.
- **Numbers card:** the label column is very narrow (~90 px), so labels wrap to 2–3 lines ("Events waiting / to be passed / on") while the value column has 800 px free. Widen the label column to ~220 px on desktop.
- **Colour:** "Over limit" uses a brown/amber dot and text that is close to the "2 problems" red-brown and not very distinct from the green "Fine" for colour-blind users (the dot is the main signal, and both dots are small). Use an icon shape too (warning triangle vs check).
- **Spacing:** each check row is ~70 px tall for two short lines. With 8 checks the card is tall, while all the Fine rows could be collapsed ("6 checks fine").
- **Empty space:** content fills about 2/3 of the desktop width. A 2-column layout (Checks | Storage) would fit above the fold.
- **Phone:** works, no overflow. The Numbers labels are tiny grey text at the left with values at the right, which is fine but low contrast. "Database connections in use" wraps.
- **No loading/error state** visible. What happens if a metric can't be read? (Can't infer from shots.)

#### Fixes
1. **High:** treat shared-disk volumes as one check ("Disk for attachments and repositories: 88 %"), and add a "what to do" link (retention settings / how to grow the volume).
2. **High:** flag "108 background jobs given up on" (a check, or at least a warning colour), with a link to the failed jobs or Audit filtered to failures. Add a restart/uptime check.
3. **Medium:** rename confusing checks: "Time all bot run slots were busy", "Delay before events are delivered", "Highest model budget used".
4. **Medium:** add "Updated hh:mm" next to Refresh. Use an unambiguous date ("9 Dec 2026, 20:15 UTC"), matching Audit.
5. **Low:** widen the Numbers label column. Give Storage usage bars. Collapse "Fine" rows. Use icons, not just colour.

---

### Inconsistencies across these five screens

1. **Status display, four ways:** HTTPS uses grey lower-case words ("ok / skipped / check"). Health uses a coloured dot + bold word ("Over limit / Fine"). Audit uses tiny coloured monospace ("Done / Failed"). Setup uses outlined pills ("done / to do / answers / failed", with "failed" a larger red box). Pick one status-badge component.
2. **Date/time formats:** Audit "15 Dec 2026, 13:24 UTC". Health "12/9/2026, 8:15:12 PM" (US, local, seconds). Audit date filters use the browser "mm/dd/yyyy". Use one format and say which time zone.
3. **Saving model:** Data protection dropdowns have no Save button (auto-save?). The hosts section has a Save button per team. Pattern form has "Add pattern". Users can't build a habit.
4. **Primary buttons:** dark filled buttons are used for "Export" (Audit), "Save for <team>" (×3), and "Go to it" (Setup). Outlined buttons are used for "Run again", "Refresh" and "Test". Disabled buttons are a dark-grey fill on Data protection but a pale outline on Setup ("Continue").
5. **Select styling:** a styled select in the detector rows, a small native select for "When it is found", and a dashed-border select for "More…" on Audit.
6. **Names:** "Domain & HTTPS" (Settings) vs "Address and HTTPS" (Setup). "Back to manythreads" (desktop) vs "Back to the app" (phone). The phone section picker says "Setup" while the page is titled "Finish setting up".
7. **Truth between pages:** Setup says HTTPS "done" while Domain & HTTPS shows two failing checks. Health shows the same disk as two problems.
8. **Settings menu (seen on all desktop shots):** no item is highlighted for the current page. "Chat apps" appears twice (under Account and under Bots and models). "Connections" and "Connected apps" sit in different groups with near-identical names. The "Security" group heading at the bottom holds these five pages but is cut off, so on arrival you can't see where you are.
9. **Card spacing:** HTTPS cards almost touch (~2 px). Health and Audit cards have ~12 px gaps.

---

# Part 4. Operations

## Operations settings review: Jobs, Maintenance, Agent updates, Backups, Usage, Import

Reviewer: independent, from screenshots only (desktop 1440 px full page, phone 390 px slices). Comparisons with other products come from memory and are marked as such where I am unsure.

---

### /settings/workspace/jobs

#### Q1. Is it intuitive?
Not really. The page is called **Jobs** and the subtitle promises "the background work the platform runs on a timer", but the page shows no jobs at all. It holds one setting, "Days to keep finished timer jobs", and a line saying when the last cleanup ran. A first-time admin who opens "Jobs" expects to see what is running, what failed and what is coming up, and finds a retention box instead.
- "Timer job" is a word this product made up, and the paragraph has to define it ("one run of the platform's own repeating work"). People expect "scheduled job" or "cron job".
- "Failed jobs and other kinds of jobs, such as a bot's run, are not removed." The **Maintenance** page has a "Finished and failed jobs" item (keep 30 days) that *does* remove failed jobs. Two pages set retention for "jobs" with different numbers (7 against 30) and say opposite things about failed jobs. An admin cannot tell which setting wins.
- The subtitle says "A team's own scheduled jobs are on that team's Jobs screen" but gives no link to it.
- "Last cleanup ... removed 1,831 finished jobs older than 7 days" is useful, but Maintenance's Table health shows `jobs` at 315 MB / 377,604 rows, which is most of the 518 MB database. This page does not mention that, although it is the page an admin would come to about it.

#### Q2. How do similar products do it?
Sidekiq Web, Bull Board and the Temporal UI open on a live view: queues, counts of busy, scheduled, retrying and dead jobs, and a list you can filter, retry or delete. Retention is a small option, or a config value, not the whole page. GitHub Actions shows run history first and keeps the retention setting ("Artifact and log retention") on a separate settings page. Those products are better for the user. An admin comes here to answer "is the background work healthy?", and this page cannot answer it. If the live view lives elsewhere (the copy mentions "System health"), this page should link to it, or be renamed "Job history retention".

#### Q3. Design problems
- On desktop the card is 980 px wide but the text column stops at about 480 px. The right half of the card is empty, and the page below the card is empty too.
- The disabled **Save** button is light grey text on a mid-grey fill, which is very low contrast. Nothing says why it is disabled (nothing has changed yet). Being disabled, it probably cannot take keyboard focus either.
- The input is about 120 px wide for a 1–3 digit number and has no unit or suffix ("days"), so the label does all the work.
- The date "12/15/2026, 1:23:13 PM" is in US locale format and to the second. Other pages write "Tuesday 15 December at 13:25 UTC". There is no time zone on this one.
- On the phone it reads fine. It is the simplest screen of the six.

#### Fixes
1. **High.** Merge the job retention here with "Finished and failed jobs" on Maintenance, or say clearly what each one covers and link the two to each other. Today the two settings say opposite things.
2. **Medium.** Rename the page "Job history" (or similar), or add what an admin expects from "Jobs": counts for running, scheduled and failed jobs, and links to System health and to the team Jobs screens.
3. **Medium.** Show the `jobs` table size and row count next to the setting. It is the largest table, and this is the control that shrinks it.
4. **Low.** Add a "days" suffix to the input, use the shared date format with a time zone, and make the disabled Save state easier to read.

---

### /settings/workspace/maintenance

#### Q1. Is it intuitive?
Partly. The weekly-run header, the per-item checkboxes and the "Next run" line are clear, and so are "Preview" and "Run now" with "A preview counts... changes nothing". The problems:
- "Delivered events": "Removes the note that an event reached each part of the platform that listens for it" is internal plumbing. An admin cannot judge whether 14 days is safe. Say what they lose: "delivery receipts for internal events; not needed after X".
- "Finished and failed jobs" (30 days) contradicts the Jobs page (7 days, and failed jobs never removed). See Jobs.
- "Used sign-in links" has no number field ("more than a week ago" is fixed), but the two cards above it have one. That is fine, but the cards look the same, so the missing field reads like a rendering bug.
- The **Logs and memory notes** card has its own Save and Preview, runs **nightly** (not weekly), and carries a yellow warning: "This installation only counts what the windows would remove. An operator turns removing on with MANYTHREADS_RETENTION=on." So the admin is asked to set days that do nothing, and is pointed at an environment variable they may not be able to change from here. "Windows" (meaning retention windows) is jargon here.
- There are three Save buttons (the weekly card, Logs) plus Preview and Run now. It is not obvious that the weekly Save does not cover the Logs fields.
- "Run now" removes data. Nothing on the page says whether it asks for confirmation. "Running now counts as this week's run" is a surprising side effect, and it is buried in grey text.
- "Table health ... No table is waiting to be tidied" is unclear. Tidied how? (Presumably vacuum.)
- The last preview shown is from 12/2. A stale preview presented next to fresh results could mislead.

#### Q2. How do similar products do it?
- GitLab's admin area keeps housekeeping per project (a "Run housekeeping" button) and does not let you configure retention per kind of table this way. Its background-migration and Sidekiq pages show the state of the work.
- Mattermost's Data Retention Policy (an Enterprise feature) has one "keep messages/files for N days" policy, with custom policies per team or channel. It is not mixed with database statistics.
- Discourse admin has a single "Backups / Logs" area with clear per-log retention settings ("delete logs after N days").

Mattermost and Discourse are better because each retention setting sits in one place, in user terms ("keep X for N days"), and does what it says. This page splits retention across three schedules (hourly on Jobs, weekly here, nightly for logs) and two pages, and one of them is switched off by an environment variable.

#### Q3. Design problems
- The page is long (about 2,100 px on desktop), and the four item cards inside the Weekly-run card are boxes inside a box, which makes heavy nesting.
- The day and time controls are native, unstyled selects (very small, roughly 20 px tall, with system arrows), while the number inputs are about 40 px tall with rounded borders. That mismatch shows on every one of these screens.
- The Weekly-run Save sits after the fourth item card, far below the Day/Time controls it also saves.
- On the phone, "Days to keep" inputs are full-width-ish boxes for a 2-digit number. The layout otherwise works.
- The Table health table is about 520 px wide inside a 980 px card, and the right side is empty. Table names (`knowledge_chunks`, `audit_events`) are raw database names in bold.
- The results ("Weekly run, 12/13/2026, 3:00:08 AM: removed 5,286 ...; removed 629 ...") are long run-on sentences. A small table (item / removed) would be much easier to scan.
- The warning box text uses `MANYTHREADS_RETENTION=on` without code styling. Elsewhere `tools/agent-updater` is styled as code.

#### Fixes
1. **High.** Either make the Logs and memory notes retention work from the UI, or hide or disable its fields with a plain reason. Do not offer settings that do nothing.
2. **High.** Resolve the conflict between Jobs and Maintenance on job retention: one setting, one page.
3. **Medium.** Rewrite "Delivered events" and "Table health / tidied" in terms of what the admin loses or gains, and add a confirmation to "Run now" that shows the preview counts.
4. **Medium.** Show results as a compact table with a relative time ("2 days ago"), and drop or date-flag previews that are stale.
5. **Low.** Use styled selects at the same height as the inputs, a combined "Sunday at 03:00 UTC" control, and code styling for the env var.

---

### /settings/workspace/agent-updates

#### Q1. Is it intuitive?
The header copy is good: "built and tested first; the pods switch to it only if it passes". The controls are less clear:
- The version line "Pods: 2.1.323 · This machine: 2.1.347 · newest: 2.1.333" contradicts itself: "this machine" is *newer* than "newest". The admin cannot tell whether they are behind. Similar for Hermes: Pods v0.22.6, this machine 0.21.5 (no "v"), newest v0.23.6. Mixed version prefixes.
- "This machine" is vague (the server? the updater host? the browser?).
- Unticking "Update overnight" greys out the Days and Time controls, but Sunday stays *checked and greyed*, which reads as "Sunday is still on".
- **Save** sits outside all cards, below Hermes, and saves the three schedule cards above. "Check now" and "Update now" inside each card act right away. Nothing tells the user which buttons need Save and which do not.
- "Update now" does not say whether it builds and tests first (as the header promises) or forces the change, and whether it restarts running bots.
- "Make a new key" gives no hint of what happens to the old key (presumably it stops working and the updater disconnects) and has no warning.
- History: "Codex (check) · Newer release found · 0.166.0 → 0.172.0 · A newer Codex is available: 0.166.0 → 0.172.0. Nothing was changed." The same versions appear twice in one row.

#### Q2. How do similar products do it?
- GitLab Runner and GitHub self-hosted runners: GitHub runners update themselves automatically. GitLab shows a "version outdated" badge next to each runner. Both put a clear status badge before the schedule.
- Kubernetes tools such as Rancher (cluster upgrade) and Keel or Renovate (image updates) show "current → available" with one upgrade button and a maintenance window. Rancher shows a clear "Upgrade available" badge. I am going from memory on the exact layout.
- Unattended-upgrades or Watchtower-style tools keep the schedule as one global window.

The better pattern is a status table: one row per agent with Installed (pods), Latest and a status badge ("Up to date" / "Update available" / "Failed test"), plus a single shared update window. Three identical cards repeat the same Days/Time block three times. Most admins want one window for all three.

#### Q3. Design problems
- There are three near-identical cards, each about 370 px tall, with the same description sentence pattern. The page is mostly repetition.
- The disabled day checkboxes and the time select are very light grey and hard to read even as disabled controls.
- Native time select "04:00" is tiny (about 20 px tall) next to 32 px buttons.
- The Save button is left-aligned *outside* the card column (it starts at the page margin, not the card padding), which looks orphaned.
- The History "When" column wraps "Saturday 5 December / at 16:00 UTC" onto two lines, and Agent reads "Codex (check)". The bracketed action is better as its own column ("Check" / "Update").
- On the phone the day checkboxes wrap (Fri, Sat on a second row), which is acceptable. The cards hold up.
- There is no "update available" emphasis. All three agents are behind, but nothing is coloured or badged.

#### Fixes
1. **High.** Fix the contradictory version line: define "this machine" and "newest", normalise the "v" prefixes, and show a status badge such as "Update available (pods 2.1.323 → 2.1.333)".
2. **Medium.** Put Save inside the area it saves, or auto-save the toggles. Label instant actions as such ("Update now: builds, tests, then switches pods").
3. **Medium.** Add a confirmation to "Make a new key" that explains the old key stops working, and show when the current key was made.
4. **Medium.** Collapse the three schedules into one shared window with per-agent opt-in, or a compact table.
5. **Low.** When the schedule is off, clear or hide the day ticks instead of greying a checked Sunday. Remove the duplicated versions in the history Details.

---

### /settings/workspace/backups

#### Q1. Is it intuitive?
Setting up is clear: a schedule with days, hour, minute and how many to keep, then a destination, then "Back up now". The "Where backups go" choice explains the tradeoff well ("protects against a mistake, not against losing the machine"). Problems:
- **There is no restore, download or verify action anywhere.** A backups page that only writes backups leaves the admin unable to answer the question that matters ("how do I get my data back?"). Nothing links to restore docs either.
- The volume option is selected, and the page itself says it does not survive losing the machine, yet nothing warns about it. That is a silent risky default.
- Picking "S3-compatible storage" presumably reveals bucket and credential fields that are not visible here. History shows an S3 backup to "mt-backups" on 5 December, but S3 is not selected now. Is the bucket still configured? Unclear.
- "Backups kept: 7", but History lists 12 rows, all "Done". The admin cannot tell which backups still exist and which were pruned.
- Hour and Minute are two separate selects ("02" and "15"). Maintenance uses one "03:00" select and Agent updates uses "04:00". Three ways to pick a time.
- "Back up now" sits next to Save outside the cards. It is unclear whether it uses unsaved form values.

#### Q2. How do similar products do it?
- GitLab: backups are made with `gitlab-backup create` and restored with `gitlab-backup restore BACKUP=...`. Mostly CLI, with clear docs on what is and is not included (the secrets file is not!).
- Discourse admin Backups (closest web UI): a list of backups, each with **Download**, **Restore** and **Delete**, plus a "Backup" button and settings for frequency, max backups and S3. This is the model to copy.
- Nextcloud: no built-in backup UI in core. The Backup app exists, and its details I don't recall reliably.
- Heroku Postgres backups (`pg:backups`) and Vercel/Render-style dashboards list each backup with size, status, **Download** and **Restore**.

Discourse and Heroku are better: the list of backups is the main object, and restore and download sit on each row.

#### Q3. Design problems
- The History Details column repeats the backup ID twice per row ("20261215T022001Z · Cluster volume, 63.4 MB · Backup 20261215T022001Z written to the cluster volume."). The compact ISO ID is hard to read. Split it into columns (Where, Size, Kind: scheduled / asked for) and drop the sentence.
- On the phone the History table keeps three columns, so Details wraps to 6–7 lines per row and the history runs over about 2,500 px of scrolling (slices 2–3). It should become a card list (date, size and status on one line) or collapse to the last few entries with "Show all".
- The History list has no paging. It will grow without limit if every run is logged.
- The Hour and Minute native selects are tiny (about 20 px tall) beside a 40 px "Backups kept" input. The baselines don't line up and there is an odd gap between Hour and Minute.
- The Save and "Back up now" buttons float between cards, with the left edge at the page margin rather than inside a card. Same orphaned look as Agent updates.
- The "Done" result is plain text. A failed backup would presumably look the same unless it is coloured; a status chip (green Done, red Failed) is needed so a failure stands out.
- There is no summary at the top ("Last good backup: 11 hours ago, 63.4 MB, cluster volume"). That is the one fact an admin checks.

#### Fixes
1. **High.** Add Restore (with a strong confirmation) and Download per backup, or at minimum a "How to restore" link that names the exact command. Mark which history entries still exist.
2. **High.** Show a visible warning while backups go only to the cluster volume ("Not off-machine: you lose backups if this machine is lost"), and a summary line with the last good backup at the top.
3. **Medium.** Rework History into columns (date, kind, destination, size, status chip) without repeating the ID. Use a card list on the phone, with paging.
4. **Medium.** Use one time control in the same style as the other pages, and put Save inside the area it saves.
5. **Low.** Say whether "Back up now" uses the saved or the unsaved destination.

---

### /settings/workspace/usage

#### Q1. Is it intuitive?
Mostly yes. This is the strongest screen: there is a range picker, KPI tiles, daily charts and breakdowns by team, bot and model. Confusing points:
- **Model spend $12.30** (30 days) sits directly above **Workspace budget: "$0.15 of $25.00 this month (1 %)"**. On first read these contradict each other. The budget counts the calendar month and the tile counts the last 30 days (the $11.14 spike was 17 Nov). The budget bar needs to say "since 1 December" and the tile "last 30 days".
- The red bottom segments on the Bot runs chart presumably mean failed runs, but there is no legend.
- Charts label only the ends (16 Nov, 15 Dec) and the max. You cannot tell which day the 109 spike was, and there are no hover values (none visible, at least).
- "Answers" (15) is unexplained. Answers to what? It appears to mean Brain Q&A answers, which only the Brain bot gives, as the Bots table shows.
- "Approvals asked: 208 approved, 0 denied · wait 16 min". Is the wait an average or a median?
- "Not tied to a team" shows $0.67 spent but 0 runs, which is odd and unexplained.
- Sign-ins: "Signed in 4,190 / By password 4,190 / Failed 1" in 30 days for a small workspace looks like automated sign-ins. Without a per-person or per-day breakdown it says little, and the block feels out of place on a bot usage page.
- "Spend by model" lists aliases (smart, fast, code) but not the actual provider model, which is what costs money.

#### Q2. How do similar products do it?
- OpenAI usage dashboard: date range, a stacked daily cost chart with hover per day, grouping by model/project/API key, and CSV export. I am fairly sure about export, less sure about current grouping options.
- Vercel usage: per-resource meters against the plan's included amount, with the billing period dates stated plainly.
- GitHub billing usage: a period selector tied to the billing cycle, and a downloadable usage report (CSV).

What they do better: they state the period plainly on every number, give hover tooltips on charts, offer export, and let you click a team or model to filter. manythreads does better on privacy ("only counts... never what anyone wrote") and on bot-level failure rates, which those products do not have.

#### Q3. Design problems
- Desktop: five KPI tiles in one row. The descriptive sub-lines wrap ("14 for one person, 1 / for everyone"; "208 approved, 0 / denied · wait 16 min"), so tile heights are ragged and text is cramped. The value-then-label order (big number, then bold small label, then grey line) is fine.
- The Workspace budget card is mostly empty: a thin bar and one line in a 120 px tall card. The bar is so thin and the fill so small (1%) that it reads as a dot.
- In the Model spend chart, one $11.14 bar makes every other day a flat 1 px line. Use a log scale or a clamp, or at least hover values.
- The range buttons (7 days, 30 days ...) are tiny (about 24 px tall, 12 px text), below a comfortable touch target on the phone. The selected state is only a pale blue fill.
- Tables: "Spend by model" puts Spent in the middle with a huge gap before Calls, and numbers are left-aligned. Numeric columns should be right-aligned in all tables so digits line up.
- "Answer quality" and "Sign-ins" switch to a label/value list in tiny grey labels (about 11 px), a different style from the tables above.
- **Phone:** the Teams and Bots tables become stacked label/value cards. That works for Teams, but in Bots the "Name · Team" cell breaks badly: the bot name link sits on one line, a lone "·" on the next, then "Engineering" on a third, outdented to the label column (slice 2). Each bot takes about 240 px, so 12 bots is about 2,900 px of scrolling. Consider a compact two-line row (name + team, then "143 runs · 7 failed · $4.66").
- The footer "Numbers as of 12/15/2026, 1:25:18 PM ... Refresh" sits at the very bottom. The as-of time and Refresh belong near the range picker at the top. The date format again differs from the other pages.

#### Fixes
1. **High.** Make the period explicit on budget against spend ("Budget: $0.15 of $25 since 1 Dec" against "Spend, last 30 days: $12.30"), or tie the range picker to billing months as well.
2. **Medium.** Add a chart legend (blue runs, red failed), per-day hover or focus values, and a way to keep a single outlier from flattening the spend chart.
3. **Medium.** Fix the phone Bots card: keep "Engineer · Engineering" on one line, or show the team as a sub-line, and compress each row.
4. **Medium.** Right-align numeric columns, and add CSV export and click-through filtering by team or model.
5. **Low.** Move the as-of time and Refresh to the top, enlarge the range buttons, explain "Answers" and "wait", and move or justify the Sign-ins block.

---

### /settings/workspace/import

#### Q1. Is it intuitive?
The intro is clear and reassuring: what comes over, people matched by email, "(imported)" placeholders, and "Nothing is written until you have read a dry run and pressed Start". Problems:
- The page shows only step 1 (upload). The copy talks about a dry run and a Start button, but there is no visible sign of the steps to come (Upload → Review dry run → Start). The admin cannot tell how long or how reversible the process is.
- "Upload" is disabled with no stated reason (because no file is chosen yet). The greyed button looks broken.
- There is no file size limit, no format check described ("zip", "do not unpack" is good), and no word on how long processing takes or whether you can leave the page.
- Mattermost: the hint under "Where from" describes only Slack's export path. I cannot see whether it changes for Mattermost, which uses `mmctl export` or a bulk JSONL file. If it does not change, that is a gap.
- "No import yet." floats under the card in small grey text. It is the empty state of an import history that has no heading.
- There is no word on whether an import can be undone or run a second time (are duplicates skipped?).

#### Q2. How do similar products do it?
- Slack's own importer (importing a workspace export into Slack): upload, then a review step to map users (match, create or skip), then choose to import channels as new or merge, then a progress and results page. User mapping is explicit and editable.
- Mattermost bulk import is CLI-only (`mmctl import upload` / `process`, a JSONL format). Its Slack import uses `mmetl` to convert first. Clumsier than this page.
- Notion import: one click per source, with a progress list of imports and their status.
- Rocket.Chat (going from memory): an admin Import page with a file upload, then a preview of users and channels with checkboxes, then Import, then progress.

Slack and Rocket.Chat are better because they show the user/channel mapping as a reviewable step and keep a list of past and ongoing imports. manythreads promises a dry run, which is good. The page should show the whole flow up front and an import history.

#### Q3. Design problems
- Form fields are indented about 15 px further than the card title "Upload an export" (title at x≈259, fields at x≈274). Other cards align their contents with the title.
- The native selects ("Slack", "Customer support") are tiny and unstyled. The native file input ("Choose File | No file chosen") sits inside a full-width rounded box, so you get a border inside a border, about 1,000 px wide for a button and a filename. Use a styled drop zone ("Drop the Slack export .zip here or choose a file").
- On desktop the hint lines run very long ("The channels are made in this team. A private channel gets only..." spans about 730 px). Elsewhere text stops at about 520 px, so measures differ across cards.
- About 300 px of empty page below the card on desktop. That is fine for a single-step form, but it could show the steps or history.
- Phone: works, but the full-width file box and the tiny selects stand out even more. The intro is 9 lines before any control.
- Accessibility: the labels look attached to the selects. The file input inside a styled wrapper may lose its visible focus ring. Unclear from a screenshot.

#### Fixes
1. **Medium.** Show the three steps (Upload → Review dry run → Start), with what is shown at review (user matches, channels, counts) and whether it can be undone.
2. **Medium.** Replace the native file input with a styled drop zone that states the limits (zip, max size). Enable Upload with a validation message instead of disabling it silently.
3. **Medium.** Make the hint depend on the source (Mattermost export instructions), and give "No import yet." a heading ("Past imports") inside a card.
4. **Low.** Align field indents with the card title, cap hint line length, and style the selects.

---

### Inconsistencies across these six screens

1. **Time and schedule pickers come in three shapes.** Maintenance uses a Day dropdown plus a "03:00" select. Agent updates uses day checkboxes plus a "04:00" select. Backups uses day checkboxes plus separate Hour and Minute selects. Pick one control.
2. **Date formats.** "12/15/2026, 1:23:13 PM" (Jobs, Maintenance results, Usage footer, no time zone, to the second) against "Tuesday 15 December at 13:25 UTC" (Backups, Agent updates) against "Sunday 20 December at 03:00 UTC (… your time)" (Maintenance next run). Use one format and always show the zone.
3. **Where Save lives.** Inside the card on Jobs, Maintenance and Import. Outside and below the cards on Agent updates and Backups (left edge at the page margin, orphaned). Maintenance has two Saves for two schedules. Instant-action buttons (Run now, Back up now, Update now, Check now) sit next to Save with the same style.
4. **Disabled Save** looks the same everywhere (grey on grey, low contrast) and never says why it is disabled.
5. **Retention is spread across three pages and three cadences.** Jobs (hourly, 7 days), Maintenance weekly items (14/30 days), Maintenance logs (nightly, 90/365, switched off by an env var). Jobs and Maintenance contradict each other on failed jobs.
6. **Native, unstyled selects** (about 20 px tall) sit next to styled 40 px inputs and 32 px buttons on every page.
7. **"Connected / last seen" status cards.** Backups and Agent updates both open with a status card, but status is plain text with no badge. A disconnected state would presumably look the same.
8. **History tables** on Backups and Agent updates repeat the same information inside the Details sentence. Maintenance and Jobs show history as prose sentences instead of tables.
9. **Text measure.** Most cards cap text at about 520 px inside 980 px cards (lots of empty right side). Import and Usage run text the full width.
10. **Table styles.** Usage tables have a shaded header row. Backups, Agent updates and Maintenance tables have plain headers. The label/value lists (Usage "Answer quality", "Sign-ins") are a third style.

---

# Part 5. Team pages

## Team settings review: Engineering (admin view)

Reviewed from the desktop (1440 px) and phone (390 px) screenshots only. Comparisons with other products are from memory; where I am not sure I say so.

A general note for all five screens: on desktop, the visible part of the left menu shows only workspace items (Account, People, Bots and models, Security...). The team items and the highlighted current item are below the fold, so nothing in the first screenful tells you that you are in *team* settings rather than workspace settings. The page titles ("Engineering", "Template", "Channels", "Connections", "Team usage") do not say "Team" either, except Usage. On the phone, the "Settings section" dropdown shows "Engineering" / "Template" / "Channels" with no team context at all. There is also a naming clash: the workspace menu has "Connections" and "Connected apps", and the team has its own "Connections" page.

---

### /settings/team/engineering/roster

#### Q1. Is it intuitive?
Partly. The People card is readable, but the page mixes four jobs (people, the template, rename/archive, memory) under the heading "Engineering", and several controls are unclear:
- **"Add person" vs "Invite"**: two side-by-side buttons with no explanation. I would guess "Add person" adds an existing workspace member and "Invite" sends an email to someone new, but that is a guess. Expect one "Add people" button whose dialog offers both, or labels like "Add a member" / "Invite by email".
- **Role dropdown ("Team lead" / "Member")**: no Save button and no hint, so a lead cannot tell whether changing it takes effect immediately. Nothing says what a Team lead can do that a Member cannot.
- **"on-call" text box + "Add tag"**: "on-call" is grey placeholder text, but it sits in every row and reads like an existing tag that everyone has. Nothing shows the tags a person already has. It is unclear what tags are for (mentions? paging by Alert triage?).
- **"person" badge on every row**: says nothing, since the card is titled People. It hints that bots should appear here too, but they do not.
- **Presence dots** (filled green for Omar, hollow for the others): no legend or text; colour-only.
- **Bots are missing from "the team's people and bots"**. The header says "11 bots", but the only bot list is inside "Template definition", with the footer "Channels and bots are created when the template is applied." That reads as if the bots do not exist yet. The Usage page also lists a "Researcher" bot that is not in the template list, so this page does not show the team's real bots. A lead cannot see, add or remove a real bot here.
- **"Template definition … Open"**: "Open" what? The template file? The template page? An editor?
- **"Team bank" / "Kept apart from other teams"** in Memory: "Team bank" is product jargon; the card has no control, so it is information pretending to be a setting.
- **"Rename" next to the name field** is greyed out until you type. That works, but it looks broken at first glance. **"Archive team"** sits right next to Rename at the same visual weight, with no warning colour.

Team vs workspace: the subtitle "This team's memory is kept apart and is not readable from other teams" helps, but nothing says which settings come from the workspace (LLM, runners, workspace roles) and which the team can change.

#### Q2. How do similar products do it?
- **Slack** (from memory): channel member lists are a plain list with a "Remove from channel" item in a per-row "…" menu. Roles are not edited inline next to each name.
- **GitHub team settings** (fairly sure): "Members" is a table with a role column ("Maintainer"/"Member"), checkboxes for bulk actions, and one "Add a member" button. Removing or changing a role goes through a row menu with a confirmation. Team name, description and delete are on a separate "Settings" tab, with delete in a red "Danger zone".
- **Linear team settings** (from memory): Members is its own page. General (name, identifier, icon) is separate, and "Delete/Archive team" is at the bottom of General, styled as dangerous.
- **Discord server settings**: Members list with a "…" menu per row. Roles are managed on their own page and given as chips on the member.

Those products are better for the user in three ways. They keep one list per page, they put risky actions (remove, archive) behind a menu or a danger zone, and they show the attributes a person already has (roles, tags as chips) rather than an empty input in every row. Showing people and bots in one roster, each with a type, is a strength this product could have, because bots are first-class here. Today it shows only the people.

#### Q3. UI design problems
- **Inline editing in every row**: each row carries a badge, a native select, a text input, "Add tag" and "Remove". On desktop that is 5 controls per row. On the phone it stacks into 5 lines per person (Omar's row is about 180 px tall). It is dense and noisy for a list that is mostly read.
- **The native `<select>` is unstyled** (browser default arrow, square corners, different height from the 30 px buttons beside it). The rest of the page uses rounded, cream-coloured controls.
- **Big gap of dead space** between "Add tag" (around x=940) and "Remove" (around x=1130) on desktop. The columns have no headers, so the reader has to guess what each one is.
- **"Remove" looks the same as "Add tag"**: same outline, same weight. A destructive action should look different and should be in a menu or ask for confirmation.
- **Template definition card duplicated**: the same 11-bot card appears in full on this page and on /template. It pushes Team and Memory far below the fold (to y≈1400 on desktop).
- **Bot rows have no actions**, but they are styled like the people rows above, so they look clickable. The "agent" and "automation" badges sit far right in an otherwise empty column.
- **Duplicate initials**: Coder and Committer are both "CO" in the same purple, and Plan reviewer "PR" clashes with Priya's "PR". Avatars do not tell them apart.
- **Phone**: the bot descriptions wrap in a narrow column about 150 px wide (for example "Plans a goal, has the plan reviewed, then runs the bots…" takes 5 lines) while the right ~40% of the card is empty, because the badge column is kept even though the badge has moved under the text. The Rename button is greyed and sits beside the input, while Archive team wraps below. The alignment is uneven.
- **Memory card**: "Kept apart from other teams" floats at the far right of the desktop row with no label, and it repeats the page subtitle.
- **Accessibility guesses**: the tag text box seems to have no visible label (it relies on the placeholder). The presence dots convey state by colour/fill only. The repeated "Remove" and "Add tag" buttons need names that include the person ("Remove Nadia"), or screen-reader users hear four identical "Remove" buttons.

#### Fixes
1. **High**: show the team's real bots in the roster (one list, People and Bots, or two tabs), with each bot's state and a way to add or remove one. Today "11 bots" is claimed but not shown, and "Researcher" (seen on Usage) is not shown at all.
2. **High**: move "Remove" into a per-row "…" menu with a confirmation that names the person. Move "Archive team" into a red "Danger zone" section with a typed confirmation.
3. **Medium**: replace the inline tag input with tag chips plus a small "+ tag" control, and say what tags do. Drop the "person" badge.
4. **Medium**: merge "Add person" and "Invite" into one "Add people" button, or give them self-explaining labels. Show "Saved" feedback after a role change, and add a one-line role explanation (a tooltip on "Team lead").
5. **Medium**: remove the duplicated Template definition card from this page and keep a one-line link "Created from the Engineering template (v1). View template".
6. **Low**: style the role select like the other controls. Give bots distinct initials or icons. Add text to the presence dots ("online"). Fix the narrow description column on the phone.

---

### /settings/team/engineering/template

#### Q1. Is it intuitive?
No. The page says what the template contains, but not what a lead can do with it:
- Is this template **already applied** to Engineering? The footer "Channels and bots are created when the template is applied" suggests not, yet the team has 6 channels and the bots run (see Usage). There is no "Applied on …" state, no "Apply" or "Update to v2" button, and nothing about whether changing the template changes the live team.
- **"engineering · v1"**: a slug and a version with no explanation. Is there a newer version? Can I go back?
- **"Open"** is the only control. It is unclear whether it opens an editor, a YAML file or a read-only view.
- **"Board" with "Open · In progress · Verify · Waiting on a person · Done"**: understandable as columns, but "Board" is not mentioned anywhere else in these settings.
- The descriptions are good plain language (for example "Reviews the code of a change and sends it back to Coder up to three times").

Team vs workspace: unclear whether templates are workspace-owned (shared by many teams) or belong to this team only.

#### Q2. How do similar products do it?
Few of the named products have a template page for a team. The nearest are:
- **Notion teamspaces / templates** (from memory): a template is something you *use* to create a page. After that the page is independent, and the UI says so.
- **Linear** (from memory): team templates (issue/project templates) are listed with Edit/Delete per item and a "New template" button. Workflow statuses are on their own "Workflow" page, where you can edit them directly.
- **Discord server templates** (fairly sure): a template is a snapshot link. The page shows "last synced" and has a "Sync template" button, which makes the link between template and live server explicit.

Discord's "sync" model is the clearest fit here: show the version that was applied, whether the live team has drifted from it, and one action to sync or update. That beats a read-only list that leaves the lead guessing.

#### Q3. UI design problems
- **Duplicate of the roster's Template card**, word for word, so the two pages compete.
- **"Open" is the only button and it sits top-right**, far from the content it acts on. It is unclear whether it is primary or secondary.
- **The "agent" / "automation" badges are pushed to about x=1150** with roughly 150 px of empty space between the description and the badge. The badges are also not aligned: "automation" is wider and sticks out to the right.
- **The Channels row is a run of plain hashtags** with no description, while /channels shows the same six channels with descriptions. Two representations of one fact.
- **The subtitle is a long run-on marketing sentence** ("Ship and run software. Dev chat, releases, …") rather than a statement of what this page does.
- **Phone**: the same narrow-description problem as the roster (descriptions wrap at about 150 px while the right side is empty). 11 bots take about 2.5 phone screens.
- **The avatars are all the same purple**, apart from the brown "SR". Colour carries nothing but the agent/automation split, which the badge already shows.

#### Fixes
1. **High**: show the template's state: "Applied to Engineering on <date>, version v1", whether the live team differs, and an explicit action ("Update team to v2", "Re-apply missing items") with a preview of what will change.
2. **Medium**: rename "Open" to what it does ("View definition", "Edit template") and say whether edits affect this team or only new teams.
3. **Medium**: make this the only place the full template is shown, and link to it from the roster.
4. **Low**: put badges next to the bot name instead of in a far-right column. Rewrite the subtitle as "The starting set of channels, board and bots this team was created from."

---

### /settings/team/engineering/channels

#### Q1. Is it intuitive?
No. This is the most confusing of the five pages.
- The subtitle says "Channel names stored in the template definition for Engineering. They become real channels when the template is applied." A lead coming to "Channels" expects the team's **real** channels, with an option to add, rename, archive or set who is in them. Instead the page shows template entries, and implies the real channels may not exist yet. The roster header says "6 channels", so they presumably do.
- There are **no controls at all**. There is no way to add a channel, change a description, make one private or archive one, and no link to where you can.
- Nothing shows per-channel facts that matter to an admin: private or public, member count, which bots are in it, last activity.

#### Q2. How do similar products do it?
- **Microsoft Teams** ("Manage team" → Channels tab, fairly sure): a table of the real channels with type (standard/private/shared), description, a "show for members" checkbox, and a "…" menu per channel. An "Add channel" button is at the top.
- **Slack** (from memory): admins manage channels in the admin "Channel management" table, with name, members, visibility, created date, and archive/rename in the row menu.
- **Discord**: channels are managed in the sidebar itself (drag to reorder, cog to edit) rather than in server settings.
- **GitHub teams** have no channels. **Linear** has none either.

Teams' and Slack's approach (a real-channel table with actions) is clearly better than a read-only list of template text.

#### Q3. UI design problems
- **Rows are mostly empty space**: each row is about 78 px tall for two short lines, and the descriptions use about 30% of a 980 px wide card. Fine for 6 items, wasteful for 30.
- **The channel name is styled weaker than its description**: "#general" is small and regular weight, about the same as the grey description. The name should be the strongest text in the row.
- **No empty, loading or error state is visible**, and nothing explains why there are no actions.
- **The large blank area under the card** on desktop (about 300 px) and on the phone is not a defect in itself, but it shows how thin the page is.
- **Phone**: works and is readable. Same weak name styling.
- **Accessibility**: it is a list of non-interactive rows, which is fine. If rows become clickable later, they will need real links.

#### Fixes
1. **High**: show the team's real channels (or both: "In the team" and "From the template", with drift marked), with Add / Rename / Archive / Visibility actions, or at least a link to where these are managed.
2. **Medium**: rewrite the subtitle so it does not suggest the channels are not real. Add columns for visibility, members and bots.
3. **Low**: make the channel name the bold, primary text and tighten the row height.

---

### /settings/team/engineering/connections

#### Q1. Is it intuitive?
Mostly. The subtitle explains the concept, and the one connection row is understandable. Issues:
- **Two "On"s**: a toggle labelled "On" at the right *and* a green "✓ On" pill in the metadata line. A reader cannot tell whether the pill is a status (enabled? healthy? last test passed?) or a duplicate of the toggle.
- **"Test"** in grey after the pill: is it a button ("Test connection"), an environment label ("test" mailbox), or a status ("Test passed")? It is styled as plain text, so I would not click it, but it might be the action I need.
- **"Change"** is vague: change the credential? The name? The mailbox address?
- **"A credential is stored. It cannot be shown again."** is good, but nothing says when it was stored or who stored it, and there is no "last used" date.
- **"(see the Capabilities tab of the bot)"** points the lead to another place with no link.
- **Which bots use this connection?** Not shown. That is the first thing you want to know before you press Remove or switch it off.
- Team vs workspace: the workspace menu also has "Connections" (under Account) and "Connected apps" (under Bots and models). Three things with nearly the same name; a first-time lead cannot tell which one to use.

#### Q2. How do similar products do it?
- **Slack** (from memory): app/integration management lists each app with who installed it, when, which channels it is in, and "Remove app". There is no on/off toggle.
- **GitHub** (fairly sure): an installed GitHub App shows the permissions granted, the repository access, "Configure" and "Suspend"/"Uninstall" (in a danger zone). For secrets, GitHub shows "Updated <date>" and only an "Update" action, never the value. That is the same idea as here, but with a timestamp.
- **Microsoft Teams** "Apps" tab on a team: a list of installed apps with a "…" → Remove.

GitHub's pattern (show what the connection can access, who uses it, when it was updated, and keep destructive actions apart) is better than an unexplained toggle plus pill.

#### Q3. UI design problems
- **Header block is cramped**: the H1 sits about 8 px from the subtitle and the dark "Add connection" button sits right under it. The other pages leave more air (Usage has about 40 px between title and text). The subtitle runs the full 980 px width, while the other pages cap it at about 700 px.
- **The primary button style differs from the other pages**: "Add connection" is dark-filled and placed top-left, while "Add person" / "Invite" on the roster are outlined and top-right inside the card. Same kind of action, two styles and two places.
- **The monospace slug "verify-test-mailbox"** next to the name is developer detail at the same visual level as the name.
- **"Remove" sits beside "Change"** with the same style and no danger cue.
- **Toggle colour**: dark green for On, which looks fine, but a toggle beside an "On" text label beside a "✓ On" pill says the same thing three times.
- **No visible empty state**: I cannot see what a team with no connections sees. It should explain what a connection gives you and offer the add button.
- **Phone**: the layout adapts well (the toggle and buttons move to their own line). The subtitle is 5 lines before the button.
- **Accessibility guesses**: the toggle needs an accessible name such as "Verify test mailbox enabled", not just "On". The "✓" in the pill should not be the only cue.

#### Fixes
1. **High**: show which bots use each connection and warn before Remove or switch-off ("3 bots use this; they will lose these tools"). Confirm Remove.
2. **Medium**: decide what the green pill means and label it ("Last test passed 2 h ago"). Make "Test" a real button ("Test connection"). Rename "Change" to "Replace credential" (or "Edit").
3. **Medium**: name the three connection-like pages so they cannot be mixed up, and say on this page that these connections belong to this team only.
4. **Low**: add "Stored by Omar on 3 Dec · last used today". Move the slug to a secondary line. Link "Capabilities tab of the bot". Match the spacing and button placement of the other pages.

---

### /settings/team/engineering/usage

#### Q1. Is it intuitive?
Mostly yes. This is the strongest of the five pages: period chips, summary cards, charts, a per-bot table. Problems a lead would hit:
- **The numbers contradict each other**:
  - The Answers card says 15, and the Bots table gives Brain 15 answers, yet the **Brain quality** card says "No answers in this range."
  - "Approvals asked 213 · 208 approved, 0 denied": 5 are unaccounted for (still waiting?), and nothing says so.
  - "Model spend … 52 calls" next to "Tool calls 3,002" and "Bot runs 392": three different "calls/runs" with no definitions. 392 runs but only 52 model calls is surprising and needs a word of explanation (runs without a model call?).
  - The Bots table lists **Researcher**, which appears nowhere on the roster or template.
- **"Answers 14 for one person, 1 for everyone"** is cryptic: is "for one person" a private answer?
- **"wait 16 min"**: median, average or total wait?
- **The red bar segments** in "Bot runs per day" are failures, but there is no legend.
- **"Money is shown to workspace admins only"** is useful. Say instead what a team lead sees, since the lead is the main user of team settings.
- **"Brain quality"** has a paragraph about sources being held back, but it does not say what "quality" is measured by.

#### Q2. How do similar products do it?
None of the named collaboration products has a close equivalent. The nearest are:
- **Slack analytics** (from memory): workspace and channel analytics with a date-range picker, summary numbers and a sortable member table, plus CSV export.
- **GitHub** Actions usage / billing (fairly sure): usage per repository and workflow with minutes and cost, plus a downloadable report.
- **The OpenAI / Anthropic console usage pages** (outside the named list, from memory) are the closest match for spend per model per day: stacked bars by model, and hover tooltips for exact daily values.

Compared with them, this page lacks hover values on the bars, a sortable table, CSV export and a chart legend. Its plain-language privacy note ("Only counts are kept") is better than most.

#### Q3. UI design problems
- **Summary cards wrap awkwardly**: "14 for one person, 1 / for everyone", "208 approved, 0 / denied · wait 16 min", "52 calls · 3,629,780 / tokens". The cards are too narrow for their secondary line, and each card has a different height of content. Shorter secondary text or tabular sub-rows would fix it.
- **Mixed type hierarchy in the cards**: the big number is light, the label ("Bot runs") is small bold, and the sub-line is regular and larger than the label. The label reads as the least important text but is the key to the number.
- **The charts have only two y-axis ticks** (0 and max), no gridlines between them and no hover values. A single $11.14 day flattens all other days to invisible slivers. Consider a log scale, a "spikes" annotation, or a table toggle. The x-axis shows only the first and last dates, with "busiest day: 108" centred where a date label would be, which reads as an axis label.
- **Chart footer text** ("16 Nov", "15 Dec") is larger than the card titles. The hierarchy is inverted.
- **Bots table**: the columns spread across 950 px with big gaps. The numbers are left-aligned (they should be right-aligned, with tabular figures, so magnitudes compare). "7 (4.9 %)" has a space before %, and "0 (0 %)" is noise. The table is not visibly sortable. Every bot name is an underlined blue link, a different link style from anything else in Settings.
- **Spend by model**: three columns on a 950 px table, mostly empty. "Model alias" is jargon for a lead.
- **Date formats are mixed**: the charts use "16 Nov", while the footer uses "12/15/2026, 1:25:36 PM" (US format, with seconds). Pick one locale-aware format.
- **The "Numbers as of … Refresh" footer** is at the very bottom. Freshness and Refresh belong next to the period chips at the top.
- **The period chips are small** (about 24 px tall). They are below a comfortable touch target on the phone. The selected chip is shown only by a pale blue fill.
- **Phone**: the five summary cards become a 2-2-1 grid with an orphan card. The Bots table becomes a stack of key-value blocks, 11 × 6 lines (about 2 full screens), which is hard to compare. Consider showing only Bot / Runs / Spent on the phone, with a tap to expand.
- **Colour**: the failure red on dark blue is small, and many people cannot tell it apart. Add a legend and a pattern or separate series.

#### Fixes
1. **High**: fix the contradictory figures (Brain quality "No answers" vs 15 answers; 213 approvals vs 208+0; Researcher not in the roster). Wrong-looking numbers make people distrust the whole page.
2. **Medium**: define the terms (runs, tool calls, model calls, answers, wait) with short help text or tooltips. Add a chart legend for failed runs.
3. **Medium**: add hover or focus values to the bars, right-align the numbers, and make the Bots table sortable. Add a CSV export.
4. **Medium**: fix the card text wrapping and hierarchy (make the label bigger than the sub-line). Fix the orphan card on the phone.
5. **Low**: use one date format, move "as of / Refresh" to the top, and make the period chips larger.

---

### Inconsistencies across these screens
1. **The Template definition card appears in full on both Roster and Template.** The channel list appears three ways: as hashtags on Roster, as hashtags on Template, and with descriptions on Channels.
2. **"Template not yet applied" wording vs a live team**: Roster ("Channels and bots are created when the template is applied"), Template (same) and Channels ("They become real channels when the template is applied") all suggest nothing exists, while Roster's header ("11 bots, 6 channels") and Usage (392 bot runs) show a running team.
3. **Bot lists disagree**: Roster/Template list 11 bots and Usage lists a 12th (Researcher). Usage lacks Standup relay, which may simply have had no runs, but nothing says so.
4. **Add-button style and placement**: Roster has outlined "Add person"/"Invite" top-right inside the card, while Connections has a dark-filled "Add connection" top-left above the card.
5. **Destructive actions look the same as ordinary ones everywhere**: "Remove" (people), "Remove" (connection) and "Archive team" all use the plain outlined style.
6. **Page header spacing differs**: Connections squeezes title, subtitle and button together, while Usage and Template leave generous gaps. The subtitle width also varies (about 700 px on Template, Channels and Usage, full width on Connections).
7. **Status shown three ways**: a presence dot (roster), a toggle plus "On" text plus a "✓ On" pill (connections), and "agent"/"automation" pills (template). The pills differ in colour and meaning.
8. **Link styling**: blue underlined bot names on Usage only. Bots are not links on Roster or Template, so you can open a bot from Usage but not from the team's own roster.
9. **Page title naming**: "Engineering" (roster) vs "Team usage" vs "Template"/"Channels"/"Connections". Only one page says it is about the team.
10. **Form controls**: the native unstyled select on Roster vs the custom-styled toggle and chips elsewhere.

---


---

## What was fixed (P56-01, 2026-12-15)
Every High and Medium item above was fixed in two rounds and is live. Round 1: eight workers, one per group of screens (People, LLM and runners, Apps and import, Operations, Data protection and HTTPS, Audit/Health/Setup, Usage, Team), on shared parts: one confirmation dialog, one status badge, one danger zone, one date format, one disabled-button and select style. Round 2: five independent reviewers looked at pictures of the deployed pages at 1440 px and 390 px against the fix lists above; their findings were fixed (the Audit list on a phone, the LLM alias table at 1440 px, the Team Channels page with 78 archived channels, the Operations unit fields, Setup order and names, and more).

**Checked:** typecheck, eslint, CSS, copy and contrast lint; 3,505 web tests; the server tests of every package that changed; the Playwright specs of these screens; all 26 screens load at 1440 px without errors and none scrolls sideways at 390 px; the dialogs (add provider with redirect URL and Copy, two-factor confirm, remove and edit provider, Run now, new updater key, closing the pod network, the audit chips, Invite) were opened on the live site with writes blocked.

**Not built (a bigger feature or an owner decision):** workspace logo upload; a runner busy/idle heartbeat; a team Test connection, Update team to template and a bot-removal route; job counts; backup download and one-click restore (only the restore commands are shown); Connected apps Turn off or Ask to sign in again (Disconnect everyone is a loop over the existing per-person route); audit IP and client (the audit rules forbid storing them); a failed-jobs list; merging Brain and Memory sharing; per-app chat logos.

**Owner decisions it raises:** failed jobs now go after the one job-retention number (default 7 days, not the old 30); a team's allowed-hosts limit does not cover a bot's own tool calls; the Usage sign-in number counts every sign-in through the form, scripts and tests included.
