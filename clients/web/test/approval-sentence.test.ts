import { describe, expect, it } from 'vitest';
import { MEMORY_DIGEST_SEND_TOOL } from '@manythreads/shared';
import { approvalAction, approvalDetail, approvalLine, approvalSentence, needsOpen } from '../src/screens/approvals/sentence';
import { approversLabel, namesLabel, roleWords } from '../src/screens/approvals/ApprovalCard';

const base = { source: 'grant' as const, botName: 'Support responder', requesterName: 'Nadia', summary: '', argsPreview: {} };

describe('what a bot asks of a person (P24)', () => {
  const agent = { ...base, source: 'agent' as const, requesterName: 'Nadia' };
  it('a question the bot asked reads as the question, with the bot named', () => {
    expect(approvalSentence({ ...agent, tool: 'approvals.ask', summary: 'May I delete the old release branches?' })).toBe('Support responder asks: May I delete the old release branches?');
  });
  it('a command the bot\'s program stopped at reads as the bot wanting to run one', () => {
    expect(approvalSentence({ ...agent, requesterName: 'Support responder', tool: 'agent.command', summary: 'Run a command: rm -rf build' })).toBe('Support responder wants to run a command');
    expect(approvalSentence({ ...agent, tool: 'agent.command', summary: 'Run a command: rm -rf build' })).toBe('Nadia asked Support responder to run a command');
  });
});

describe('a request as one sentence', () => {
  it('names who asked, which bot and what for', () => {
    expect(approvalSentence({ ...base, tool: 'email.send', summary: 'email.send · reply to m.okafor', argsPreview: { to: 'm.okafor' } })).toBe('Nadia asked Support responder to send an email to m.okafor');
  });

  it('knows a page that is created and one that is changed', () => {
    expect(approvalAction({ ...base, tool: 'pages.write', argsPreview: { mode: 'create', path: 'pages/a.md' } })).toBe('create the page pages/a.md');
    expect(approvalAction({ ...base, tool: 'pages.write', argsPreview: { mode: 'replace', path: 'pages/a.md' } })).toBe('change the page pages/a.md');
    expect(approvalAction({ ...base, tool: 'pages.write', argsPreview: {} })).toBe('change a page');
  });

  it('leaves the target out when the preview has none, and clips a long one', () => {
    expect(approvalAction({ ...base, tool: 'email.send', argsPreview: {} })).toBe('send an email');
    const long = approvalAction({ ...base, tool: 'files.delete', argsPreview: { path: 'x'.repeat(200) } });
    expect(long.length).toBeLessThan(80);
    expect(long.endsWith('…')).toBe(true);
  });

  it('gives an unknown tool a plain sentence, with what the summary says it is about', () => {
    expect(approvalAction({ ...base, tool: 'crm.merge', summary: 'crm.merge · Acme and Acme Ltd' })).toBe('use the crm merge tool (Acme and Acme Ltd)');
    expect(approvalAction({ ...base, tool: 'crm.merge', summary: 'crm.merge' })).toBe('use the crm merge tool');
  });

  it('says a held message is going to the model, whatever the tool is called', () => {
    expect(approvalAction({ ...base, source: 'dlp', tool: 'llm.call' })).toBe('send a message to the model');
    expect(approvalAction({ ...base, source: 'dlp', tool: 'something.new' })).toBe('send a message to the model');
  });

  it('reads right when the bot asked for itself, or no bot is named', () => {
    expect(approvalSentence({ ...base, requesterName: 'Support responder', tool: 'email.send', argsPreview: { to: 'a@b.c' } })).toBe('Support responder wants to send an email to a@b.c');
    expect(approvalSentence({ ...base, botName: null, tool: 'files.write', argsPreview: { path: 'a.md' } })).toBe('Nadia asked a bot to write the file a.md');
  });

  it('does not describe a memory-sharing request as a bot call', () => {
    expect(approvalSentence({ ...base, botName: null, tool: MEMORY_DIGEST_SEND_TOOL, summary: 'Send the Monday digest' })).toBe('Nadia asked: Send the Monday digest');
  });

  it('never throws on odd input: a tool named like an object method, a missing preview or summary', () => {
    expect(approvalAction({ ...base, tool: 'constructor' })).toBe('use the constructor tool');
    expect(approvalAction({ ...base, tool: 'toString', argsPreview: {} })).toBe('use the toString tool');
    const odd = { ...base, tool: 'email.send', argsPreview: null as never, summary: undefined as never, requesterName: undefined as never };
    expect(approvalSentence(odd)).toBe('Support responder wants to send an email');
    expect(approvalAction({ ...odd, tool: 'crm.merge' })).toBe('use the crm merge tool');
  });
});

