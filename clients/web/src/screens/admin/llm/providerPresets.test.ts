import { LlmProviderKind } from '@manythreads/shared';
import { describe, expect, it } from 'vitest';
import { DEFAULT_PRESET_ID, PRESET_GROUPS, PROVIDER_PRESETS, presetById, presetsIn } from './providerPresets';

describe('provider presets', () => {
  it('have unique ids, real kinds and names the add form accepts', () => {
    const ids = PROVIDER_PRESETS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const p of PROVIDER_PRESETS) {
      expect(LlmProviderKind.options, p.id).toContain(p.kind);
      expect(p.name.length, p.id).toBeLessThanOrEqual(80);
      if (p.id !== 'custom') expect(p.name, p.id).not.toBe('');
    }
  });

  it('give an address that is https (http only for the ones you host) and without a key or a trailing space', () => {
    for (const p of PROVIDER_PRESETS) {
      if (p.apiBase === '') continue;
      const url = new URL(p.apiBase);
      expect(url.username, p.id).toBe('');
      expect(p.apiBase, p.id).toBe(p.apiBase.trim());
      expect(url.protocol, p.id).toBe(p.local ? 'http:' : 'https:');
    }
  });

  it('mark only the providers you host as running inside this deployment', () => {
    expect(PROVIDER_PRESETS.filter((p) => p.local).map((p) => p.group)).toEqual(['Run it yourself', 'Run it yourself', 'Run it yourself']);
    expect(PROVIDER_PRESETS.filter((p) => !p.local && p.group !== 'Run it yourself').every((p) => !p.local)).toBe(true);
  });

  it('need Azure’s own resource address and an API version, and send OpenAI-compatible services through the OpenAI wire format', () => {
    const azure = presetById('azure');
    expect(azure.apiBase).toBe('');
    expect(azure.basePlaceholder).toMatch(/openai\.azure\.com/);
    expect(azure.apiVersion).not.toBe('');
    for (const p of presetsIn('Hosted, OpenAI-compatible')) expect(p.kind, p.id).toBe('openai_compatible');
  });

  it('start on a preset that exists, list every preset in a group, and fall back to the first for an unknown id', () => {
    expect(presetById(DEFAULT_PRESET_ID).id).toBe(DEFAULT_PRESET_ID);
    expect(PRESET_GROUPS.flatMap((g) => presetsIn(g))).toHaveLength(PROVIDER_PRESETS.length);
    expect(presetById('nope').id).toBe(PROVIDER_PRESETS[0]!.id);
  });
});
