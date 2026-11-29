import { randomUUID } from 'node:crypto';
import { ActorId, TeamId, WorkspaceId, parseEvent } from '@manythreads/shared';
import { createTestDatabase, dropTestDatabase, type TestDatabase } from '@manythreads/test-utils';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CapabilityBroker,
  CapabilityError,
  CapabilityRegistry,
  createSystemPool,
  createDbGrantSource,
  createEventAuditSink,
  createGrant,
  withSystem,
  type Actor,
  type DenialRecord,
  type GrantSource,
} from '../src/index.ts';

const workspaceId = WorkspaceId.parse(randomUUID());
const bot = (trigger?: string): Actor => ({
  kind: 'bot',
  id: ActorId.parse(randomUUID()),
  workspaceId,
  ...(trigger ? { trigger } : {}),
});
const person: Actor = { kind: 'person', id: ActorId.parse(randomUUID()), workspaceId };

function setup(granted: string[] = [], approval: string[] = []) {
  const registry = new CapabilityRegistry();
  for (const name of ['files.read', 'files.write', 'files.delete', 'files.move', 'pages.write', 'memory.write', 'tasks.claim', 'gmail.read']) {
    registry.register({ name, destructive: false, plugin: 'test' });
  }
  registry.register({ name: 'files.purge', destructive: true, plugin: 'test' });
  const grants: GrantSource = {
    find: (_actor, capability) =>
      Promise.resolve(
        granted.includes(capability) ? { needsApproval: approval.includes(capability), constraints: {} } : undefined,
      ),
  };
  const denials: DenialRecord[] = [];
  const broker = new CapabilityBroker({ registry, grants, audit: (d) => void denials.push(d) });
  return { registry, broker, denials };
}

describe('broker: a capability every bot has (default)', () => {
  it('is allowed with no allowlist entry, for a bot on any trigger; a bot entry of its own still decides (needsApproval)', async () => {
    const registry = new CapabilityRegistry();
    registry.register({ name: 'approvals.ask', destructive: false, default: true, plugin: 'test' });
    registry.register({ name: 'tasks.claim', destructive: false, plugin: 'test' });
    let entry: { needsApproval: boolean; constraints: Record<string, unknown> } | undefined = undefined;
    const broker = new CapabilityBroker({ registry, grants: { find: (_a, c) => Promise.resolve(c === 'approvals.ask' ? entry : undefined) }, audit: () => undefined });
    expect(await broker.check(bot('routine'), 'approvals.ask')).toMatchObject({ allowed: true, needsApproval: false });
    expect(await broker.authorize(bot('mention'), 'approvals.ask')).toMatchObject({ allowed: true, needsApproval: false });
    // the flag opens only the one capability: every other still needs its entry
    expect((await broker.check(bot('mention'), 'tasks.claim')).allowed).toBe(false);
    entry = { needsApproval: true, constraints: {} };
    expect(await broker.check(bot('mention'), 'approvals.ask')).toMatchObject({ allowed: true, needsApproval: true });
  });
});

