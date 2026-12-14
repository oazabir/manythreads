import { describe, expect, it } from 'vitest';
import { bareMessageLinkAt, parseMessageLink, relativizeMessageLinks, toPlainText } from '../../src/markup/index.ts';
import { repairBotMarkdown } from '../../src/text/paths.ts';

const CH = '01a24b43-424c-7532-963a-6a2069aa0b36';
const MSG = '01a2755d-7a70-7df2-861c-4ec84205cf8f';
const ROOT = '01a2755d-584e-7099-a288-960e5a76c780';
const SITE = 'https://team.example.com';
const open = `/open?channel=${CH}&message=${MSG}`;

describe('parseMessageLink', () => {
  it('reads what "Copy link" gives, for a message, a reply and a thread', () => {
    expect(parseMessageLink(open)).toEqual({ messageId: MSG, threadRootId: null, wholeThread: false });
    expect(parseMessageLink(`${open}&root=${ROOT}`)).toEqual({ messageId: MSG, threadRootId: ROOT, wholeThread: false });
    expect(parseMessageLink(`/open?channel=${CH}&message=${ROOT}&root=${ROOT}`)).toEqual({ messageId: ROOT, threadRootId: ROOT, wholeThread: true });
  });
  it('reads the address bar of a conversation', () => {
    expect(parseMessageLink(`/t/engineering/c/dev?message=${MSG}`)?.messageId).toBe(MSG);
    expect(parseMessageLink(`/t/engineering/c/dev?panel=thread%3A${ROOT}`)).toEqual({ messageId: ROOT, threadRootId: ROOT, wholeThread: true });
    expect(parseMessageLink(`/t/engineering/chat/${CH}?thread=${ROOT}&message=${MSG}`)).toEqual({ messageId: MSG, threadRootId: ROOT, wholeThread: false });
    expect(parseMessageLink(`/t/engineering/chat?meeting=${CH}&message=${MSG}`)?.messageId).toBe(MSG);
  });
  it('is null for anything else', () => {
    for (const href of ['/t/engineering/c/dev', '/open?channel=x', `/admin?message=${MSG}`, `//evil.example/open?message=${MSG}`, `${SITE}${open}`, '/open?message=nope']) expect(parseMessageLink(href)).toBeNull();
  });
});

describe('relativizeMessageLinks', () => {
  it('takes the site off a link to a message, keeping the words around it', () => {
    expect(relativizeMessageLinks(`see ${SITE}${open}.`, SITE)).toBe(`see ${open}.`);
    expect(relativizeMessageLinks(`[the decision](${SITE}${open})`, `${SITE}/`)).toBe(`[the decision](${open})`);
    expect(relativizeMessageLinks(`${SITE}/t/eng/c/dev?message=${MSG}`, SITE)).toBe(`/t/eng/c/dev?message=${MSG}`);
  });
  it('leaves other sites, other pages and code as written', () => {
    for (const body of [`https://other.example${open}`, `${SITE}/admin`, `${SITE}.evil.example${open}`, `\`${SITE}${open}\``, `\`\`\`\n${SITE}${open}\n\`\`\``]) {
      expect(relativizeMessageLinks(body, SITE)).toBe(body);
    }
  });
});

describe('a relative message link in text', () => {
  it('is found bare, without the full stop after it', () => {
    expect(bareMessageLinkAt(`${open}. Thanks`)?.href).toBe(open);
    expect(bareMessageLinkAt('/open the door')).toBeNull();
  });
  it('is not taken for a file path by the repair of a bot’s text, and reads as words in a preview', () => {
    const body = `Look at /t/engineering/c/dev?message=${MSG} and ${open}`;
    expect(repairBotMarkdown(body).text).toBe(body);
    expect(toPlainText(`look: ${open}, please`)).toBe('look: (message link), please');
  });
});
