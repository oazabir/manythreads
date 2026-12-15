import { isApiError } from '../../api/client';
import type { BridgeAccount, BridgeProvider, BridgeStatus } from '@manythreads/shared';
import type { StatusTone } from '../../components/StatusBadge';

/** The plain words of the chat-app pages, kept apart from the markup so they can be read, tested and changed in one place. */

export const PROVIDER_LABEL: Record<BridgeProvider, string> = {
  telegram: 'Telegram',
  whatsapp: 'WhatsApp',
  slack: 'Slack',
  teams: 'Microsoft Teams',
};

/** The services a page lists, in order. A service that is not built yet would go in LATER_PROVIDERS and be shown as coming later; none is waiting now. */
export const BUILT_PROVIDERS: readonly BridgeProvider[] = ['telegram', 'whatsapp', 'slack', 'teams'];
export const LATER_PROVIDERS: readonly BridgeProvider[] = [];

export const isBuilt = (p: BridgeProvider): boolean => BUILT_PROVIDERS.includes(p);

export const STATUS_WORDS: Record<BridgeStatus, string> = { off: 'Off', on: 'On', attention: 'Needs attention' };

/** The colour of the status mark: on is green, needs attention is amber, off is grey. */
export const STATUS_TONE: Record<BridgeStatus, StatusTone> = { off: 'off', on: 'ok', attention: 'warn' };

export const whatItDoes = (p: BridgeProvider): string =>
  p === 'telegram'
    ? 'People link their Telegram account to talk to a bot from their phone, and a public channel can be joined to a Telegram group. Only linked people are heard.'
    : p === 'whatsapp'
      ? 'People link their WhatsApp number to talk to a bot from their phone. WhatsApp only lets the bot answer within 24 hours of the person’s last message; a later answer waits until they write again.'
      : p === 'slack'
        ? 'People link their Slack account to talk to a bot by direct message, and a public channel can be joined to a Slack channel. Only linked people are heard.'
        : 'People link their Teams account to talk to a bot in a private chat, and a public channel can be joined to a Teams channel. Only linked people are heard.';

/** What the admin does in the chat service's own console, per service: the address to paste and what to turn on. Undefined for a service that needs nothing pasted. */
export const consoleSteps = (p: BridgeProvider): { label: string; note: string } | null =>
  p === 'whatsapp'
    ? { label: 'Address to give Meta', note: 'Paste it as the webhook address in the Meta console, with the verify word you chose above, and subscribe to messages.' }
    : p === 'slack'
      ? { label: 'Address to give Slack', note: 'Paste it as the Request URL under Event Subscriptions in your Slack app, then subscribe to message events for public channels and direct messages (message.channels, message.im). Slack checks the address as soon as you paste it, so turn the app on here first.' }
      : p === 'teams'
        ? { label: 'Address to give Azure', note: 'Paste it as the messaging endpoint of your Azure bot, and add the Microsoft Teams channel to the bot. Then add the bot to a team or chat in Teams.' }
        : null;

/** The one credential label that differs: what the main secret is called in the chat service. */
export const tokenLabel = (p: BridgeProvider): string => (p === 'whatsapp' ? 'Access token' : p === 'teams' ? 'Client secret' : 'Bot token');

/** The id asked for when the app is first set up, if any. */
export const appIdLabel = (p: BridgeProvider): { label: string; hint: string; numeric: boolean } | null =>
  p === 'whatsapp'
    ? { label: 'Phone number id', hint: 'From the WhatsApp section of your Meta app. It is a long number, not the phone number itself.', numeric: true }
    : p === 'teams'
      ? { label: 'Application (client) id', hint: 'The long id with dashes that Azure shows for your bot.', numeric: false }
      : null;

/** The server's own sentence when it has one, else the fallback. */
export const failureWords = (e: unknown, fallback: string): string => (isApiError(e) ? e.message : e instanceof Error && e.message ? e.message : fallback);

/** `/settings/workspace/chat-apps` callback address, as the admin pastes it into the chat service's console. */
export const callbackUrl = (path: string, origin: string = typeof window === 'undefined' ? '' : window.location.origin): string => `${origin}${path}`;

/** What a chat service calls the place a channel is joined to: a Telegram group, a Slack or Teams channel. */
export const chatPlace = (p: BridgeProvider): string => (p === 'telegram' ? 'group' : 'channel');

/** The link a link code offers to open the chat app, only when it is a web address (https); anything else is not drawn. */
export function openableLink(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' ? u.href : null;
  } catch {
    return null;
  }
}

/** True once a code's time has gone (an unreadable time counts as gone, so nothing keeps asking for it). */
export function codeExpired(expiresAt: string, now: number = Date.now()): boolean {
  const at = Date.parse(expiresAt);
  return Number.isNaN(at) || at <= now;
}

// ---- the admin page: what each channel needs, what Set up asks next, and what is still missing ----

/**
 * Per channel: what the admin must have in hand before starting (there is no outside link: the steps are written out here), and the three steps the page walks through.
 * Step 1 is always the Set up button of the card.
 */