describe('broker: path guard (bot actors)', () => {
  const all = ['files.write', 'files.delete', 'files.move', 'pages.write'];
  const guarded = [
    'bots/x/BOT.md',
    'bots/x',
    'bots',
    // PLAN P5-23 criterion 13: the platform files a bot must never write itself
    'bots/coder/lessons.md',
    'bots/coder/memory.md',
    'bots/coder/people/00000000-0000-7000-8000-0000000d0002.md',
    'bots/brain/people/00000000-0000-7000-8000-0000000d0002.md',
    'TEAM.md',
    'skills/x',
    'skills/x/SKILL.md',
    'routines/x.yaml',
    './bots/x/BOT.md',
    '/TEAM.md',
    'pages/../bots/x',
    'pages/a/../../skills/y',
    'pages//../routines/z.yaml',
    '../bots/x',
    'pages/../../bots/x',
    'bots\\x\\BOT.md',
    '%62ots/x',
    'pages/%2e%2e/bots/x',
    'pages/..%2fbots/x',
    'Bots/x.md',
    'team.md',
    'TEAM.MD',
    'Skills/x',
    'TEAM.md.',
    // PLAN P5-25: bots write memory only through memory.write; inbox/ is never a repo path
    'memory/facts/x.md',
    'memory/index.md',
    'memory/journal/2026-10-14.md',
    'Memory/facts/x.md',
    'inbox/x',
    'inbox/drop.md',
    'Inbox/x.md',
    'pages/%252e%252e/bots/x',
    '%2e/./TEAM.md',
  ];

  for (const capability of all) {
    it.each(guarded)(`denies ${capability} on %s, and logs it`, async (path) => {
      const { broker, denials } = setup(all);
      const d = await broker.authorize(bot('conversation'), capability, { path });
      expect(d.allowed, d.reason).toBe(false);
      expect(d.needsApproval).toBe(false);
      expect(denials).toHaveLength(1);
      expect(denials[0]).toMatchObject({ capability, actorKind: 'bot', path });
    });
  }

  it('denies a grant-holding bot moving a page into a guarded folder (destination checked)', async () => {
    const { broker } = setup(all);
    const d = await broker.authorize(bot('conversation'), 'files.move', { path: 'pages/a.md', paths: ['skills/a.md'] });
    expect(d.allowed).toBe(false);
  });

  it('denies a write with no path (fail closed)', async () => {
    const { broker } = setup(all);
    expect((await broker.authorize(bot('conversation'), 'files.write')).allowed).toBe(false);
  });

  it('offers a granted mutation at grant level (`check`), while `authorize` still requires the path', async () => {
    const { broker, denials } = setup(['pages.write']);
    // The listing question — may this run ever call the tool? — is answered at grant level: a listing has no input
    // yet, so the path guard cannot run, and running it here would hide every mutation from every listing.
    expect(await broker.check(bot('conversation'), 'pages.write')).toEqual({ allowed: true, reason: 'granted', needsApproval: false });
    expect(await broker.check(bot('conversation'), 'files.write')).toEqual({
      allowed: false,
      reason: `no grant for "files.write" in the actor's allowlist`,
      needsApproval: false,
    });
    // A denial from a listing is not audited: offering a tool is not a request to use it.
    expect(denials).toHaveLength(0);

    // The call still cannot run without its path, and the path itself is judged as ever.
    expect((await broker.authorize(bot('conversation'), 'pages.write')).allowed).toBe(false);
    expect((await broker.authorize(bot('conversation'), 'pages.write', { path: 'bots/x/BOT.md' })).allowed).toBe(false);
    expect((await broker.authorize(bot('conversation'), 'pages.write', { path: 'pages/x.md' })).allowed).toBe(true);
  });

  it.each(['pages/x.md', 'pages/../pages/x.md', './pages/x.md', 'docs/bots/x.md', 'docs/TEAM.md'])(
    'allows a granted write to %s (only the guarded roots)',
    async (path) => {
      const { broker, denials } = setup(all);
      const d = await broker.authorize(bot('conversation'), 'files.write', { path });
      expect(d).toEqual({ allowed: true, reason: 'granted', needsApproval: false });
      expect(denials).toHaveLength(0);
    },
  );

  it('does not guard reads of bots/', async () => {
    const { broker } = setup(['files.read']);
    expect((await broker.authorize(bot('conversation'), 'files.read', { path: 'bots/x/BOT.md' })).allowed).toBe(true);
  });

  it('only bots are guarded: system and person actors are not subject to the bot path guard', async () => {
    const { broker } = setup();
    const system: Actor = { kind: 'system', id: ActorId.parse(randomUUID()), workspaceId };
    expect((await broker.authorize(system, 'files.write', { path: 'bots/x/BOT.md' })).allowed).toBe(true);
    expect((await broker.authorize(person, 'files.write', { path: 'bots/x/BOT.md' })).allowed).toBe(true);
  });
});

