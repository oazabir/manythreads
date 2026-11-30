import { extensionOf } from '@manythreads/shared';
import { baseName } from './mime';

// Which highlighting language a file gets (the names highlight.js knows). A plain table: the highlighter itself loads with the code viewer.

export const LANGUAGE_BY_EXT: Readonly<Record<string, string>> = {
  ts: 'typescript', tsx: 'typescript', mts: 'typescript', cts: 'typescript', js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript',
  json: 'json', jsonc: 'json', json5: 'json', yaml: 'yaml', yml: 'yaml', toml: 'ini', ini: 'ini', env: 'bash', properties: 'properties',
  css: 'css', scss: 'scss', less: 'less', html: 'xml', htm: 'xml', xml: 'xml', xsd: 'xml', xsl: 'xml', plist: 'xml', vue: 'xml', svelte: 'xml', astro: 'xml',
  py: 'python', go: 'go', rs: 'rust', sh: 'bash', bash: 'bash', zsh: 'bash', fish: 'bash', ps1: 'powershell', psm1: 'powershell', bat: 'plaintext', cmd: 'plaintext',
  sql: 'sql', diff: 'diff', patch: 'diff', c: 'c', h: 'c', cpp: 'cpp', cc: 'cpp', cxx: 'cpp', hpp: 'cpp', hh: 'cpp', cs: 'csharp', java: 'java',
  kt: 'kotlin', kts: 'kotlin', swift: 'swift', rb: 'ruby', php: 'php', pl: 'perl', pm: 'perl', lua: 'lua', r: 'r', scala: 'scala', dart: 'dart',
  m: 'objectivec', mm: 'objectivec', vb: 'vbnet', ex: 'elixir', exs: 'elixir', hs: 'haskell', clj: 'clojure', cljs: 'clojure', gradle: 'gradle', groovy: 'groovy',
  mk: 'makefile', cmake: 'cmake', dockerfile: 'dockerfile', proto: 'protobuf', graphql: 'graphql', gql: 'graphql', tex: 'latex',
  tf: 'plaintext', hcl: 'plaintext', zig: 'plaintext', nim: 'plaintext', erl: 'plaintext', hrl: 'plaintext', ml: 'plaintext', fs: 'plaintext',
};

/** Files known by their whole name (lower case). */
const BY_NAME: Readonly<Record<string, string>> = {
  dockerfile: 'dockerfile', containerfile: 'dockerfile', makefile: 'makefile', gnumakefile: 'makefile', gemfile: 'ruby', rakefile: 'ruby', 'cmakelists.txt': 'cmake',
  jenkinsfile: 'groovy', '.bashrc': 'bash', '.zshrc': 'bash', '.profile': 'bash', '.bash_profile': 'bash', '.env': 'bash', '.gitconfig': 'ini', '.editorconfig': 'ini',
  '.npmrc': 'ini', 'nginx.conf': 'nginx',
};

/** The language of a script by its first line (`#!/usr/bin/env python3`). */
const BY_SHEBANG: ReadonlyArray<readonly [RegExp, string]> = [
  [/python/, 'python'], [/\b(bash|sh|zsh|dash)\b/, 'bash'], [/\b(node|deno|bun)\b/, 'javascript'], [/ruby/, 'ruby'], [/perl/, 'perl'],
];

export function languageFor(path: string, text = ''): string | null {
  const name = baseName(path).toLowerCase();
  const known = BY_NAME[name] ?? (name.startsWith('.env.') ? 'bash' : name.startsWith('dockerfile.') ? 'dockerfile' : LANGUAGE_BY_EXT[extensionOf(path)]);
  if (known) return known === 'plaintext' ? null : known;
  const first = text.startsWith('#!') ? text.slice(0, text.indexOf('\n') >>> 0) : '';
  return first ? (BY_SHEBANG.find(([re]) => re.test(first))?.[1] ?? null) : null;
}