export const SETUP_PLAN: Record<BridgeProvider, { need: readonly string[]; steps: readonly string[] }> = {
  telegram: {
    need: ['A Telegram bot. Make one by sending /newbot to BotFather in Telegram.', 'The bot token that BotFather gives you.'],
    steps: ['Set up: paste the bot token and choose the name people see.', 'Nothing to copy into Telegram: manythreads tells it where to send messages.', 'Turn the app on.'],
  },
  whatsapp: {
    need: ['A Meta app with WhatsApp added to it, and a phone number in it.', 'From that app: the phone number id, the access token and the app secret.', 'A verify word of your own. Any word will do.'],
    steps: ['Set up: enter the phone number id, the access token, the app secret, your verify word and a name.', 'Copy the address shown into Meta as the webhook address.', 'Turn the app on.'],
  },
  slack: {
    need: ['A Slack app made for your Slack workspace.', 'From that app: the bot token (it starts with xoxb-) and the signing secret.'],
    steps: ['Set up: paste the bot token and the signing secret, and choose a name.', 'Turn the app on. Slack checks the address as soon as you paste it, so the app has to be on first.', 'Paste the address shown into Event Subscriptions in your Slack app.'],
  },
  teams: {
    need: ['An Azure bot with the Microsoft Teams channel added.', 'From that bot: the application (client) id and a client secret.'],
    steps: ['Set up: enter the application id, the client secret and a name.', 'Paste the address shown as the messaging endpoint of your Azure bot.', 'Turn the app on.'],
  },
};

type SecretName = 'bot_token' | 'app_secret' | 'inbound_secret' | 'signing_secret';

/** The secrets a channel needs before it can be turned on, as the server checks them, with the words the page uses for each. */
export const REQUIRED_SECRETS: Record<BridgeProvider, ReadonlyArray<{ name: SecretName; label: string }>> = {
  telegram: [{ name: 'bot_token', label: 'Bot token' }],
  whatsapp: [{ name: 'bot_token', label: 'Access token' }, { name: 'app_secret', label: 'App secret' }, { name: 'inbound_secret', label: 'Verify word' }],
  slack: [{ name: 'bot_token', label: 'Bot token' }, { name: 'signing_secret', label: 'Signing secret' }],
  teams: [{ name: 'bot_token', label: 'Client secret' }],
};

/** The credentials still to be pasted before the app can be turned on (the names people see, in the order of the form). */
export const missingSecrets = (p: BridgeProvider, secretsSet: readonly string[]): string[] => REQUIRED_SECRETS[p].filter((s) => !secretsSet.includes(s.name)).map((s) => s.label);

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The secret fields of the first Set up form, in order, with the key the server takes them under and a hint of where to find each. The name comes after them. */
export type SetUpSecret = { key: 'botToken' | 'appSecret' | 'signingSecret' | 'inboundSecret'; label: string; hint: string };
export const SETUP_SECRETS: Record<BridgeProvider, readonly SetUpSecret[]> = {
  telegram: [{ key: 'botToken', label: 'Bot token', hint: 'From BotFather, it looks like 123456789:ABC…' }],
  whatsapp: [
    { key: 'botToken', label: 'Access token', hint: 'From the WhatsApp section of your Meta app.' },
    { key: 'appSecret', label: 'App secret', hint: 'Under App settings, Basic, in your Meta app.' },
    { key: 'inboundSecret', label: 'Verify word', hint: 'Any word you choose; you type the same one in the Meta console.' },
  ],
  slack: [
    { key: 'botToken', label: 'Bot token', hint: 'Under OAuth & Permissions in your Slack app; it starts with xoxb-.' },
    { key: 'signingSecret', label: 'Signing secret', hint: 'Under Basic Information in your Slack app.' },
  ],
  teams: [{ key: 'botToken', label: 'Client secret', hint: 'The secret value of your Azure bot’s app registration.' }],
};

/** The shortest secret the server takes. */
export const SECRET_MIN = 8;

/**
 * Why the Set up button is off, as a sentence that names the first field that is missing or wrong; null when everything is filled. Every channel asks for its id (WhatsApp, Teams), its
 * credentials and then a name; the name is last, so it is named last.
 */
export function setUpBlocker(p: BridgeProvider, name: string, id: string, secrets: Readonly<Record<string, string>> = {}): string | null {
  const need = appIdLabel(p);
  if (need && id.trim() === '') return `Enter the ${need.label} to continue.`;
  if (p === 'teams' && !GUID.test(id.trim())) return 'The application (client) id is a long id with dashes, like the one Azure shows.';
  for (const f of SETUP_SECRETS[p]) {
    const v = secrets[f.key] ?? '';
    if (v === '') return `Enter the ${f.label} to continue.`;
    if (v.length < SECRET_MIN) return `The ${f.label} must be at least ${SECRET_MIN} characters.`;
  }
  if (name.trim() === '') return 'Enter a name to continue.';
  return null;
}

/** "Access token", "Access token and App secret", "Access token, App secret and Verify word". */
export function listWords(items: readonly string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/** The app to open first: one with a problem, else the first that is not set up yet, else none. Only one is open at a time. */
export function firstToOpen(accounts: readonly Pick<BridgeAccount, 'provider' | 'status' | 'lastError'>[]): BridgeProvider | null {
  const bad = BUILT_PROVIDERS.find((p) => {
    const a = accounts.find((x) => x.provider === p);
    return a !== undefined && (a.status === 'attention' || a.lastError !== null);
  });
  if (bad) return bad;
  return BUILT_PROVIDERS.find((p) => !accounts.some((a) => a.provider === p)) ?? null;
}
