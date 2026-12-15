import type { LlmProviderKind } from '@manythreads/shared';

/*
 * Known model providers (owner request, 2026-12-15): choosing one in "Add a provider" fills in the name, the kind, the base URL, the API version, whether it runs inside
 * this deployment and where to get a key, so the admin pastes a key and nothing else. A preset only suggests: every field stays editable, and "Custom" leaves them all empty.
 *
 * Every address below is the provider's own public endpoint as its documentation gives it. Providers that speak the OpenAI wire format are the `openai_compatible` kind (the gateway
 * calls them through the OpenAI client with this base URL); the four with a wire format of their own keep their own kind.
 */

export type PresetGroup = 'Hosted' | 'Hosted, OpenAI-compatible' | 'Run it yourself' | 'Other';

export interface ProviderPreset {
  id: string;
  label: string;
  group: PresetGroup;
  kind: LlmProviderKind;
  /** The name the new provider gets (the admin may change it). */
  name: string;
  /** The base URL the form starts with; empty when the provider has none (its kind's own address is used) or the admin must complete it. */
  apiBase: string;
  /** Shown inside the empty Base URL field when the admin must write it. */
  basePlaceholder?: string;
  apiVersion: string;
  /** Runs inside this deployment, never egress: only the providers the admin hosts. */
  local: boolean;
  /** False for a provider that takes no key (a model you host without one). */
  keyRequired: boolean;
  /** Where the provider hands out a key. */
  keyUrl?: string;
  /** One plain sentence under the form: what to check or change before saving. */
  note?: string;
}

const hosted = (p: Omit<ProviderPreset, 'group' | 'local' | 'keyRequired' | 'apiVersion'> & Partial<Pick<ProviderPreset, 'apiVersion' | 'keyRequired'>>): ProviderPreset => ({
  group: 'Hosted',
  local: false,
  keyRequired: true,
  apiVersion: '',
  ...p,
});

const compatible = (id: string, label: string, apiBase: string, keyUrl: string, note?: string): ProviderPreset => ({
  id,
  label,
  group: 'Hosted, OpenAI-compatible',
  kind: 'openai_compatible',
  name: label,
  apiBase,
  apiVersion: '',
  local: false,
  keyRequired: true,
  keyUrl,
  ...(note ? { note } : {}),
});

const selfHosted = (id: string, label: string, kind: LlmProviderKind, apiBase: string, note: string): ProviderPreset => ({
  id,
  label,
  group: 'Run it yourself',
  kind,
  name: label,
  apiBase,
  apiVersion: '',
  local: true,
  keyRequired: false,
  note,
});

export const PROVIDER_PRESETS: readonly ProviderPreset[] = [
  hosted({ id: 'anthropic', label: 'Anthropic', kind: 'anthropic', name: 'Anthropic', apiBase: 'https://api.anthropic.com', keyUrl: 'https://console.anthropic.com/settings/keys' }),
  hosted({ id: 'openai', label: 'OpenAI', kind: 'openai', name: 'OpenAI', apiBase: 'https://api.openai.com/v1', keyUrl: 'https://platform.openai.com/api-keys' }),
  hosted({
    id: 'google',
    label: 'Google Gemini',
    kind: 'google',
    name: 'Google Gemini',
    apiBase: '',
    keyUrl: 'https://aistudio.google.com/apikey',
    note: 'The address stays empty: the gateway uses Google\'s own.',
  }),
  hosted({
    id: 'azure',
    label: 'Azure OpenAI',
    kind: 'azure',
    name: 'Azure OpenAI',
    apiBase: '',
    basePlaceholder: 'https://YOUR-RESOURCE.openai.azure.com',
    apiVersion: '2024-10-21',
    keyUrl: 'https://portal.azure.com/#view/Microsoft_Azure_ProjectOxford/CognitiveServicesHub/~/OpenAI',
    note: 'Write the address of your own Azure resource. In the model field of an alias, use the name of your deployment.',
  }),
  hosted({
    id: 'bedrock',
    label: 'Amazon Bedrock',
    kind: 'bedrock',
    name: 'Amazon Bedrock',
    apiBase: '',
    keyRequired: false,
    keyUrl: 'https://console.aws.amazon.com/bedrock/home#/api-keys',
    note: 'Bedrock signs its calls with the AWS access set on the gateway; paste a Bedrock API key only if you use one.',
  }),
  compatible('openrouter', 'OpenRouter', 'https://openrouter.ai/api/v1', 'https://openrouter.ai/keys', 'Model names look like anthropic/claude-sonnet-4.'),
  compatible('groq', 'Groq', 'https://api.groq.com/openai/v1', 'https://console.groq.com/keys'),
  compatible('together', 'Together AI', 'https://api.together.xyz/v1', 'https://api.together.ai/settings/api-keys'),
  compatible('mistral', 'Mistral AI', 'https://api.mistral.ai/v1', 'https://console.mistral.ai/api-keys'),
  compatible('deepseek', 'DeepSeek', 'https://api.deepseek.com/v1', 'https://platform.deepseek.com/api_keys'),
  compatible('xai', 'xAI (Grok)', 'https://api.x.ai/v1', 'https://console.x.ai'),
  compatible('fireworks', 'Fireworks AI', 'https://api.fireworks.ai/inference/v1', 'https://fireworks.ai/account/api-keys'),
  compatible('cerebras', 'Cerebras', 'https://api.cerebras.ai/v1', 'https://cloud.cerebras.ai'),
  compatible('perplexity', 'Perplexity', 'https://api.perplexity.ai', 'https://www.perplexity.ai/settings/api'),
  selfHosted('ollama', 'Ollama', 'ollama', 'http://localhost:11434', 'Change localhost to the machine that runs Ollama if it is not this one. Pull the model there first.'),
  selfHosted('vllm', 'vLLM', 'openai_compatible', 'http://localhost:8000/v1', 'Change localhost and the port to where your vLLM server listens.'),
  selfHosted('lmstudio', 'LM Studio', 'openai_compatible', 'http://localhost:1234/v1', 'Change localhost to the machine that runs LM Studio, and start its local server.'),
  {
    id: 'custom',
    label: 'Custom (choose the kind myself)',
    group: 'Other',
    kind: 'openai_compatible',
    name: '',
    apiBase: '',
    basePlaceholder: 'https://models.example.com/v1',
    apiVersion: '',
    local: false,
    keyRequired: false,
  },
];

export const DEFAULT_PRESET_ID = 'anthropic';

export const presetById = (id: string): ProviderPreset => PROVIDER_PRESETS.find((p) => p.id === id) ?? PROVIDER_PRESETS[0]!;

/** The presets of one group, in list order (the select draws one group at a time). */
export const presetsIn = (group: PresetGroup): ProviderPreset[] => PROVIDER_PRESETS.filter((p) => p.group === group);

export const PRESET_GROUPS: readonly PresetGroup[] = ['Hosted', 'Hosted, OpenAI-compatible', 'Run it yourself', 'Other'];
