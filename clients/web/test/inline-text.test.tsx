import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { InlineText } from '../src/channels/MessageMarkdown';
import { splitMessageRefs } from '../src/channels/MessageRef';

const draw = (text: string, links = true): string => renderToStaticMarkup(<MemoryRouter><InlineText text={text} links={links} /></MemoryRouter>);

describe('a to-do item draws its links and code (P42-05)', () => {
  it('draws a link as a link and code as code, not as the characters', () => {
    const html = draw('Update the [Bot Board](/t/engineering/boards?board=1a2b) with `pnpm build`');
    expect(html).toMatch(/<a href="\/t\/engineering\/boards\?board=1a2b"[^>]*>Bot Board<\/a>/);
    expect(html).toContain('<code>pnpm build</code>');
    expect(html).not.toContain('](');
    expect(html).not.toContain('`');
  });

  it('leaves a link as its words inside a link of its own, so two links are never nested', () => {
    const html = draw('See [the board](/t/engineering/boards) now', false);
    expect(html).not.toContain('<a');
    expect(html).toContain('the board');
  });

  it('is one line: no heading, list or block comes out of it', () => {
    const html = draw('# Not a heading\n- not a list');
    expect(html).not.toContain('<h1');
    expect(html).not.toContain('<ul');
  });
});

describe('a bot that names a message by its id (P42-05)', () => {
  const id = '01a20ea4-c3e5-4d5f-9a64-0f2f5c2a7b11';
  it('cuts the text at "message <id>" and keeps the words around it', () => {
    expect(splitMessageRefs(`Sources: message ${id} and more`)).toEqual([{ text: 'Sources: ' }, { messageId: id }, { text: ' and more' }]);
    expect(splitMessageRefs(`message ${id}`)).toEqual([{ messageId: id }]);
  });
  it('reads an id in backticks and in capitals the same way', () => {
    expect(splitMessageRefs(`message \`${id.toUpperCase()}\``)).toEqual([{ messageId: id }]);
  });
  it('leaves text without an id, and an id without the word before it, alone', () => {
    expect(splitMessageRefs('a message about lunch')).toEqual([{ text: 'a message about lunch' }]);
    expect(splitMessageRefs(`the id is ${id}`)).toEqual([{ text: `the id is ${id}` }]);
  });
});
