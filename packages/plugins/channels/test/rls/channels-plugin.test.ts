import { createAppPool, createSystemPool, withActor, withSystem, type Tx } from '@manythreads/kernel';
import {
  channelsMigrationSource,
  createPersonas,
  createTestDatabase,
  dropTestDatabase,
  explainRlsViolations,
  findPerRowPolicyCalls,
  personaActor,
  personas,
  teamsMigrationSource,
  testKernelMigrationSource,
  TEAM_IDS,
  type Persona,
  type TestDatabase,
  testClient,
} from '@manythreads/test-utils';
import { randomUUID as randomUuid } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const { omar, nadia, rafi, sameera, tariq, priya, lena } = personas;
const ALL = [omar, nadia, rafi, sameera, tariq, priya, lena] as const;
const TABLES = ['channel_groups', 'channels', 'channel_members', 'messages', 'message_reactions', 'message_mentions', 'threads', 'thread_follows', 'message_versions', 'channel_template_syncs', 'presence', 'typing', 'channel_stars', 'sidebar_prefs', 'scheduled_messages', 'custom_emoji', 'message_drafts', 'message_pins', 'message_acks', 'message_nudges'];

let db: TestDatabase;
let appPool: pg.Pool;
let sysPool: pg.Pool;
const as = <T>(p: Persona, fn: (tx: Tx) => Promise<T>): Promise<T> => withActor(personaActor(p), fn, { pool: appPool });
const sys = <T>(fn: (tx: Tx) => Promise<T>): Promise<T> => withSystem(fn, { pool: sysPool, workspaceId: omar.workspaceId });
const q = async <T extends Record<string, unknown>>(p: Persona, text: string, values: unknown[] = []): Promise<T[]> =>
  as(p, async (tx) => (await tx.query<T>(text, values)).rows);
const code = (promise: Promise<unknown>): Promise<string | undefined> => promise.then(() => undefined, (e: { code?: string }) => e.code);

const ch: Record<string, string> = {};
const msg: Record<string, string> = {};

