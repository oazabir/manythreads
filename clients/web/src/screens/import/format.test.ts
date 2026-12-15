import { describe, expect, it } from 'vitest';
import { IMPORT_STEPS, SOURCE_HELP, SOURCE_TYPES, STATUS_TONE, STATUS_WORDS, stepNow, uploadProblem } from './format';

const file = (name: string, size = 1000) => ({ name, size });

describe('import steps and validation', () => {
  it('shows three steps: upload, review the dry run, start', () => {
    expect(IMPORT_STEPS.map((s) => s.id)).toEqual(['upload', 'review', 'start']);
    expect(IMPORT_STEPS[2]!.text).toMatch(/cannot be undone/);
  });
  it('points at the next step from the newest runs', () => {
    expect(stepNow([])).toBe('upload');
    expect(stepNow([{ status: 'done' }])).toBe('upload');
    expect(stepNow([{ status: 'uploaded' }])).toBe('review');
    expect(stepNow([{ status: 'analysed' }, { status: 'done' }])).toBe('start');
  });
  it('names what is missing instead of leaving Upload off', () => {
    expect(uploadProblem('slack', null, 'engineering')).toMatch(/Choose the export file first/);
    expect(uploadProblem('slack', file('x.zip'), '')).toBe('Choose the team the channels go into.');
    expect(uploadProblem('slack', file('x.zip'), 'engineering')).toBeNull();
  });
  it('refuses the wrong kind of file for the source', () => {
    expect(uploadProblem('slack', file('x.jsonl'), 'engineering')).toMatch(/does not look right/);
    expect(uploadProblem('mattermost', file('x.jsonl'), 'engineering')).toBeNull();
    expect(uploadProblem('slack', file('x.zip', 0), 'engineering')).toBe('That file is empty.');
  });
  it('gives each source its own hint', () => {
    expect(SOURCE_HELP.slack).not.toBe(SOURCE_HELP.mattermost);
    expect(SOURCE_HELP.mattermost).toMatch(/mmctl/);
  });
  it('names the file types the drop zone takes, per source', () => {
    expect(SOURCE_TYPES.slack).toBe('a .zip file');
    expect(SOURCE_TYPES.mattermost).toMatch(/\.jsonl/);
    expect(uploadProblem('slack', file('x.zip'), 'engineering')).toBeNull();
  });
  it('has a word and a tone for every status', () => {
    expect(Object.keys(STATUS_TONE).sort()).toEqual(Object.keys(STATUS_WORDS).sort());
  });
});