describe('the list line and the Open rule (review round)', () => {
  const ask = { ...base, source: 'agent' as const, tool: 'approvals.ask' };
  it('a long ask reads from its one-line summary in a list, an aria-label or a live region, never from the whole question', () => {
    const question = `Can the owner resolve this? ${'It is needed for every release. '.repeat(100)}`;
    const line = approvalLine({ ...ask, summary: `${question.slice(0, 299)}…`, argsPreview: { question } });
    expect(line.length).toBeLessThanOrEqual(330);
    expect(line.startsWith('Support responder asks: Can the owner resolve this?')).toBe(true);
    expect(approvalLine({ ...base, tool: 'email.send', summary: 'email.send', argsPreview: { to: 'm.okafor' } })).toBe('Nadia asked Support responder to send an email to m.okafor');
  });
  it('an ask with details or a command, or a cut-short preview, is read before it is answered: the list shows Open', () => {
    expect(needsOpen({ ...ask, argsTruncated: false, argsPreview: { question: 'Deploy?' } })).toBe(false);
    expect(needsOpen({ ...ask, argsTruncated: false, argsPreview: { question: 'Deploy?', details: 'one line of context' } })).toBe(true);
    expect(needsOpen({ ...ask, argsTruncated: false, argsPreview: { command: 'rm -rf build' } })).toBe(true);
    expect(needsOpen({ ...ask, argsTruncated: false, argsPreview: { question: 'Deploy?', details: '   ' } })).toBe(false);
    expect(needsOpen({ ...base, argsTruncated: true, argsPreview: {} })).toBe(true);
    // a platform approval with a field called details is not a bot's ask
    expect(needsOpen({ ...base, argsTruncated: false, argsPreview: { details: 'x' } })).toBe(false);
  });
});

describe('the second line of a list row (P42-04)', () => {
  it('shows the first line of a command, so two commands can be told apart without opening either', () => {
    const a = approvalDetail({ tool: 'agent.command', argsPreview: { command: 'git push origin main\n--force' }, channelName: 'dev' });
    const b = approvalDetail({ tool: 'agent.command', argsPreview: { command: 'rm -rf build' }, channelName: 'dev' });
    expect(a).toEqual({ text: 'git push origin main', code: true, place: '#dev' });
    expect(b.text).toBe('rm -rf build');
    expect(a.text).not.toBe(b.text);
  });

  it('shows the first line of a question\'s details, and the channel for every request', () => {
    expect(approvalDetail({ tool: 'approvals.ask', argsPreview: { question: 'May I?', details: '\n\nThe old branches are release-1, release-2.\nAll merged.' }, channelName: null })).toEqual({ text: 'The old branches are release-1, release-2.', code: false, place: '' });
    expect(approvalDetail({ tool: 'pages.write', argsPreview: { path: 'pages/a.md' }, channelName: 'releases' })).toEqual({ text: '', code: false, place: '#releases' });
    expect(approvalDetail({ tool: 'pages.write', argsPreview: {}, channelName: null })).toEqual({ text: '', code: false, place: '' });
  });

  it('cuts a long command to one line', () => {
    expect(approvalDetail({ tool: 'agent.command', argsPreview: { command: 'x'.repeat(400) }, channelName: null }).text.length).toBeLessThanOrEqual(120);
  });
});

describe('a sentence for every tool that can wait (P42-04)', () => {
  const tools = [
    'email.send', 'email.draft', 'email.read', 'files.write', 'files.delete', 'files.read', 'files.search', 'pages.write', 'messages.post', 'messages.update', 'memory.write', 'memory.retain', 'proposals.propose',
    'meetings.write_notes', 'boards.ensure', 'inbox.drop', 'kubernetes.get', 'ssh.run', 'surface.render', 'answer.post', 'tasks.create', 'tasks.complete', 'tasks.deploy', 'tasks.pull_request', 'tasks.handoff',
    'tasks.test_site', 'tasks.commit_identity', 'agent.command', 'llm.call',
  ];
  it('says each in words, with no dotted tool name in it', () => {
    for (const tool of tools) {
      const words = approvalAction({ ...base, tool, summary: `${tool} · something`, argsPreview: {} });
      expect(words, tool).not.toMatch(/\b[a-z_]+\.[a-z_]+\b/);
      expect(words, tool).not.toContain(tool);
    }
  });
  it('names what it touches when the preview says', () => {
    expect(approvalAction({ ...base, tool: 'tasks.pull_request', argsPreview: { title: 'Fix the build' } })).toBe('open the pull request “Fix the build”');
    expect(approvalAction({ ...base, tool: 'ssh.run', argsPreview: { host: 'build-1' } })).toBe('run a command on build-1');
  });
});

describe('who a question waits for, in words (P42-04)', () => {
  const scope = (over: Partial<Parameters<typeof approversLabel>[0]> = {}): Parameters<typeof approversLabel>[0] => ({ roles: [], people: [], leads: false, ...over }) as never;
  it('never prints a role tag as stored', () => {
    expect(roleWords('role:on-call')).toBe('on-call');
    expect(approversLabel(scope({ roles: ['role:on-call'] }))).toBe('on-call');
    expect(approversLabel(scope({ roles: ['role:on-call'], leads: true }))).toBe('on-call, the team’s leads');
  });
  it('puts the people first, with the role in brackets', () => {
    expect(approversLabel(scope({ roles: ['role:on-call'] }), () => undefined, { names: ['Nadia', 'Omar'], total: 2 })).toBe('Nadia and Omar (on-call)');
    expect(approversLabel(scope({ leads: true }), () => undefined, { names: ['Rafi'], total: 1 })).toBe('Rafi');
  });
  it('counts the rest when more than the four names come', () => {
    expect(namesLabel(['A', 'B', 'C', 'D'], 6)).toBe('A, B, C, D and 2 others');
    expect(namesLabel(['A', 'B', 'C', 'D'], 5)).toBe('A, B, C, D and 1 other');
    expect(namesLabel(['A', 'B'], 2)).toBe('A and B');
    expect(namesLabel([], 0)).toBe('');
  });
});