async function channel(name: string, team: string | null, opts: { kind?: string; private?: boolean; dmKey?: string; archived?: boolean } = {}): Promise<string> {
  return sys(async (tx) => {
    const r = await tx.query<{ id: string }>(
      `INSERT INTO app.channels (workspace_id, team_id, name, kind, private, dm_key, archived_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [omar.workspaceId, team, opts.kind === 'dm' ? '' : name, opts.kind ?? 'channel', opts.private ?? opts.kind === 'dm', opts.dmKey ?? null, opts.archived ? new Date() : null],
    );
    return r.rows[0]!.id;
  });
}
const member = (channelId: string, p: Persona): Promise<unknown> =>
  sys((tx) => tx.query('INSERT INTO app.channel_members (channel_id, person_id) VALUES ($1, $2)', [channelId, p.personId]));
const grant = (channelId: string, p: Persona, permission: string): Promise<unknown> =>
  sys((tx) =>
    tx.query(
      `INSERT INTO app.acl_entries (workspace_id, resource_type, resource_id, subject_type, subject_id, permission)
       VALUES ($1, 'channel', $2, 'person', $3, $4)`,
      [omar.workspaceId, channelId, p.personId, permission],
    ),
  );
const visible = async (p: Persona, permission = 'read'): Promise<string[]> => {
  const r = await q<{ ids: string[] }>(p, 'SELECT app.visible_channel_ids($1) AS ids', [permission]);
  return r[0]!.ids;
};
const names = async (p: Persona): Promise<string[]> => (await q<{ name: string }>(p, "SELECT name FROM app.channels WHERE kind = 'channel' ORDER BY name")).map((r) => r.name);

beforeAll(async () => {
  db = await createTestDatabase({ sources: [testKernelMigrationSource, teamsMigrationSource, channelsMigrationSource] });
  await createPersonas(db);
  appPool = createAppPool(db.appUrl, 4);
  sysPool = createSystemPool(db.systemUrl, 2);
  const eng = TEAM_IDS.Engineering;
  const mkt = TEAM_IDS.Marketing;
  const sup = TEAM_IDS['Customer support'];
  ch['eng-general'] = await channel('eng-general', eng);
  ch['eng-releases'] = await channel('eng-releases', eng);
  ch['eng-leads'] = await channel('eng-leads', eng, { private: true });
  ch['eng-old'] = await channel('eng-old', eng, { archived: true });
  ch['mkt-general'] = await channel('mkt-general', mkt);
  ch['mkt-secret'] = await channel('mkt-secret', mkt, { private: true });
  ch['sup-general'] = await channel('sup-general', sup);
  ch['dm-nr'] = await channel('', null, { kind: 'dm', dmKey: `${nadia.personId}:${rafi.personId}` });
  await member(ch['eng-leads']!, omar);
  await member(ch['eng-leads']!, rafi);
  await member(ch['mkt-secret']!, tariq);
  await member(ch['dm-nr']!, nadia);
  await member(ch['dm-nr']!, rafi);
  await grant(ch['eng-releases']!, lena, 'read');
  const mk = async (key: string, channelId: string, author: Persona, body: string): Promise<void> => {
    msg[key] = await sys(async (tx) => (await tx.query<{ id: string }>(
      `INSERT INTO app.messages (workspace_id, channel_id, author_id, body, body_plain) VALUES ($1, $2, $3, $4, $4) RETURNING id`,
      [omar.workspaceId, channelId, author.actorId, body],
    )).rows[0]!.id);
  };
  await mk('general', ch['eng-general']!, nadia, 'hello engineering');
  await mk('releases', ch['eng-releases']!, nadia, 'v1 shipped');
  await mk('leads', ch['eng-leads']!, omar, 'leads only');
  await mk('dm', ch['dm-nr']!, nadia, 'private chat');
  await mk('secret', ch['mkt-secret']!, tariq, 'campaign secret');
  await mk('old', ch['eng-old']!, nadia, 'archived talk');
}, 120_000);
afterAll(async () => {
  await appPool?.end();
  await sysPool?.end();
  if (db) await dropTestDatabase(db);
});

describe('the channels tables pass the RLS harness', () => {
  it('RLS is enabled and forced, with a policy and an rls comment, on every table', async () => {
    const admin = testClient({ connectionString: db.ownerUrl });
    await admin.connect();
    try {
      expect(await explainRlsViolations(admin)).toEqual([]);
      for (const table of TABLES) expect(await findPerRowPolicyCalls(admin, table), `${table} calls app.can per row`).toEqual([]);
    } finally {
      await admin.end();
    }
  });
});

describe('who sees which channel (app.visible_channel_ids)', () => {
  it('a member sees the public channels of their teams; a private one only as a member; a DM only as a participant', async () => {
    expect(await names(nadia)).toEqual(['eng-general', 'eng-old', 'eng-releases']);
    expect(await names(rafi)).toEqual(['eng-general', 'eng-leads', 'eng-old', 'eng-releases']);
    expect(await names(omar)).toEqual(['eng-general', 'eng-leads', 'eng-old', 'eng-releases', 'mkt-general', 'sup-general']);
    expect(await names(tariq)).toEqual(['mkt-general', 'mkt-secret']);
    expect(await names(sameera)).toEqual(['sup-general']);
    expect(await names(priya)).toEqual(['eng-general', 'eng-old', 'eng-releases', 'mkt-general']);
  });

  it('Sameera cannot see any Engineering channel, message or reaction; Priya cannot see the private channel nor the DM', async () => {
    for (const key of ['general', 'releases', 'leads', 'dm', 'secret']) {
      expect(await q(sameera, 'SELECT id FROM app.messages WHERE id = $1', [msg[key]]), `sameera ${key}`).toEqual([]);
    }
    expect(await q(priya, 'SELECT id FROM app.messages WHERE id = ANY ($1::uuid[])', [[msg['leads'], msg['dm']]])).toEqual([]);
    expect((await q(priya, 'SELECT id FROM app.messages WHERE id = $1', [msg['general']])).length).toBe(1);
    expect((await q<{ n: number }>(sameera, 'SELECT count(*)::int AS n FROM app.messages'))[0]!.n).toBe(0);
  });

  it('a workspace admin reads the public channels of every team but not private channels or DMs of teams they are not in', async () => {
    expect(await visible(omar)).not.toContain(ch['mkt-secret']);
    expect(await visible(omar)).not.toContain(ch['dm-nr']);
    expect((await q(omar, 'SELECT id FROM app.messages WHERE id = $1', [msg['secret']])).length).toBe(0);
    expect((await q(omar, 'SELECT id FROM app.messages WHERE id = $1', [msg['dm']])).length).toBe(0);
  });

  it('Lena sees only the channel she holds a grant on; a read grant gives no post; a post grant does; losing the grant loses the channel', async () => {
    expect(await visible(lena)).toEqual([ch['eng-releases']]);
    expect(await visible(lena, 'post')).toEqual([]);
    expect((await q(lena, 'SELECT id FROM app.messages')).map((r) => r['id'])).toEqual([msg['releases']]);
    expect(await q(lena, 'SELECT person_id FROM app.channel_members')).toEqual([]);
    await grant(ch['eng-releases']!, lena, 'post');
    expect(await visible(lena, 'post')).toEqual([ch['eng-releases']]);
    await sys((tx) => tx.query("DELETE FROM app.acl_entries WHERE resource_type = 'channel' AND subject_id = $1", [lena.personId]));
    expect(await visible(lena)).toEqual([]);
    await grant(ch['eng-releases']!, lena, 'read');
  });

  it('a guest never gets access from a membership row, only from a grant', async () => {
    await member(ch['eng-leads']!, lena);
    try {
      expect(await visible(lena)).toEqual([ch['eng-releases']]);
    } finally {
      await sys((tx) => tx.query('DELETE FROM app.channel_members WHERE person_id = $1', [lena.personId]));
    }
  });

  it('an archived channel is readable but not postable', async () => {
    expect(await visible(nadia)).toContain(ch['eng-old']);
    expect(await visible(nadia, 'post')).not.toContain(ch['eng-old']);
    expect(await code(as(nadia, (tx) => tx.query(
      `INSERT INTO app.messages (workspace_id, channel_id, author_id, body, body_plain) VALUES ($1, $2, $3, 'late', 'late')`,
      [nadia.workspaceId, ch['eng-old'], nadia.actorId])))).toBe('42501');
  });

  it('a suspended person and a bot of nobody see nothing', async () => {
    await sys((tx) => tx.query("UPDATE app.people SET status = 'suspended' WHERE id = $1", [priya.personId]));
    try {
      expect(await visible(priya)).toEqual([]);
      expect(await q(priya, 'SELECT id FROM app.channels')).toEqual([]);
    } finally {
      await sys((tx) => tx.query("UPDATE app.people SET status = 'active' WHERE id = $1", [priya.personId]));
    }
    const ghost = { kind: 'person' as const, id: '00000000-0000-7000-8000-00000000ffff' as never, workspaceId: omar.workspaceId };
    const rows = await withActor(ghost, async (tx) => (await tx.query('SELECT id FROM app.channels')).rows, { pool: appPool });
    expect(rows).toEqual([]);
  });

  it('the audience of a channel is exactly the people whose visible set holds it', async () => {
    await grant(ch['eng-general']!, lena, 'read');
    await sys((tx) => tx.query(
      `INSERT INTO app.acl_entries (workspace_id, resource_type, resource_id, subject_type, subject_id, permission)
       VALUES ($1, 'channel', $2, 'team', $3, 'read')`, [omar.workspaceId, ch['mkt-secret'], TEAM_IDS['Customer support']]));
    try {
      for (const [key, id] of Object.entries(ch)) {
        const audience = new Set((await sys(async (tx) => (await tx.query<{ person_id: string }>('SELECT person_id FROM app.channel_audience($1)', [id])).rows)).map((r) => r.person_id));
        const sees = new Set<string>();
        for (const p of ALL) if ((await visible(p)).includes(id)) sees.add(p.personId);
        expect([...audience].sort(), key).toEqual([...sees].sort());
      }
    } finally {
      await sys((tx) => tx.query("DELETE FROM app.acl_entries WHERE resource_type = 'channel' AND subject_type = 'team'"));
      await sys((tx) => tx.query("DELETE FROM app.acl_entries WHERE resource_type = 'channel' AND resource_id = $1", [ch['eng-general']]));
    }
  });

  it('channel_audience answers nobody who cannot read the channel themselves', async () => {
    expect(await q(sameera, 'SELECT person_id FROM app.channel_audience($1)', [ch['eng-general']])).toEqual([]);
    expect((await q(nadia, 'SELECT person_id FROM app.channel_audience($1)', [ch['eng-general']])).length).toBeGreaterThan(0);
  });
});

describe('writing: the policies and guards', () => {
  it('a message needs the post set, the caller as author and the channel workspace', async () => {
    const ins = (p: Persona, channelId: string, author: Persona = p): Promise<unknown> =>
      as(p, (tx) => tx.query(`INSERT INTO app.messages (workspace_id, channel_id, author_id, body, body_plain) VALUES ($1, $2, $3, 'x', 'x')`, [p.workspaceId, channelId, author.actorId]));
    expect(await code(ins(nadia, ch['eng-general']!))).toBeUndefined();
    expect(await code(ins(nadia, ch['eng-general']!, rafi))).toBe('42501');       // forged author
    expect(await code(ins(sameera, ch['eng-general']!))).toBe('42501');           // another team
    expect(await code(ins(priya, ch['eng-leads']!))).toBe('42501');               // private
    expect(await code(ins(lena, ch['eng-releases']!))).toBe('42501');             // read-only guest
    expect(await code(ins(omar, ch['mkt-general']!))).toBeUndefined();            // an admin posts in every public channel
    expect(await code(ins(omar, ch['mkt-secret']!))).toBe('42501');               // ...but not into a private channel they are not in
  });

  it('edit: the author only, text and deletion mark only; the lead may delete but not rewrite', async () => {
    const edit = (p: Persona, id: string, set: string): Promise<{ rowCount: number | null }> =>
      as(p, (tx) => tx.query(`UPDATE app.messages SET ${set} WHERE id = $1`, [id]));
    expect((await edit(nadia, msg['general']!, "body = 'edited', body_plain = 'edited', edited_at = now()")).rowCount).toBe(1);
    expect(await code(edit(rafi, msg['general']!, "body = 'hijack', body_plain = 'hijack', edited_at = now()"))).toBe(undefined);
    expect((await sys(async (tx) => (await tx.query<{ body: string }>('SELECT body FROM app.messages WHERE id = $1', [msg['general']])).rows[0]!)).body).toBe('edited');
    expect(await code(edit(nadia, msg['general']!, "author_id = '" + rafi.actorId + "'"))).toBe('42501');
    expect(await code(edit(nadia, msg['general']!, "channel_id = '" + ch['eng-releases'] + "'"))).toBe('42501');
    expect(await code(edit(nadia, msg['general']!, "body_plain = 'tampered'"))).toBe('42501');
    expect(await code(edit(omar, msg['general']!, "body = 'lead rewrite', body_plain = 'lead rewrite', edited_at = now()"))).toBe('42501');
    expect((await edit(omar, msg['general']!, "deleted_at = now(), body_plain = ''")).rowCount).toBe(1);
    expect(await code(edit(omar, msg['general']!, 'deleted_at = NULL'))).toBe('42501');   // no undelete
    expect(await code(edit(nadia, msg['general']!, "body = 'again', body_plain = 'again', edited_at = now()"))).toBe('42501');   // not once deleted
    expect((await sys(async (tx) => (await tx.query<{ body: string }>('SELECT body FROM app.messages WHERE id = $1', [msg['general']])).rows[0]!)).body).toBe('edited');
    expect(await code(as(nadia, (tx) => tx.query('DELETE FROM app.messages WHERE id = $1', [msg['releases']])))).toBe('42501');
  });

  it('voice message (migration 0017): the author editing the text may mark the transcript edited, and nothing else in meta changes', async () => {
    const voice = { fileId: randomUuid(), durationMs: 42_000, language: 'en', transcript: 'device', peaks: [1, 2, 3] };
    const make = (meta: object): Promise<string> =>
      sys(async (tx) =>
        (
          await tx.query<{ id: string }>(
            `INSERT INTO app.messages (workspace_id, channel_id, author_id, body, body_plain, meta) VALUES ($1, $2, $3, 'said', 'said', $4::jsonb) RETURNING id`,
            [nadia.workspaceId, ch['eng-general'], nadia.actorId, JSON.stringify(meta)],
          )
        ).rows[0]!.id,
      );
    const edit = (p: Persona, id: string, set: string): Promise<{ rowCount: number | null }> => as(p, (tx) => tx.query(`UPDATE app.messages SET ${set} WHERE id = $1`, [id]));
    const text = "body = 'said it again', body_plain = 'said it again', edited_at = now()";
    const marked = "meta = jsonb_set(meta, '{voice,transcript}', '\"edited\"')";
    const id = await make({ voice, attachments: [voice.fileId] });
    // not without an edit of the text, and not by anyone but the author
    expect(await code(edit(nadia, id, marked))).toBe('42501');
    expect(await code(edit(rafi, id, `${text}, ${marked}`))).toBe(undefined); // no row for rafi: the update policy keeps it away (0 rows, no error)
    expect((await sys(async (tx) => (await tx.query<{ t: string }>("SELECT meta -> 'voice' ->> 'transcript' AS t FROM app.messages WHERE id = $1", [id])).rows[0]!)).t).toBe('device');
    // not another part of meta, nor another value of the transcript, nor a voice the message did not have
    expect(await code(edit(nadia, id, `${text}, meta = jsonb_set(meta, '{voice,durationMs}', '1')`))).toBe('42501');
    expect(await code(edit(nadia, id, `${text}, meta = jsonb_set(meta, '{voice,transcript}', '"none"')`))).toBe('42501');
    expect(await code(edit(nadia, id, `${text}, meta = meta - 'attachments'`))).toBe('42501');
    const plain = await make({});
    expect(await code(edit(nadia, plain, `${text}, meta = '{"voice": {"transcript": "edited"}}'::jsonb`))).toBe('42501');
    // the author's own edit of the text marks it
    expect((await edit(nadia, id, `${text}, ${marked}`)).rowCount).toBe(1);
    expect((await sys(async (tx) => (await tx.query<{ v: typeof voice }>("SELECT meta -> 'voice' AS v FROM app.messages WHERE id = $1", [id])).rows[0]!)).v).toEqual({ ...voice, transcript: 'edited' });
  });

  it('threads: replies count in the same statement; a reply to a reply or across channels is refused', async () => {
    const reply = (channelId: string, root: string, p: Persona = nadia): Promise<unknown> =>
      as(p, (tx) => tx.query(
        `INSERT INTO app.messages (workspace_id, channel_id, author_id, body, body_plain, thread_root_id) VALUES ($1, $2, $3, 'r', 'r', $4)`,
        [p.workspaceId, channelId, p.actorId, root]));
    await reply(ch['eng-releases']!, msg['releases']!);
    await reply(ch['eng-releases']!, msg['releases']!, rafi);
    const thread = (await sys(async (tx) => (await tx.query<{ reply_count: number; title: string }>('SELECT reply_count, title FROM app.threads WHERE root_message_id = $1', [msg['releases']])).rows[0]!));
    expect(thread).toEqual({ reply_count: 2, title: 'v1 shipped' });
    const replyId = (await sys(async (tx) => (await tx.query<{ id: string }>('SELECT id FROM app.messages WHERE thread_root_id = $1 LIMIT 1', [msg['releases']])).rows[0]!)).id;
    expect(await code(reply(ch['eng-releases']!, replyId))).toBe('23514');
    expect(await code(reply(ch['eng-general']!, msg['releases']!))).toBe('23514');
    // Thread rows are system-written: a caller cannot invent or change one.
    expect(await code(as(nadia, (tx) => tx.query("UPDATE app.threads SET reply_count = 99 WHERE root_message_id = $1", [msg['releases']])))).toBe('42501');
    expect((await sys(async (tx) => (await tx.query<{ reply_count: number }>('SELECT reply_count FROM app.threads WHERE root_message_id = $1', [msg['releases']])).rows[0]!)).reply_count).toBe(2);
    expect(await code(as(nadia, (tx) => tx.query('INSERT INTO app.threads (root_message_id, channel_id) VALUES ($1, $2)', [msg['general'], ch['eng-general']])))).toBe('42501');
    expect((await q(sameera, 'SELECT root_message_id FROM app.threads'))).toEqual([]);
  });

  it('reactions take their channel from the message: a caller cannot claim a channel they can see for a message they cannot', async () => {
    const react = (p: Persona, message: string, channelId: string): Promise<unknown> =>
      as(p, (tx) => tx.query('INSERT INTO app.message_reactions (message_id, actor_id, emoji, channel_id) VALUES ($1, $2, $3, $4)', [message, p.actorId, '👍', channelId]));
    expect(await code(react(priya, msg['leads']!, ch['eng-general']!))).toBe('42501');
    expect(await code(react(priya, msg['releases']!, ch['eng-general']!))).toBeUndefined();
    const stored = await sys(async (tx) => (await tx.query<{ channel_id: string }>('SELECT channel_id FROM app.message_reactions WHERE message_id = $1', [msg['releases']])).rows[0]!);
    expect(stored.channel_id).toBe(ch['eng-releases']);
    expect(await code(as(priya, (tx) => tx.query('INSERT INTO app.message_reactions (message_id, actor_id, emoji, channel_id) VALUES ($1, $2, $3, $4)', [msg['releases'], rafi.actorId, '🎉', ch['eng-releases']])))).toBe('42501');
    expect((await q(sameera, 'SELECT message_id FROM app.message_reactions'))).toEqual([]);
    expect((await q(lena, 'SELECT message_id FROM app.message_reactions')).length).toBe(1);
    expect(await code(as(lena, (tx) => tx.query('INSERT INTO app.message_reactions (message_id, actor_id, emoji, channel_id) VALUES ($1, $2, $3, $4)', [msg['releases'], lena.actorId, '👍', ch['eng-releases']])))).toBe('42501');
  });

  it('channels: a lead writes team channels, nobody changes identity columns, DMs are not writable through the policy', async () => {
    const mk = (p: Persona, team: string, name: string, extra = 'false'): Promise<unknown> =>
      as(p, (tx) => tx.query(`INSERT INTO app.channels (workspace_id, team_id, name, private, created_by) VALUES ($1, $2, $3, ${extra}, $4)`, [p.workspaceId, team, name, p.actorId]));
    expect(await code(mk(omar, TEAM_IDS.Engineering, 'by-lead'))).toBeUndefined();
    expect(await code(mk(nadia, TEAM_IDS.Engineering, 'by-member'))).toBe('42501');
    expect(await code(mk(omar, TEAM_IDS.Marketing, 'by-admin'))).toBeUndefined();
    expect(await code(mk(tariq, TEAM_IDS.Engineering, 'cross-team'))).toBe('42501');
    expect(await code(mk(omar, TEAM_IDS.Engineering, 'by-lead'))).toBe('23505');
    expect(await code(mk(omar, TEAM_IDS.Engineering, 'Bad Name'))).toBe('23514');
    expect(await code(as(omar, (tx) => tx.query(`INSERT INTO app.channels (workspace_id, name, kind, private, dm_key, created_by) VALUES ($1, '', 'dm', true, 'x:y', $2)`, [omar.workspaceId, omar.actorId])))).toBe('42501');
    const upd = (p: Persona, set: string, id = ch['eng-general']!): Promise<{ rowCount: number | null }> =>
      as(p, (tx) => tx.query(`UPDATE app.channels SET ${set} WHERE id = $1`, [id]));
    expect((await upd(omar, "purpose = 'ok'")).rowCount).toBe(1);
    expect((await upd(nadia, "purpose = 'no'")).rowCount).toBe(0);
    expect(await code(upd(omar, 'private = true'))).toBe('23514');
    expect(await code(upd(omar, `team_id = '${TEAM_IDS.Marketing}'`))).toBe('23514');
    expect((await upd(omar, "purpose = 'x'", ch['mkt-secret']!)).rowCount).toBe(0);            // not visible: not updatable
    expect((await upd(omar, "purpose = 'x'", ch['dm-nr']!)).rowCount).toBe(0);
    expect(await code(as(omar, (tx) => tx.query('DELETE FROM app.channels WHERE id = $1', [ch['eng-general']])))).toBe('42501');
  });

  it('membership goes through the definer functions: the checks use the caller, not a settable GUC', async () => {
    const call = (p: Persona, fn: string, ...args: unknown[]): Promise<unknown> =>
      as(p, (tx) => tx.query(`SELECT app.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')})`, args));
    expect(await code(as(nadia, (tx) => tx.query('INSERT INTO app.channel_members (channel_id, person_id) VALUES ($1, $2)', [ch['eng-leads'], nadia.personId])))).toBe('42501');
    expect(await code(call(nadia, 'channels_join', ch['eng-leads']))).toBe('42501');             // private
    expect(await code(call(nadia, 'channels_join', ch['dm-nr']))).toBe('42501');                 // a DM
    expect(await code(call(lena, 'channels_join', ch['eng-releases']))).toBe('42501');           // a guest
    expect(await code(call(sameera, 'channels_join', ch['eng-general']))).toBe('42501');         // another team
    expect(await code(call(nadia, 'channels_join', ch['eng-old']))).toBe('23514');               // archived
    expect(await code(call(nadia, 'channels_join', ch['eng-general']))).toBeUndefined();
    expect(await code(call(nadia, 'channels_add_member', ch['eng-leads'], nadia.personId))).toBe('42501');
    expect(await code(call(omar, 'channels_add_member', ch['eng-leads'], sameera.personId))).toBe('23514');   // not on the team
    expect(await code(call(omar, 'channels_add_member', ch['eng-leads'], lena.personId))).toBe('23514');      // a guest
    expect(await code(call(omar, 'channels_add_member', ch['eng-old'], nadia.personId))).toBe('23514');       // archived
    expect(await code(call(omar, 'channels_add_member', ch['dm-nr'], nadia.personId))).toBe('42501');         // a DM is not manageable
    expect(await code(call(omar, 'channels_add_member', ch['eng-leads'], nadia.personId))).toBeUndefined();
    expect(await code(call(nadia, 'channels_remove_member', ch['eng-leads'], rafi.personId))).toBe('42501');
    expect(await code(call(nadia, 'channels_remove_member', ch['dm-nr'], nadia.personId))).toBe('23514');     // nobody leaves a DM
    expect(await code(call(nadia, 'channels_remove_member', ch['eng-leads'], nadia.personId))).toBeUndefined(); // leaving
    expect(await visible(nadia)).not.toContain(ch['eng-leads']);
    expect((await q(nadia, 'SELECT person_id FROM app.channel_members WHERE channel_id = $1', [ch['dm-nr']])).length).toBe(2);
    expect(await q(sameera, 'SELECT person_id FROM app.channel_members')).toEqual([]);
  });

  it('team templates: the sync is for people who can read the team (and the system), runs once, never recreates a renamed channel', async () => {
    const def = { id: 'engineering', version: 1, channels: [{ name: '#alpha', purpose: 'a' }, { name: '#beta', private: true, purpose: 'b' }] };
    await sys((tx) => tx.query('UPDATE app.teams SET template = $2, template_definition = $3::jsonb WHERE id = $1', [TEAM_IDS.Marketing, 'engineering', JSON.stringify(def)]));
    expect(await code(as(sameera, (tx) => tx.query('SELECT * FROM app.channels_sync_template($1)', [TEAM_IDS.Marketing])))).toBe('42501');
    const first = await as(tariq, async (tx) => (await tx.query<{ name: string }>('SELECT name FROM app.channels_sync_template($1)', [TEAM_IDS.Marketing])).rows.map((r) => r.name));
    expect(first).toEqual(['alpha', 'beta']);
    expect(await as(tariq, async (tx) => (await tx.query('SELECT * FROM app.channels_sync_template($1)', [TEAM_IDS.Marketing])).rows)).toEqual([]);
    const beta = await sys(async (tx) => (await tx.query<{ id: string }>("SELECT id FROM app.channels WHERE team_id = $1 AND name = 'beta'", [TEAM_IDS.Marketing])).rows[0]!.id);
    expect((await sys(async (tx) => (await tx.query<{ person_id: string }>('SELECT person_id FROM app.channel_members WHERE channel_id = $1', [beta])).rows)).map((r) => r.person_id)).toEqual([tariq.personId]);
    await sys((tx) => tx.query("UPDATE app.channels SET name = 'alpha-renamed' WHERE team_id = $1 AND name = 'alpha'", [TEAM_IDS.Marketing]));
    await sys((tx) => tx.query('DELETE FROM app.channel_template_syncs WHERE team_id = $1', [TEAM_IDS.Marketing]));
    expect(await sys(async (tx) => (await tx.query<{ name: string }>('SELECT name FROM app.channels_sync_template($1)', [TEAM_IDS.Marketing])).rows.map((r) => r.name))).toEqual(['alpha']);
  });

  it('thread follows are private to the person and need a message they can read', async () => {
    const follow = (p: Persona, root: string): Promise<unknown> =>
      as(p, (tx) => tx.query('INSERT INTO app.thread_follows (person_id, thread_root_id) VALUES ($1, $2)', [p.personId, root]));
    expect(await code(follow(nadia, msg['releases']!))).toBe('23505');          // she replied: the thread already follows her
    expect(await code(follow(priya, msg['releases']!))).toBeUndefined();
    expect(await code(follow(sameera, msg['releases']!))).toBe('42501');
    expect(await code(follow(priya, msg['leads']!))).toBe('42501');
    expect(await code(as(sameera, (tx) => tx.query('INSERT INTO app.thread_follows (person_id, thread_root_id) VALUES ($1, $2)', [nadia.personId, msg['releases']])))).toBe('42501');
    expect((await q(priya, 'SELECT person_id FROM app.thread_follows')).map((r) => r['person_id'])).toEqual([priya.personId]);
    expect((await q(rafi, 'SELECT person_id FROM app.thread_follows')).map((r) => r['person_id'])).toEqual([rafi.personId]);   // the reply made him follow
    expect(await q(omar, 'SELECT person_id FROM app.thread_follows')).toEqual([]);
    expect((await as(priya, (tx) => tx.query('DELETE FROM app.thread_follows WHERE person_id = $1', [priya.personId]))).rowCount).toBe(1);
    expect((await as(priya, (tx) => tx.query('DELETE FROM app.thread_follows WHERE person_id = $1', [rafi.personId]))).rowCount).toBe(0);
  });

  it('messages is read through the channel index (no per-row visibility call even on a few thousand rows)', async () => {
    await sys((tx) => tx.query(
      `INSERT INTO app.messages (workspace_id, channel_id, author_id, body, body_plain)
       SELECT $1, $2, $3, 'bulk', 'bulk' FROM generate_series(1, 3000)`, [omar.workspaceId, ch['eng-general'], nadia.actorId]));
    const plan = await as(nadia, async (tx) => (await tx.query<{ 'QUERY PLAN': string }>(
      `EXPLAIN SELECT id FROM app.messages WHERE channel_id = $1 ORDER BY id DESC LIMIT 50`, [ch['eng-general']])).rows.map((r) => r['QUERY PLAN']).join('\n'));
    expect(plan).toMatch(/messages_channel_id_desc/);
    expect(plan).not.toMatch(/app\.can/);
  });
});