describe('broker: the memory.write path guard (PLAN P5-26)', () => {
  const allowed = ['memory/facts/cache-ttl.md', 'memory/decisions/2026-10-01-cache.md', 'memory/a.md', './memory/b.md', 'memory/facts/../notes.md'];

  it.each(allowed)('allows memory.write to a concept path %s', async (path) => {
    const { broker, denials } = setup(['memory.write']);
    expect(await broker.authorize(bot('conversation'), 'memory.write', { path })).toEqual({
      allowed: true,
      reason: 'granted',
      needsApproval: false,
    });
    expect(denials).toHaveLength(0);
  });

  const refused = [
    // the platform's own two files, and the shared subtree a bot never writes (P5-25)
    'memory/index.md',
    'memory/log.md',
    'memory/shared/glossary.md',
    'memory/shared/deep/x.md',
    // only concepts: memory/**.md
    'memory/facts/notes.txt',
    'memory/facts/x.md.bak',
    'memory/facts',
    'memory/readme',
    // a memory.write is confined to memory/**: no page, no bot file, no route around the guard
    'pages/x.md',
    'docs/x.md',
    'TEAM.md',
    'bots/x/BOT.md',
    'inbox/drop.md',
    'memory/../pages/x.md',
    '../memory/x.md',
    'memory/%2e%2e/shared/x.md',
  ];

  it.each(refused)('denies memory.write on %s, and logs it', async (path) => {
    const { broker, denials } = setup(['memory.write']);
    const d = await broker.authorize(bot('conversation'), 'memory.write', { path });
    expect(d.allowed, d.reason).toBe(false);
    expect(d.needsApproval).toBe(false);
    expect(denials).toHaveLength(1);
    expect(denials[0]).toMatchObject({ capability: 'memory.write', actorKind: 'bot', path });
  });

  it('a files.write grant is still no way into memory/, and memory.write is no way into a page', async () => {
    expect((await setup(['files.write']).broker.authorize(bot('conversation'), 'files.write', { path: 'memory/facts/x.md' })).allowed).toBe(false);
    expect((await setup(['memory.write']).broker.authorize(bot('conversation'), 'memory.write', { path: 'pages/x.md' })).allowed).toBe(false);
  });
});

describe('broker: allowlist, person scope, approvals', () => {
  it('denies a bot with no grant', async () => {
    const { broker, denials } = setup();
    const d = await broker.authorize(bot('conversation'), 'tasks.claim');
    expect(d).toMatchObject({ allowed: false });
    expect(d.reason).toMatch(/no grant/);
    expect(denials).toHaveLength(1);
  });

  it('denies unknown capabilities, even for a bot that has a grant row', async () => {
    const { broker } = setup(['nope.nothing']);
    const d = await broker.authorize(bot('conversation'), 'nope.nothing');
    expect(d.allowed).toBe(false);
    expect(d.reason).toMatch(/unknown capability/);
  });

  it('surfaces needsApproval from the grant', async () => {
    const { broker } = setup(['tasks.claim'], ['tasks.claim']);
    expect(await broker.authorize(bot('conversation'), 'tasks.claim')).toEqual({
      allowed: true,
      reason: 'granted',
      needsApproval: true,
    });
  });

  it('does not ask again for the one call a person approved, and for nothing else', async () => {
    const { broker } = setup(['tasks.claim', 'pages.write'], ['tasks.claim', 'pages.write']);
    const approved: Actor = { ...bot('conversation'), approvedCapability: 'tasks.claim' };
    expect(await broker.authorize(approved, 'tasks.claim')).toEqual({ allowed: true, reason: 'granted', needsApproval: false });
    // any other flagged capability of the same transaction still waits
    expect(await broker.authorize(approved, 'pages.write', { path: 'pages/x.md' })).toMatchObject({ allowed: true, needsApproval: true });
    // and an approval waives the flag, not the rest: no grant is still no grant
    const { broker: bare } = setup([], []);
    expect((await bare.authorize(approved, 'tasks.claim')).allowed).toBe(false);
  });

  it.each(['routine', 'heartbeat', 'task_assigned', 'inbox', 'webhook', 'channel_message', 'drop', undefined])(
    'denies person:* for trigger %s',
    async (trigger) => {
      const { broker, denials } = setup(['person:*', 'gmail.read']);
      for (const request of [
        broker.authorize(bot(trigger), 'person:*'),
        broker.authorize(bot(trigger), 'gmail.read', { constraints: { scope: 'person:*' } }),
      ]) {
        const d = await request;
        expect(d.allowed).toBe(false);
        expect(d.reason).toMatch(/conversation and mention/);
      }
      expect(denials).toHaveLength(2);
    },
  );

  it.each(['conversation', 'mention'])('allows person:* for trigger %s when granted', async (trigger) => {
    const { broker } = setup(['person:*']);
    expect((await broker.authorize(bot(trigger), 'person:*')).allowed).toBe(true);
    expect((await broker.authorize(bot(trigger), 'gmail.read', { constraints: { scope: 'person:*' } })).allowed).toBe(true);
  });

  it('takes the trigger from the context over the actor', async () => {
    const { broker } = setup(['person:*']);
    expect((await broker.authorize(bot('conversation'), 'person:*', { trigger: 'routine' })).allowed).toBe(false);
  });

  it('never allows a destructive capability to a bot, even with a stale grant row', async () => {
    const { broker } = setup(['files.purge']);
    const d = await broker.authorize(bot('conversation'), 'files.purge', { path: 'pages/x.md' });
    expect(d.allowed).toBe(false);
    expect(d.reason).toMatch(/destructive/);
  });

  it('a failing audit sink does not turn a deny into an allow', async () => {
    const { registry } = setup();
    const broker = new CapabilityBroker({
      registry,
      grants: { find: () => Promise.resolve(undefined) },
      audit: () => Promise.reject(new Error('sink down')),
    });
    expect((await broker.authorize(bot('conversation'), 'tasks.claim')).allowed).toBe(false);
  });
});

