import type { PluginTx } from '@manythreads/sdk';
import { parseMessageLink, relativizeMessageLinks } from '@manythreads/shared';
import { z } from 'zod';
import { forbidden, invalid, notFound } from './http.ts';
import { MESSAGE_COLUMNS, type MessageRow } from './rows.ts';
import { attachmentsFor, authorsFor, forwardsFor } from './service.ts';

/*
 * `messages.read` (owner request, 2026-12-14): a bot reads the message, or the thread, a pasted link points at. The call runs as the person who
 * asked (the bot itself when nobody did), so row level security decides what is found. `teamId` is filled in by the gateway in a team context and
 * narrows that further: a run asked in a team channel reads that team's messages and no direct message.
 */

export const ReadMessageInput = z
  .strictObject({
    link: z.string().min(1).max(2_048).optional(),
    messageId: z.uuid().optional(),
    thread: z.boolean().optional(),
    teamId: z.uuid().optional(),
  })
  .refine((v) => v.link !== undefined || v.messageId !== undefined, { message: 'Give the link, or the message id' });

const TEXT_PER_MESSAGE = 8_000;
const TEXT_IN_ALL = 40_000;
const REPLIES_LOOKED_AT = 200;

type Place = { channel_id: string; thread_root_id: string | null; name: string; kind: string; team_id: string | null; private: boolean };

export interface ReadLine {
  id: string;
  author: string;
  authorKind: string;
  at: string;
  text: string;
  edited?: true;
  files?: Array<{ id: string; name: string }>;
  forwarded?: { author: string; text: string };
}

/** The lines of a set of rows, as the caller sees them: names, files (never a recording) and what a forwarding message quotes. */
async function linesOf(tx: PluginTx, rows: readonly MessageRow[]): Promise<ReadLine[]> {
  const authors = await authorsFor(tx, rows.map((r) => r.id));
  const files = await attachmentsFor(tx, rows);
  const forwards = await forwardsFor(tx, rows);
  return rows.map((r) => {
    const author = authors.get(r.author_id);
    const cards = (files.get(r.id) ?? []).filter((f) => !f.mime.startsWith('audio/'));
    const quote = forwards.get(r.id);
    return {
      id: r.id,
      author: author?.displayName ?? 'Unknown',
      authorKind: author?.kind ?? 'person',
      at: r.created_at.toISOString(),
      text: r.body.length > TEXT_PER_MESSAGE ? `${r.body.slice(0, TEXT_PER_MESSAGE)}… (cut)` : r.body,
      ...(r.edited_at ? { edited: true as const } : {}),
      ...(cards.length > 0 ? { files: cards.map((f) => ({ id: f.id, name: f.name })) } : {}),
      ...(quote?.state === 'visible' ? { forwarded: { author: quote.author?.displayName ?? 'Unknown', text: quote.excerpt } } : {}),
    };
  });
}

export async function readLinkedMessage(tx: PluginTx, raw: Record<string, unknown>, siteUrl: string) {
  const input = ReadMessageInput.parse(raw);
  let messageId = input.messageId;
  let wholeThread = false;
  if (input.link !== undefined) {
    const link = parseMessageLink(relativizeMessageLinks(input.link.trim(), siteUrl));
    if (!link) throw invalid('link: not a link to a message or a thread of this site');
    messageId = link.messageId;
    wholeThread = link.wholeThread;
  }
  const place = (
    await tx.query<Place>(
      `SELECT m.channel_id, m.thread_root_id, c.name, c.kind, c.team_id, c.private
         FROM app.messages m JOIN app.channels c ON c.id = m.channel_id
        WHERE m.id = $1 AND m.deleted_at IS NULL`,
      [messageId],
    )
  ).rows[0];
  if (!place) throw notFound('No message you can read at that link: it was deleted, or the person you work for cannot see it');
  if (input.teamId !== undefined && place.team_id !== input.teamId) {
    throw forbidden('That message is outside what this conversation may read (another team, or a direct message). Ask the person to paste its text, or to ask you in a direct message.');
  }
  const rootId = place.thread_root_id ?? (messageId as string);
  const one = (await tx.query<MessageRow>(`SELECT ${MESSAGE_COLUMNS} FROM app.messages m WHERE m.id = $1`, [messageId])).rows;
  const [message] = await linesOf(tx, one);
  const answer = {
    ok: true as const,
    link: `/open?channel=${place.channel_id}&message=${String(messageId)}${place.thread_root_id ? `&root=${place.thread_root_id}` : ''}`,
    channel: { id: place.channel_id, name: place.kind === 'channel' ? place.name : null, kind: place.kind, private: place.private },
    message: message!,
    threadRootId: rootId,
  };
  const count = (await tx.query<{ n: number }>('SELECT count(*)::int AS n FROM app.messages WHERE thread_root_id = $1 AND deleted_at IS NULL', [rootId])).rows[0]?.n ?? 0;
  if (!(input.thread ?? wholeThread)) return { ...answer, replyCount: count };
  const root = (await tx.query<MessageRow>(`SELECT ${MESSAGE_COLUMNS} FROM app.messages m WHERE m.id = $1 AND m.deleted_at IS NULL`, [rootId])).rows;
  const newest = (
    await tx.query<MessageRow>(
      `SELECT ${MESSAGE_COLUMNS} FROM app.messages m WHERE m.thread_root_id = $1 AND m.deleted_at IS NULL ORDER BY m.created_at DESC, m.id DESC LIMIT ${REPLIES_LOOKED_AT}`,
      [rootId],
    )
  ).rows;
  const lines = await linesOf(tx, [...root, ...newest]);
  // the first message and the linked one always; then the newest replies, as many as fit
  const kept = new Set<string>();
  let room = TEXT_IN_ALL;
  const keep = (l: ReadLine | undefined, must: boolean): void => {
    if (!l || kept.has(l.id) || (!must && l.text.length > room)) return;
    kept.add(l.id);
    room -= l.text.length;
  };
  keep(lines.find((l) => l.id === rootId), true);
  keep(message, true);
  for (const l of lines) keep(l, false);
  const messages = lines.filter((l) => kept.has(l.id)).sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));
  return { ...answer, replyCount: count, thread: { rootMessageId: rootId, messages, omitted: Math.max(0, count + root.length - messages.length) } };
}