describe('stars and sidebar preferences are one person\'s own (migration 0011)', () => {
  const star = (p: Persona, personId: string, channelId: string): Promise<unknown> =>
    as(p, (tx) => tx.query('INSERT INTO app.channel_stars (person_id, channel_id, workspace_id) VALUES ($1, $2, $3)', [personId, channelId, omar.workspaceId]));

  it('a person stars a channel they can read, for themself only, and nobody else reads or removes the star', async () => {
    await star(nadia, nadia.personId, ch['eng-general']!);
    expect(await code(star(nadia, rafi.personId, ch['eng-general']!))).toBe('42501');
    expect(await code(star(nadia, nadia.personId, ch['eng-leads']!))).toBe('42501'); // a private channel she is not in
    expect(await code(star(sameera, sameera.personId, ch['eng-general']!))).toBe('42501'); // another team's channel
    expect(await q(rafi, 'SELECT 1 FROM app.channel_stars')).toEqual([]);
    expect(await q(omar, 'SELECT 1 FROM app.channel_stars')).toEqual([]); // not even a workspace admin
    await as(rafi, (tx) => tx.query('DELETE FROM app.channel_stars WHERE person_id = $1', [nadia.personId]));
    expect((await q(nadia, 'SELECT 1 FROM app.channel_stars')).length).toBe(1);
    await as(nadia, (tx) => tx.query('DELETE FROM app.channel_stars WHERE person_id = $1', [nadia.personId]));
    expect(await q(nadia, 'SELECT 1 FROM app.channel_stars')).toEqual([]);
  });

  it('preferences: own row, for a team the person can read; another person\'s row is neither visible nor changeable', async () => {
    const put = (p: Persona, personId: string, team: string): Promise<unknown> =>
      as(p, (tx) => tx.query("INSERT INTO app.sidebar_prefs (person_id, team_id, workspace_id, sort) VALUES ($1, $2, $3, 'name')", [personId, team, omar.workspaceId]));
    await put(nadia, nadia.personId, TEAM_IDS.Engineering);
    expect(await code(put(nadia, rafi.personId, TEAM_IDS.Engineering))).toBe('42501');
    expect(await code(put(sameera, sameera.personId, TEAM_IDS.Engineering))).toBe('42501'); // a team she cannot read
    expect(await q(rafi, 'SELECT 1 FROM app.sidebar_prefs')).toEqual([]);
    await as(rafi, (tx) => tx.query("UPDATE app.sidebar_prefs SET sort = 'recent' WHERE person_id = $1", [nadia.personId]));
    expect((await q<{ sort: string }>(nadia, 'SELECT sort FROM app.sidebar_prefs'))[0]?.sort).toBe('name');
    expect(await code(as(nadia, (tx) => tx.query("UPDATE app.sidebar_prefs SET sort = 'size' WHERE person_id = $1", [nadia.personId])))).toBe('23514');
  });
});