describe('broker: preview (PLAN P7-07, the Workshop replay)', () => {
  it('answers exactly as the door does, and leaves no denial behind', async () => {
    const { broker, denials } = setup(['files.write', 'tasks.claim'], ['tasks.claim']);
    const actor = bot('conversation');
    // the same decision as `authorize`, for a denial, a grant that waits for a person, a guarded path and a mutation with no path
    for (const [capability, context] of [
      ['gmail.read', {}],
      ['tasks.claim', {}],
      ['files.write', { path: 'bots/x/BOT.md' }],
      ['files.write', {}],
      ['files.write', { path: 'docs/notes.md' }],
      ['files.purge', {}],
    ] as const) {
      const asked = await broker.preview(actor, capability, context);
      const door = await broker.authorize(actor, capability, context);
      expect(asked, capability).toEqual(door);
    }
    const afterDoor = denials.length;
    expect(afterDoor).toBeGreaterThan(0);
    // asking again through preview adds nothing to the audit trail
    await broker.preview(actor, 'gmail.read');
    await broker.preview(actor, 'files.write', { path: 'bots/x/BOT.md' });
    expect(denials).toHaveLength(afterDoor);
  });
});

describe('capability registry and grants', () => {
  it('rejects destructive and unknown capabilities at grant time', () => {
    const { registry } = setup();
    expect(() => registry.assertGrantable(['tasks.claim', 'person:*'])).not.toThrow();
    expect(() => registry.assertGrantable(['files.purge'])).toThrow(/files\.purge.*destructive/);
    expect(() => registry.assertGrantable(['nope.nothing'])).toThrow(CapabilityError);
  });

  it('rejects malformed names and duplicates', () => {
    const { registry } = setup();
    expect(() => registry.register({ name: 'NotValid', destructive: false, plugin: 'x' })).toThrow(/namespace\.verb/);
    expect(() => registry.register({ name: 'tasks.claim', destructive: false, plugin: 'x' })).toThrow(/already registered/);
  });
});