describe('scheduled messages are their author\'s own (migration 0013)', () => {
  const schedule = (p: Persona, channelId: string, who: Persona = p, state = 'scheduled'): Promise<{ rows: { id: string }[] }> =>
    as(p, (tx) =>
      tx.query<{ id: string }>(
        `INSERT INTO app.scheduled_messages (workspace_id, channel_id, author_id, body, send_at, state)
         VALUES ($1, $2, $3, 'later', now() + interval '1 hour', $4) RETURNING id`,
        [omar.workspaceId, channelId, who.actorId, state],
      ),
    );
  let mine = '';

  it('a person schedules as themself into a channel they may post in, and only a waiting message', async () => {
    mine = (await schedule(nadia, ch['eng-general']!)).rows[0]!.id;
    expect(await code(schedule(nadia, ch['eng-general']!, rafi))).toBe('42501');       // as someone else
    expect(await code(schedule(nadia, ch['eng-leads']!))).toBe('42501');               // a private channel she is not in
    expect(await code(schedule(sameera, ch['eng-general']!))).toBe('42501');           // another team's channel
    expect(await code(schedule(lena, ch['eng-general']!))).toBe('42501');             // a guest cannot post
    expect(await code(schedule(nadia, ch['eng-general']!, nadia, 'refused'))).toBe('42501'); // nobody but the system marks one refused
  });

  it('only the author reads, edits or removes it; an admin does not', async () => {
    expect((await q(nadia, 'SELECT id FROM app.scheduled_messages')).map((r) => r['id'])).toEqual([mine]);
    expect(await q(rafi, 'SELECT 1 FROM app.scheduled_messages')).toEqual([]);
    expect(await q(omar, 'SELECT 1 FROM app.scheduled_messages')).toEqual([]);
    expect((await as(rafi, (tx) => tx.query("UPDATE app.scheduled_messages SET body = 'mine' WHERE id = $1", [mine]))).rowCount).toBe(0);
    expect((await as(omar, (tx) => tx.query('DELETE FROM app.scheduled_messages WHERE id = $1', [mine]))).rowCount).toBe(0);
    expect((await as(nadia, (tx) => tx.query("UPDATE app.scheduled_messages SET body = 'edited', send_at = now() + interval '2 hours' WHERE id = $1", [mine]))).rowCount).toBe(1);
  });

  it('an edit changes only the text and the time: not the channel, the author or the state', async () => {
    expect(await code(as(nadia, (tx) => tx.query('UPDATE app.scheduled_messages SET channel_id = $2 WHERE id = $1', [mine, ch['eng-releases']])))).toBe('23514');
    expect(await code(as(nadia, (tx) => tx.query('UPDATE app.scheduled_messages SET author_id = $2 WHERE id = $1', [mine, rafi.actorId])))).toBe('23514');
    // the team the events name is copied when the message is scheduled and never changes
    expect(await code(as(nadia, (tx) => tx.query('UPDATE app.scheduled_messages SET team_id = $2 WHERE id = $1', [mine, rafi.actorId])))).toBe('23514');
    expect(await code(as(nadia, (tx) => tx.query("UPDATE app.scheduled_messages SET state = 'refused', refused_reason = 'x', refused_at = now() WHERE id = $1", [mine])))).toBe('42501');
  });

  it('the system marks a message refused (the reason is required) and still reads every row', async () => {
    expect(await code(sys((tx) => tx.query("UPDATE app.scheduled_messages SET state = 'refused' WHERE id = $1", [mine])))).toBe('23514');
    await sys((tx) => tx.query("UPDATE app.scheduled_messages SET state = 'refused', refused_reason = 'This channel is archived', refused_at = now() WHERE id = $1", [mine]));
    expect((await sys((tx) => tx.query('SELECT 1 FROM app.scheduled_messages'))).rows.length).toBe(1);
    // the author edits it back to waiting: the reason goes with it
    await as(nadia, (tx) => tx.query("UPDATE app.scheduled_messages SET state = 'scheduled', refused_reason = NULL, refused_at = NULL WHERE id = $1", [mine]));
    expect((await q<{ state: string }>(nadia, 'SELECT state FROM app.scheduled_messages'))[0]?.state).toBe('scheduled');
  });

  it('holds at most 100 per person, however the inserts arrive', async () => {
    await sys((tx) =>
      tx.query(
        `INSERT INTO app.scheduled_messages (workspace_id, channel_id, author_id, body, send_at)
         SELECT $1, $2, $3, 'bulk', now() + interval '1 day' FROM generate_series(1, 99) g`,
        [omar.workspaceId, ch['eng-general'], nadia.actorId],
      ),
    );
    expect(await code(schedule(nadia, ch['eng-general']!))).toBe('23514');
    expect(await code(schedule(rafi, ch['eng-general']!))).toBeUndefined();   // another person's count is their own
    await as(nadia, (tx) => tx.query('DELETE FROM app.scheduled_messages'));
    expect(await q(nadia, 'SELECT 1 FROM app.scheduled_messages')).toEqual([]);
  });
});

describe('custom emoji belong to the workspace; only an admin changes them (migration 0015)', () => {
  const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
  const add = (p: Persona, name: string, bytes: Buffer = PNG, type = 'image/png'): Promise<{ rows: { id: string }[] }> =>
    as(p, (tx) =>
      tx.query<{ id: string }>(
        'INSERT INTO app.custom_emoji (workspace_id, name, content_type, bytes, created_by) VALUES ($1, $2, $3, $4, $5) RETURNING id',
        [omar.workspaceId, name, type, bytes, p.actorId],
      ),
    );
  let parrot = '';

  it('an owner or admin adds one; a member and a guest cannot', async () => {
    parrot = (await add(omar, 'parrot')).rows[0]!.id;
    expect(await code(add(nadia, 'nope'))).toBe('42501');
    expect(await code(add(lena, 'nope'))).toBe('42501');
  });

  it('everyone in the workspace reads the rows, guests too', async () => {
    for (const p of [omar, nadia, sameera, lena]) expect((await q(p, 'SELECT id FROM app.custom_emoji')).map((r) => r['id']), p.name).toEqual([parrot]);
  });

  it('only an admin removes one; a name is unique, and the table refuses a bad name, type or size', async () => {
    expect((await as(nadia, (tx) => tx.query('DELETE FROM app.custom_emoji WHERE id = $1', [parrot]))).rowCount).toBe(0);
    expect(await code(add(omar, 'parrot'))).toBe('23505');
    expect(await code(add(omar, 'Bad-Name'))).toBe('23514');
    expect(await code(add(omar, '1st'))).toBe('23514');
    expect(await code(add(omar, 'svgpic', PNG, 'image/svg+xml'))).toBe('23514');
    expect(await code(add(omar, 'tiny', Buffer.from('89504e47', 'hex')))).toBe('23514');
    expect(await code(add(omar, 'huge', Buffer.alloc(262_145, 1)))).toBe('23514');
    expect((await as(omar, (tx) => tx.query('DELETE FROM app.custom_emoji WHERE id = $1', [parrot]))).rowCount).toBe(1);
  });

  it('holds at most 500 per workspace, however the inserts arrive', async () => {
    await sys((tx) =>
      tx.query(
        `INSERT INTO app.custom_emoji (workspace_id, name, content_type, bytes)
         SELECT $1, 'bulk_' || g, 'image/png', $2 FROM generate_series(1, 500) g`,
        [omar.workspaceId, PNG],
      ),
    );
    expect(await code(add(omar, 'one_too_many'))).toBe('23514');
    await sys((tx) => tx.query("DELETE FROM app.custom_emoji WHERE name LIKE 'bulk_%'"));
  });
});

describe("drafts are their owner's own (migration 0015)", () => {
  const draft = (p: Persona, channelId: string, body = 'half a thought', thread: string | null = null, who: Persona = p): Promise<{ rows: { id: string }[] }> =>
    as(p, (tx) =>
      tx.query<{ id: string }>(
        `INSERT INTO app.message_drafts (workspace_id, person_id, channel_id, thread_root_id, body) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (person_id, channel_id, thread_key) DO UPDATE SET body = EXCLUDED.body, updated_at = now() RETURNING id`,
        [omar.workspaceId, who.personId, channelId, thread, body],
      ),
    );
  let mine = '';

  it('a person drafts as themself, in a channel they may post in', async () => {
    mine = (await draft(nadia, ch['eng-general']!)).rows[0]!.id;
    expect(await code(draft(nadia, ch['eng-general']!, 'x', null, rafi))).toBe('42501'); // as someone else
    expect(await code(draft(nadia, ch['eng-leads']!))).toBe('42501'); // a private channel she is not in
    expect(await code(draft(sameera, ch['eng-general']!))).toBe('42501'); // another team's channel
    expect(await code(draft(lena, ch['eng-releases']!))).toBe('42501'); // a guest who may only read
    expect(await code(draft(nadia, ch['eng-general']!, ''))).toBe('23514'); // an empty draft is not a draft
  });

  it('one row per box: saving again replaces the text, and a thread has a row of its own', async () => {
    expect((await draft(nadia, ch['eng-general']!, 'second try')).rows[0]!.id).toBe(mine);
    await draft(nadia, ch['eng-general']!, 'in a thread', msg['general']!);
    const rows = await q<{ body: string; thread_root_id: string | null }>(nadia, 'SELECT body, thread_root_id FROM app.message_drafts ORDER BY body');
    expect(rows.map((r) => r.body)).toEqual(['in a thread', 'second try']);
  });

  it('only the owner reads, changes or deletes it; an admin does not', async () => {
    expect(await q(rafi, 'SELECT 1 FROM app.message_drafts')).toEqual([]);
    expect(await q(omar, 'SELECT 1 FROM app.message_drafts')).toEqual([]);
    expect(await sys(async (tx) => (await tx.query('SELECT 1 FROM app.message_drafts')).rows.length)).toBe(0);
    expect((await as(rafi, (tx) => tx.query("UPDATE app.message_drafts SET body = 'mine'"))).rowCount).toBe(0);
    expect((await as(omar, (tx) => tx.query('DELETE FROM app.message_drafts'))).rowCount).toBe(0);
  });

  it('an edit changes the text only: not the owner, the channel or the thread', async () => {
    expect(await code(as(nadia, (tx) => tx.query('UPDATE app.message_drafts SET person_id = $1', [rafi.personId])))).toBe('42501');
    expect(await code(as(nadia, (tx) => tx.query('UPDATE app.message_drafts SET channel_id = $1', [ch['eng-releases']])))).toBe('42501');
    expect((await as(nadia, (tx) => tx.query("UPDATE app.message_drafts SET body = 'edited', updated_at = now() WHERE id = $1", [mine]))).rowCount).toBe(1);
  });

  it('holds at most 200 per person: the one changed longest ago makes room, and saving a box again pushes nobody out', async () => {
    await as(nadia, (tx) => tx.query('DELETE FROM app.message_drafts'));
    await as(nadia, (tx) =>
      tx.query(
        `INSERT INTO app.message_drafts (workspace_id, person_id, channel_id, thread_root_id, body, updated_at)
         SELECT $1, $2, $3, uuidv7(), 'old ' || g, now() - make_interval(mins => g) FROM generate_series(1, 200) g`,
        [omar.workspaceId, nadia.personId, ch['eng-general']],
      ),
    );
    expect((await q(nadia, 'SELECT 1 FROM app.message_drafts')).length).toBe(200);
    await draft(nadia, ch['eng-general']!, 'the 201st');
    const after = await q<{ body: string }>(nadia, 'SELECT body FROM app.message_drafts');
    expect(after.length).toBe(200);
    expect(after.map((r) => r.body)).toContain('the 201st');
    expect(after.map((r) => r.body)).not.toContain('old 200');
    await draft(nadia, ch['eng-general']!, 'the 201st, again');
    expect((await q(nadia, 'SELECT 1 FROM app.message_drafts')).length).toBe(200);
    expect((await q(rafi, 'SELECT 1 FROM app.message_drafts')).length).toBe(0);
    await as(nadia, (tx) => tx.query('DELETE FROM app.message_drafts'));
  });
});