describe('broker with Postgres grants and the event audit sink', () => {
  let db: TestDatabase;
  let pool: ReturnType<typeof createSystemPool>;
  beforeAll(async () => {
    db = await createTestDatabase();
    pool = createSystemPool(db.systemUrl, 4);
  }, 60_000);
  afterAll(async () => {
    await pool?.end();
    if (db) await dropTestDatabase(db);
  }, 60_000);

  it('createGrant refuses destructive grants before writing; allowed grants authorize; denials emit an event', async () => {
    const { registry } = setup();
    const botActor = bot('conversation');
    const teamId = TeamId.parse(randomUUID());
    const opts = { pool };
    await withSystem(
      (tx) =>
        tx.query('INSERT INTO app.actors (id, kind, workspace_id, ref_id) VALUES ($1, $2, $3, $4)', [
          botActor.id,
          'bot',
          workspaceId,
          randomUUID(),
        ]),
      opts,
    );
    await expect(
      withSystem((tx) => createGrant(tx, registry, { teamId, actorId: botActor.id, capability: 'files.purge' }), opts),
    ).rejects.toThrow(/destructive/);
    await withSystem(
      (tx) =>
        createGrant(tx, registry, { teamId, actorId: botActor.id, capability: 'tasks.claim', needsApproval: true }),
      opts,
    );

    // The emit function is the kernel's `emit(tx, event)`; a recording stub keeps this test independent of it.
    const emitted: Record<string, unknown>[] = [];
    const broker = new CapabilityBroker({
      registry,
      grants: createDbGrantSource({ pool }),
      audit: createEventAuditSink(
        (_tx, event) => {
          emitted.push(event);
          return Promise.resolve();
        },
        { withTx: (fn) => withSystem(fn, opts) },
      ),
    });
    expect(await broker.authorize(botActor, 'tasks.claim')).toMatchObject({ allowed: true, needsApproval: true });
    const denied = await broker.authorize(botActor, 'files.write', { path: 'TEAM.md' });
    expect(denied.allowed).toBe(false);
    expect(emitted).toHaveLength(1);
    // The event we emit is a valid registry event (parseEvent throws, naming the field, if not).
    expect(parseEvent(emitted[0])).toMatchObject({ type: 'kernel.capability.denied', capability: 'files.write', path: 'TEAM.md' });
  });

  it('answers every capability as `check` does (exact entry, namespace entry, refusal, default, person scope), with one query', async () => {
    const registry = new CapabilityRegistry();
    for (const name of ['files.read', 'files.write', 'pages.write', 'pages.read', 'tasks.claim', 'gmail.read', 'memory.write']) {
      registry.register({ name, destructive: false, plugin: 'test' });
    }
    registry.register({ name: 'files.purge', destructive: true, plugin: 'test' });
    registry.register({ name: 'approvals.ask', destructive: false, default: true, plugin: 'test' });
    const listed: Actor = { kind: 'bot', id: ActorId.parse(randomUUID()), workspaceId };
    const opts = { pool };
    await withSystem((tx) => tx.query('INSERT INTO app.actors (id, kind, workspace_id, ref_id) VALUES ($1, $2, $3, $4)', [listed.id, 'bot', workspaceId, randomUUID()]), opts);
    const teamId = TeamId.parse(randomUUID());
    await withSystem(async (tx) => {
      // inserted as the BOT.md loader writes them: a namespace entry, an exact one beside it, one that needs a person
      for (const [capability, needsApproval] of [['files.*', false], ['pages.*', true], ['pages.read', false], ['tasks.claim', true], ['person:*', false]] as const) {
        await tx.query('INSERT INTO app.capability_grants (team_id, actor_id, capability, needs_approval, constraints) VALUES ($1, $2, $3, $4, $5)', [teamId, listed.id, capability, needsApproval, '{}']);
      }
    }, opts);

    let queries = 0;
    const db = createDbGrantSource({ pool });
    const grants: GrantSource = {
      find: (a, c) => {
        queries += 1;
        return db.find(a, c);
      },
      snapshot: (a) => {
        queries += 1;
        return db.snapshot!(a);
      },
    };
    const broker = new CapabilityBroker({ registry, grants, audit: () => undefined });
    const asked = [...registry.list().map((c) => c.name), 'nothing.at_all', 'person:*'];
    for (const trigger of ['mention', 'routine']) {
      for (const context of [{ trigger }, { trigger, constraints: { scope: 'person:*' } }]) {
        queries = 0;
        const check = await broker.checker(listed);
        const together = [];
        for (const name of asked) together.push([name, await check(name, context)]);
        expect(queries).toBe(1);
        const apart = [];
        for (const name of asked) apart.push([name, await broker.check(listed, name, context)]);
        expect(together).toEqual(apart);
      }
    }
    const check = await broker.checker(listed);
    expect(await check('files.write')).toMatchObject({ allowed: true, needsApproval: false });
    expect(await check('pages.write')).toMatchObject({ allowed: true, needsApproval: true });
    expect(await check('pages.read')).toMatchObject({ allowed: true, needsApproval: false });
    expect((await check('files.purge')).allowed).toBe(false);
    expect((await check('gmail.read')).allowed).toBe(false);
    // a picture of one moment: the next one sees an entry that was taken away
    await withSystem((tx) => tx.query("DELETE FROM app.capability_grants WHERE actor_id = $1 AND capability = 'files.*'", [listed.id]), opts);
    expect((await (await broker.checker(listed))('files.write')).allowed).toBe(false);
  });
});