describe('presence and typing (UNLOGGED, migration 0003)', () => {
  const upsertPresence = (p: Persona, who: Persona = p): Promise<unknown> =>
    as(p, (tx) => tx.query(
      `INSERT INTO app.presence (person_id, workspace_id, status) VALUES ($1, $2, 'online')
       ON CONFLICT (person_id) DO UPDATE SET seen_at = now()`, [who.personId, omar.workspaceId]));
  const setTyping = (p: Persona, channelId: string, who: Persona = p): Promise<unknown> =>
    as(p, (tx) => tx.query(
      `INSERT INTO app.typing (channel_id, person_id, expires_at) VALUES ($1, $2, now() + interval '5 seconds')
       ON CONFLICT (channel_id, person_id) DO UPDATE SET expires_at = EXCLUDED.expires_at`, [channelId, who.personId]));

  it('both tables are UNLOGGED and carry the rls comment kind the harness expects', async () => {
    const rows = await sys(async (tx) => (await tx.query<{ relname: string; relpersistence: string; comment: string }>(
      `SELECT c.relname, c.relpersistence, obj_description(c.oid, 'pg_class') AS comment FROM pg_class c
        WHERE c.relnamespace = 'app'::regnamespace AND c.relname IN ('presence', 'typing') ORDER BY c.relname`)).rows);
    expect(rows.map((r) => [r.relname, r.relpersistence])).toEqual([['presence', 'u'], ['typing', 'u']]);
    expect(rows[0]?.comment).toMatch(/^rls: workspace/);
    expect(rows[1]?.comment).toMatch(/^rls: team/);
  });

  it('presence: a person writes only their own row; members read everyone of the workspace, a guest only themself', async () => {
    await upsertPresence(nadia);
    await upsertPresence(rafi);
    await upsertPresence(lena);
    expect(await code(upsertPresence(nadia, rafi))).toBe('42501');                       // not someone else's row
    expect(await code(as(nadia, (tx) => tx.query("INSERT INTO app.presence (person_id, workspace_id) VALUES ($1, '00000000-0000-7000-8000-00000000ffff')", [nadia.personId])))).toBeDefined();
    expect((await q(sameera, 'SELECT person_id FROM app.presence')).map((r) => r['person_id']).sort()).toEqual([nadia.personId, rafi.personId, lena.personId].sort());
    expect((await q(lena, 'SELECT person_id FROM app.presence')).map((r) => r['person_id'])).toEqual([lena.personId]);
    expect((await as(nadia, (tx) => tx.query("UPDATE app.presence SET status = 'away' WHERE person_id = $1", [rafi.personId]))).rowCount).toBe(0);
    expect((await as(nadia, (tx) => tx.query('DELETE FROM app.presence WHERE person_id = $1', [rafi.personId]))).rowCount).toBe(0);
    expect((await as(rafi, (tx) => tx.query("UPDATE app.presence SET status = 'away' WHERE person_id = $1", [rafi.personId]))).rowCount).toBe(1);
    expect(await code(as(rafi, (tx) => tx.query("UPDATE app.presence SET status = 'busy' WHERE person_id = $1", [rafi.personId])))).toBe('23514');
  });

  it('typing: own row, in a channel the person can post in; readable only with the channel', async () => {
    await setTyping(nadia, ch['eng-general']!);
    expect(await code(setTyping(nadia, ch['eng-general']!, rafi))).toBe('42501');         // not for someone else
    expect(await code(setTyping(sameera, ch['eng-general']!))).toBe('42501');             // a channel she cannot see
    expect(await code(setTyping(lena, ch['eng-releases']!))).toBe('42501');               // read grant only: no post
    expect(await code(setTyping(nadia, ch['eng-old']!))).toBe('42501');                   // archived: not in the post set
    await setTyping(rafi, ch['eng-leads']!);
    expect(await code(setTyping(nadia, ch['eng-leads']!))).toBe('42501');                 // private, not a member
    expect((await q(priya, 'SELECT person_id FROM app.typing')).map((r) => r['person_id'])).toEqual([nadia.personId]);   // not the private channel's
    expect((await q(rafi, 'SELECT person_id FROM app.typing ORDER BY person_id')).length).toBe(2);
    expect(await q(sameera, 'SELECT person_id FROM app.typing')).toEqual([]);
    expect(await q(omar, "SELECT person_id FROM app.typing WHERE channel_id = $1", [ch['eng-leads']])).toHaveLength(1);   // omar is a member of eng-leads
    expect((await q(lena, 'SELECT person_id FROM app.typing')).length).toBe(0);           // her grant is #eng-releases only
  });

  it('typing: one can delete their own row and sweep expired rows of a channel they read, never a live row of somebody else', async () => {
    expect((await as(priya, (tx) => tx.query('DELETE FROM app.typing WHERE person_id = $1', [nadia.personId]))).rowCount).toBe(0);
    await sys((tx) => tx.query("UPDATE app.typing SET expires_at = now() - interval '1 second' WHERE person_id = $1", [nadia.personId]));
    expect((await as(priya, (tx) => tx.query('DELETE FROM app.typing WHERE person_id = $1', [nadia.personId]))).rowCount).toBe(1);   // expired: a sweep
    expect((await as(sameera, (tx) => tx.query('DELETE FROM app.typing WHERE person_id = $1', [rafi.personId]))).rowCount).toBe(0);
    expect((await as(rafi, (tx) => tx.query('DELETE FROM app.typing WHERE person_id = $1', [rafi.personId]))).rowCount).toBe(1);
  });
});

describe('mentions: who writes and deletes them, and who they can name (migration 0003)', () => {
  const mention = (p: Persona, messageId: string, mentioned: Persona): Promise<unknown> =>
    as(p, (tx) => tx.query("INSERT INTO app.message_mentions (message_id, mentioned_id, kind, channel_id) VALUES ($1, $2, 'person', $1)", [messageId, mentioned.actorId]));

  it('only the author of the message writes or deletes its mentions', async () => {
    expect(await code(mention(rafi, msg['general']!, priya))).toBe('42501');               // not the author
    await mention(nadia, msg['general']!, rafi);
    expect((await q(rafi, 'SELECT mentioned_id FROM app.message_mentions WHERE message_id = $1', [msg['general']])).length).toBe(1);
    expect(await q(sameera, 'SELECT mentioned_id FROM app.message_mentions')).toEqual([]);
    expect((await as(rafi, (tx) => tx.query('DELETE FROM app.message_mentions WHERE message_id = $1', [msg['general']]))).rowCount).toBe(0);
    expect((await as(priya, (tx) => tx.query('DELETE FROM app.message_mentions WHERE message_id = $1', [msg['general']]))).rowCount).toBe(0);
    expect((await as(nadia, (tx) => tx.query('DELETE FROM app.message_mentions WHERE message_id = $1', [msg['general']]))).rowCount).toBe(1);
  });

  it('app.channel_mention_candidates answers for people who can read the channel, as the audience, and never to a guest or an outsider', async () => {
    const cands = (p: Persona, channelId: string, prefixes: string[]): Promise<string[]> =>
      as(p, async (tx) => (await tx.query<{ person_id: string }>('SELECT person_id FROM app.channel_mention_candidates($1, $2::text[])', [channelId, prefixes])).rows.map((r) => r.person_id).sort());
    expect(await cands(nadia, ch['eng-general']!, ['ra%'])).toEqual([rafi.personId]);
    expect(await cands(nadia, ch['eng-general']!, ['sam%'])).toEqual([]);                    // Sameera is not on Engineering
    expect(await cands(nadia, ch['eng-general']!, ['%'])).toEqual([omar.personId, nadia.personId, rafi.personId, priya.personId].sort());   // the audience, no guest
    expect(await cands(nadia, ch['eng-leads']!, ['%'])).toEqual([]);                           // a channel she cannot read
    expect(await cands(rafi, ch['eng-leads']!, ['%'])).toEqual([omar.personId, rafi.personId].sort());
    expect(await cands(lena, ch['eng-releases']!, ['%'])).toEqual([]);                         // a guest resolves nobody
    expect(await cands(sameera, ch['eng-general']!, ['%'])).toEqual([]);
    expect(await cands(nadia, ch['eng-general']!, [])).toEqual([]);
  });

  it('app.channel_role_audience (P14-03) narrows a role group to people who can read the channel, and says nothing to a guest, an outsider or about a channel the caller cannot read', async () => {
    const reach = (p: Persona, channelId: string, ids: string[]): Promise<string[]> =>
      as(p, async (tx) => (await tx.query<{ person_id: string }>('SELECT person_id FROM app.channel_role_audience($1, $2::uuid[])', [channelId, ids])).rows.map((r) => r.person_id).sort());
    const group = [rafi.personId, priya.personId, sameera.personId, lena.personId];
    expect(await reach(nadia, ch['eng-general']!, group)).toEqual([rafi.personId, priya.personId].sort());   // Sameera is on another team and Lena is a guest: not in the audience
    expect(await reach(nadia, ch['eng-leads']!, group)).toEqual([]);                                          // a channel she cannot read: nothing, not even "empty"
    expect(await reach(rafi, ch['eng-leads']!, group)).toEqual([rafi.personId]);                              // a private channel: only its members, so Priya is not revealed as a holder
    expect(await reach(lena, ch['eng-releases']!, group)).toEqual([]);                                        // a guest asks for nobody
    expect(await reach(sameera, ch['eng-general']!, group)).toEqual([]);                                      // an outsider asks for nobody
    expect(await reach(nadia, ch['eng-general']!, [])).toEqual([]);
    expect(await reach(nadia, ch['eng-general']!, [randomUuid()])).toEqual([]);                                // a person not in the audience, or unknown, is not returned
  });
});

describe('following a thread: thread_follows is the membership, read_state.followed its mirror (migration 0003)', () => {
  const reply = (p: Persona, root: string, channelId: string): Promise<string> =>
    as(p, async (tx) => (await tx.query<{ id: string }>(
      `INSERT INTO app.messages (workspace_id, channel_id, author_id, body, body_plain, thread_root_id) VALUES ($1, $2, $3, 'r', 'r', $4) RETURNING id`,
      [omar.workspaceId, channelId, p.actorId, root])).rows[0]!.id);
  const mirror = (root: string): Promise<string[]> =>
    sys(async (tx) => (await tx.query<{ person_id: string }>(
      "SELECT person_id FROM app.read_state WHERE target_type = 'thread' AND target_id = $1 AND followed ORDER BY person_id", [root])).rows.map((r) => r.person_id));
  const members = (root: string): Promise<string[]> =>
    sys(async (tx) => (await tx.query<{ person_id: string }>('SELECT person_id FROM app.thread_follows WHERE thread_root_id = $1 ORDER BY person_id', [root])).rows.map((r) => r.person_id));
  const sortedIds = (...p: Persona[]): string[] => p.map((x) => x.personId as string).sort();
  const freshRoot = (author: Persona, channelId: string): Promise<string> =>
    sys(async (tx) => (await tx.query<{ id: string }>(
      `INSERT INTO app.messages (workspace_id, channel_id, author_id, body, body_plain) VALUES ($1, $2, $3, 'root', 'root') RETURNING id`,
      [omar.workspaceId, channelId, author.actorId])).rows[0]!.id);
  let root = '';
  let root2 = '';
  beforeAll(async () => {
    root = await freshRoot(nadia, ch['eng-general']!);
    root2 = await freshRoot(nadia, ch['eng-general']!);
  });

  it('the first reply makes the replier and the root author follow, and the mirror says so, even for the author who did not write it', async () => {
    await reply(rafi, root, ch['eng-general']!);
    expect(await members(root)).toEqual(sortedIds(nadia, rafi));
    expect(await mirror(root)).toEqual(sortedIds(nadia, rafi));
  });

  it('giving a follow up is not undone by someone else\'s reply (only the first reply follows the root author); a reply of your own follows again', async () => {
    await as(nadia, (tx) => tx.query('DELETE FROM app.thread_follows WHERE person_id = $1 AND thread_root_id = $2', [nadia.personId, root]));
    expect(await members(root)).toEqual(sortedIds(rafi));
    expect(await mirror(root)).toEqual(sortedIds(rafi));
    await reply(rafi, root, ch['eng-general']!);
    expect(await members(root)).toEqual(sortedIds(rafi));
    await reply(nadia, root, ch['eng-general']!);
    expect(await members(root)).toEqual(sortedIds(nadia, rafi));
    expect(await mirror(root)).toEqual(sortedIds(nadia, rafi));
  });

  it('a follow made by the person themself is mirrored too, and the mirror keeps the unread count it finds', async () => {
    const r = root2;
    await sys((tx) => tx.query(
      "INSERT INTO app.read_state (person_id, target_type, target_id, unread_count) VALUES ($1, 'thread', $2, 3)", [priya.personId, r]));
    await as(priya, (tx) => tx.query('INSERT INTO app.thread_follows (person_id, thread_root_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [priya.personId, r]));
    const row = (await sys(async (tx) => (await tx.query<{ followed: boolean; unread_count: number }>(
      "SELECT followed, unread_count FROM app.read_state WHERE person_id = $1 AND target_type = 'thread' AND target_id = $2", [priya.personId, r])).rows))[0];
    expect(row).toEqual({ followed: true, unread_count: 3 });
    await as(priya, (tx) => tx.query('DELETE FROM app.thread_follows WHERE person_id = $1 AND thread_root_id = $2', [priya.personId, r]));
    expect((await sys(async (tx) => (await tx.query<{ followed: boolean; unread_count: number }>(
      "SELECT followed, unread_count FROM app.read_state WHERE person_id = $1 AND target_type = 'thread' AND target_id = $2", [priya.personId, r])).rows))[0])
      .toEqual({ followed: false, unread_count: 3 });
  });
});


describe('security review fixes (migration 0004)', () => {
  it('a private team channel needs the team: removing someone from it ends their access, their pushes, and re-adding brings it back', async () => {
    const eng = TEAM_IDS.Engineering;
    expect(await visible(rafi)).toContain(ch['eng-leads']);
    const row = await sys(async (tx) => (await tx.query<{ role: string; workspace_id: string }>(
      'DELETE FROM app.team_members WHERE team_id = $1 AND actor_id = $2 RETURNING role, workspace_id', [eng, rafi.actorId])).rows[0]!);
    try {
      expect(await visible(rafi)).not.toContain(ch['eng-leads']);
      expect(await visible(rafi, 'post')).not.toContain(ch['eng-leads']);
      expect(await q(rafi, 'SELECT id FROM app.messages WHERE id = $1', [msg['leads']])).toEqual([]);
      expect((await q(rafi, 'SELECT person_id FROM app.channel_members WHERE channel_id = $1', [ch['eng-leads']])).map((r) => r['person_id'])).toEqual([rafi.personId]);   // only their own row (the policy's first branch)
      const audience = await sys(async (tx) => (await tx.query<{ person_id: string }>('SELECT person_id FROM app.channel_audience($1)', [ch['eng-leads']])).rows.map((r) => r.person_id));
      expect(audience).not.toContain(rafi.personId);
      expect(audience).toContain(omar.personId);
      expect(await visible(rafi)).toContain(ch['dm-nr']);   // a DM has no team: untouched
    } finally {
      await sys((tx) => tx.query('INSERT INTO app.team_members (team_id, actor_id, workspace_id, role) VALUES ($1, $2, $3, $4)', [eng, rafi.actorId, row.workspace_id, row.role]));
    }
    expect(await visible(rafi)).toContain(ch['eng-leads']);
  });

  it('the title of a thread follows its root: deleting or editing the root removes the old text', async () => {
    const root = await sys(async (tx) => (await tx.query<{ id: string }>(
      `INSERT INTO app.messages (workspace_id, channel_id, author_id, body, body_plain) VALUES ($1, $2, $3, 'the launch code is 1234', 'the launch code is 1234') RETURNING id`,
      [omar.workspaceId, ch['eng-general'], nadia.actorId])).rows[0]!.id);
    await as(rafi, (tx) => tx.query(
      `INSERT INTO app.messages (workspace_id, channel_id, author_id, body, body_plain, thread_root_id) VALUES ($1, $2, $3, 'ok', 'ok', $4)`,
      [rafi.workspaceId, ch['eng-general'], rafi.actorId, root]));
    const title = (): Promise<string> => q<{ title: string }>(rafi, 'SELECT title FROM app.threads WHERE root_message_id = $1', [root]).then((r) => r[0]!.title);
    expect(await title()).toBe('the launch code is 1234');
    await as(nadia, (tx) => tx.query("UPDATE app.messages SET body = 'the launch is scheduled', body_plain = 'the launch is scheduled', edited_at = now() WHERE id = $1", [root]));
    expect(await title()).toBe('the launch is scheduled');
    await as(nadia, (tx) => tx.query("UPDATE app.messages SET deleted_at = now(), body_plain = '' WHERE id = $1", [root]));
    expect(await title()).toBe('[deleted]');
  });
});

describe('message_versions: earlier texts of an edited message (migration 0009)', () => {
  const versionsOf = (p: Persona, id: string): Promise<string[]> =>
    q<{ body: string }>(p, 'SELECT body FROM app.message_versions WHERE message_id = $1 ORDER BY id', [id]).then((r) => r.map((x) => x.body));
  const make = (channel: string, author: Persona, text: string): Promise<string> =>
    sys(async (tx) => (await tx.query<{ id: string }>(
      `INSERT INTO app.messages (workspace_id, channel_id, author_id, body, body_plain) VALUES ($1, $2, $3, $4, $4) RETURNING id`,
      [omar.workspaceId, channel, author.actorId, text])).rows[0]!.id);
  const editAs = (p: Persona, id: string, text: string): Promise<unknown> =>
    as(p, (tx) => tx.query('UPDATE app.messages SET body = $2, body_plain = $2, edited_at = now() WHERE id = $1', [id, text]));

  it('an edit by the author keeps the old text, readable exactly by the people who read the message', async () => {
    const id = await make(ch['eng-general']!, nadia, 'old text');
    await editAs(nadia, id, 'new text');
    expect(await versionsOf(rafi, id)).toEqual(['old text']);
    expect(await versionsOf(priya, id)).toEqual(['old text']);
    expect(await versionsOf(sameera, id)).toEqual([]);       // another team
    expect(await versionsOf(lena, id)).toEqual([]);          // a guest whose grant is #eng-releases only
    const priv = await make(ch['eng-leads']!, rafi, 'private old');
    await editAs(rafi, priv, 'private new');
    expect(await versionsOf(rafi, priv)).toEqual(['private old']);
    expect(await versionsOf(nadia, priv)).toEqual([]);       // a channel she is not in
  });

  it('a caller never writes or deletes a version; only the author clears them, and deleting the message drops them', async () => {
    const id = await make(ch['eng-general']!, nadia, 'one');
    await editAs(nadia, id, 'two');
    expect(await code(as(nadia, (tx) => tx.query("INSERT INTO app.message_versions (message_id, channel_id, body, written_at) VALUES ($1, $2, 'forged', now())", [id, ch['eng-general']])))).toBe('42501');
    expect(await code(as(nadia, (tx) => tx.query('DELETE FROM app.message_versions WHERE message_id = $1', [id])))).toBe('42501');
    const clear = (p: Persona): Promise<number> => as(p, async (tx) => (await tx.query<{ n: number }>('SELECT app.message_versions_clear($1) AS n', [id])).rows[0]!.n);
    expect(await clear(rafi)).toBe(0);
    expect(await clear(sameera)).toBe(0);
    expect(await versionsOf(nadia, id)).toEqual(['one']);
    expect(await clear(nadia)).toBe(1);
    expect(await versionsOf(nadia, id)).toEqual([]);
    await editAs(nadia, id, 'three');
    expect(await versionsOf(nadia, id)).toEqual(['two']);
    await as(nadia, (tx) => tx.query("UPDATE app.messages SET deleted_at = now(), body_plain = '' WHERE id = $1", [id]));
    expect(await versionsOf(nadia, id)).toEqual([]);
  });
});

describe('pinned messages (migration 0020)', () => {
  const pinAs = (p: Persona, message: string, channelId: string, by: string = p.actorId): Promise<unknown> =>
    as(p, (tx) => tx.query('INSERT INTO app.message_pins (message_id, workspace_id, channel_id, pinned_by) VALUES ($1, $2, $3, $4)', [message, omar.workspaceId, channelId, by]));

  it('a person who may post pins a message of that channel, as themself only', async () => {
    expect(await code(pinAs(priya, msg['general']!, ch['eng-general']!, rafi.actorId))).toBe('42501');
    // a message they cannot read, claimed for a channel they can post in
    expect(await code(pinAs(priya, msg['leads']!, ch['eng-general']!))).toBe('42501');
    // a message of another channel they can read, claimed for this one
    expect(await code(pinAs(priya, msg['releases']!, ch['eng-general']!))).toBe('42501');
    expect(await code(pinAs(priya, msg['general']!, ch['eng-general']!))).toBeUndefined();
  });

  it('readers see the pins, others do not; a read grant gives no pin; only the post set unpins', async () => {
    expect(await code(pinAs(nadia, msg['releases']!, ch['eng-releases']!))).toBeUndefined();
    expect((await q(lena, 'SELECT message_id FROM app.message_pins')).map((r) => r['message_id'])).toEqual([msg['releases']]);
    expect(await code(pinAs(lena, msg['releases']!, ch['eng-releases']!))).toBe('42501');
    expect(await q(sameera, 'SELECT message_id FROM app.message_pins')).toEqual([]);
    expect((await as(lena, (tx) => tx.query('DELETE FROM app.message_pins WHERE message_id = $1', [msg['releases']]))).rowCount).toBe(0);
    expect((await as(sameera, (tx) => tx.query('DELETE FROM app.message_pins WHERE message_id = $1', [msg['releases']]))).rowCount).toBe(0);
    expect((await as(rafi, (tx) => tx.query('DELETE FROM app.message_pins WHERE message_id = $1', [msg['releases']]))).rowCount).toBe(1);
  });

  it('a private channel and an archived one: a non-member cannot pin, nobody pins in the archive', async () => {
    expect(await code(pinAs(nadia, msg['leads']!, ch['eng-leads']!))).toBe('42501');
    expect(await code(pinAs(rafi, msg['leads']!, ch['eng-leads']!))).toBeUndefined();
    expect(await q(nadia, 'SELECT message_id FROM app.message_pins WHERE channel_id = $1', [ch['eng-leads']])).toEqual([]);
    expect(await code(pinAs(nadia, msg['old']!, ch['eng-old']!))).toBe('42501');
  });
});

describe('message priority (migration 0027)', () => {
  const ackAs = (p: Persona, message: string, channelId: string, person: string = p.personId): Promise<unknown> =>
    as(p, (tx) => tx.query('INSERT INTO app.message_acks (message_id, channel_id, person_id) VALUES ($1, $2, $3)', [message, channelId, person]));
  const nudgeAs = (p: Persona, message: string, channelId: string, round = 0): Promise<unknown> =>
    as(p, (tx) =>
      tx.query("INSERT INTO app.message_nudges (message_id, workspace_id, channel_id, round, next_at) VALUES ($1, $2, $3, $4, now() + interval '5 minutes')", [message, omar.workspaceId, channelId, round]),
    );

  it('a person acknowledges a message of a channel they can read, as themself only', async () => {
    expect(await code(ackAs(priya, msg['general']!, ch['eng-general']!, rafi.personId))).toBe('42501');
    // a message they cannot read
    expect(await code(ackAs(priya, msg['leads']!, ch['eng-leads']!))).toBe('42501');
    // a message of another channel, claimed for this one
    expect(await code(ackAs(priya, msg['releases']!, ch['eng-general']!))).toBe('42501');
    expect(await code(ackAs(priya, msg['general']!, ch['eng-general']!))).toBeUndefined();
    // once only
    expect(await code(ackAs(priya, msg['general']!, ch['eng-general']!))).toBe('23505');
  });

  it('readers see who acknowledged, others do not; a read grant is enough to acknowledge; only the person takes it back', async () => {
    expect(await code(ackAs(lena, msg['releases']!, ch['eng-releases']!))).toBeUndefined();
    expect((await q(rafi, 'SELECT person_id FROM app.message_acks WHERE message_id = $1', [msg['releases']])).map((r) => r['person_id'])).toEqual([lena.personId]);
    expect(await q(sameera, 'SELECT person_id FROM app.message_acks')).toEqual([]);
    expect((await as(rafi, (tx) => tx.query('DELETE FROM app.message_acks WHERE message_id = $1', [msg['releases']]))).rowCount).toBe(0);
    expect((await as(sameera, (tx) => tx.query('DELETE FROM app.message_acks WHERE message_id = $1', [msg['releases']]))).rowCount).toBe(0);
    expect((await as(lena, (tx) => tx.query('DELETE FROM app.message_acks WHERE message_id = $1', [msg['releases']]))).rowCount).toBe(1);
  });

  it('the names behind an acknowledgement come only for messages the caller can read, with the count and whether they pressed it', async () => {
    const names = (p: Persona, ids: string[], limit = 5, newest = true) =>
      q<{ message_id: string; display_name: string; total: number; mine: boolean }>(p, 'SELECT message_id, display_name, total, mine FROM app.message_ack_people($1::uuid[], $2, $3)', [ids, limit, newest]);
    expect(await names(sameera, [msg['general']!])).toEqual([]);
    const seen = await names(rafi, [msg['general']!, msg['leads']!]);
    expect(seen.map((r) => [r.message_id, r.total, r.mine])).toEqual([[msg['general'], 1, false]]);
    expect((await names(priya, [msg['general']!]))[0]).toMatchObject({ total: 1, mine: true });
    expect(await names(rafi, [])).toEqual([]);
  });

  it('the reminder state is the sender\'s first row only; nobody else reads or changes it, the system does', async () => {
    const urgent = await sys(async (tx) => (await tx.query<{ id: string }>(
      `INSERT INTO app.messages (workspace_id, channel_id, author_id, body, body_plain, meta) VALUES ($1, $2, $3, 'urgent text', 'urgent text', $4::jsonb) RETURNING id`,
      [omar.workspaceId, ch['eng-general'], nadia.actorId, JSON.stringify({ priority: { level: 'urgent', ack: false, persistent: true } })],
    )).rows[0]!.id);
    // not the author, not a message that asked for it, not a later round
    expect(await code(nudgeAs(rafi, urgent, ch['eng-general']!))).toBe('42501');
    expect(await code(nudgeAs(nadia, msg['general']!, ch['eng-general']!))).toBe('42501');
    expect(await code(nudgeAs(nadia, urgent, ch['eng-general']!, 3))).toBe('42501');
    expect(await code(nudgeAs(nadia, urgent, ch['eng-general']!))).toBeUndefined();
    // the app role has no read, change or delete of it
    expect(await code(as(nadia, (tx) => tx.query('SELECT 1 FROM app.message_nudges')))).toBe('42501');
    expect(await code(as(nadia, (tx) => tx.query('UPDATE app.message_nudges SET round = 5')))).toBe('42501');
    expect(await code(as(nadia, (tx) => tx.query('DELETE FROM app.message_nudges')))).toBe('42501');
    expect(await sys(async (tx) => (await tx.query('UPDATE app.message_nudges SET round = 1 WHERE message_id = $1', [urgent])).rowCount)).toBe(1);
    expect(await sys(async (tx) => (await tx.query('DELETE FROM app.message_nudges WHERE message_id = $1', [urgent])).rowCount)).toBe(1);
  });
});
