import { Fragment, useState } from 'react';
import { LLM_ALIASES, LLM_TESTABLE_ALIASES, type LlmAlias, type LlmAliasName, type LlmAliasTest, type LlmProvider } from '@manythreads/shared';
import { isApiError } from '../../../api/client';
import { deleteLlmAlias, fetchLlmAliasTests, setLlmAlias } from '../../../api/endpoints';
import { useQuery } from '../../../app/useQuery';
import { announceOnboardingChange } from '../../onboarding/useOnboarding';
import { AliasTestButton } from '../../../components/AliasTest';
import { StatusBadge } from '../../../components/StatusBadge';
import { Alert, Notice } from '../../../components/ui';
import { CloseIcon } from '../../../shell/icons';
import { aliasState } from './aliasState';

/*
 * Workspace → LLM → Aliases (SPEC §10.1, PLAN P5-06/P5-08). An alias is the only model vocabulary a bot knows: a BOT.md
 * says `smart`, never `claude-sonnet-4`, so a workspace can move `smart` to another provider without touching a single
 * bot definition. The eight names are the closed set from `LLM_ALIASES`, listed in the order SPEC §10.1 names them.
 *
 * `model` may carry its provider prefix (`anthropic/claude-sonnet-4`) or name a provider in the row beside it; a bare
 * model with no provider is the case the gateway skips at push time, which is why the row says so rather than failing.
 *
 * Fallbacks are the other aliases tried, in order, when this one fails. Three are allowed and an alias cannot fall back
 * to itself, so a cycle cannot be written here — LiteLLM rejects one at load, and a page should not be able to produce
 * something the proxy will refuse.
 */

const MAX_FALLBACKS = 3;

/** The one state mark of an alias row: Unbound, Bound, Answers, Failing or Changed since the last test, each a dot and a word (P56-01). */
function AliasStateBadge({ bound, test, testable }: { bound: boolean; test: LlmAliasTest | undefined; testable: boolean }) {
  const st = aliasState(bound, testable, test);
  return (
    <span data-test-state={st.testState}>
      <StatusBadge tone={st.tone} testId="alias-state">{st.label}</StatusBadge>
    </span>
  );
}

/** Only the chat models have a text test; an embedding, image or speech alias answers in another shape. */
const isTestable = (alias: LlmAliasName): boolean => (LLM_TESTABLE_ALIASES as readonly string[]).includes(alias);

function AliasRow({
  alias,
  bound,
  boundNames,
  providers,
  test,
  onTested,
  onSaved,
  onError,
}: {
  alias: LlmAliasName;
  bound: LlmAlias | undefined;
  /** The aliases that have a model now: a fallback to one that has none is skipped by the gateway. */
  boundNames: ReadonlySet<string>;
  /** The newest test call of this alias, if it was ever tested. */
  test: LlmAliasTest | undefined;
  onTested: () => void;
  providers: LlmProvider[];
  onSaved: (message: string) => void;
  onError: (err: unknown) => void;
}) {
  const [model, setModel] = useState(bound?.model ?? '');
  const [providerId, setProviderId] = useState(bound?.providerId ?? '');
  const [fallbacks, setFallbacks] = useState<LlmAliasName[]>(bound?.fallbacks ?? []);
  const [busy, setBusy] = useState(false);

  const others = LLM_ALIASES.filter((a) => a !== alias);
  const enabled = providers.filter((p) => p.enabled);

  function toggleFallback(other: LlmAliasName, on: boolean) {
    if (on && fallbacks.length >= MAX_FALLBACKS) return;
    setFallbacks(on ? [...fallbacks, other] : fallbacks.filter((f) => f !== other));
  }

  async function save() {
    setBusy(true);
    try {
      // Order is the order they were switched on, which is the order LiteLLM tries them in.
      await setLlmAlias(alias, { model: model.trim(), ...(providerId ? { providerId } : {}), fallbacks });
      onSaved(`The ${alias} alias is bound to ${model.trim()}.`);
    } catch (err) {
      onError(err);
    } finally {
      setBusy(false);
    }
  }

  async function unbind() {
    setBusy(true);
    try {
      await deleteLlmAlias(alias);
      setModel('');
      setProviderId('');
      setFallbacks([]);
      onSaved(`The ${alias} alias is unbound.`);
    } catch (err) {
      onError(err);
    } finally {
      setBusy(false);
    }
  }

  function reset() {
    setModel(bound?.model ?? '');
    setProviderId(bound?.providerId ?? '');
    setFallbacks(bound?.fallbacks ?? []);
  }

  const dirty = model.trim() !== (bound?.model ?? '') || providerId !== (bound?.providerId ?? '') || fallbacks.join(',') !== (bound?.fallbacks ?? []).join(',');

  const testable = isTestable(alias);
  const st = bound ? aliasState(true, testable, test) : null;
  const closeFb = (f: LlmAliasName) => toggleFallback(f, false);

  return (
    <Fragment>
      <tr data-alias={alias} className={st?.detail ? 'al-has-detail' : undefined}>
        <td data-label="Alias"><span className="mono">{alias}</span></td>
        <td data-label="Model" className="al-model-cell">
          <input
            className="al-model"
            aria-label={`${alias} model`}
            value={model}
            onChange={(e) => setModel(e.target.value)}
            placeholder="e.g. anthropic/claude-sonnet-4"
            maxLength={200}
            title={model}
            spellCheck={false}
          />
          <select className="al-provider" aria-label={`${alias} provider`} value={providerId} onChange={(e) => setProviderId(e.target.value)}>
            <option value="">Provider: work it out from the model</option>
            {enabled.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </td>
        <td data-label="If it fails, try">
          <div className="fb-cell" data-testid="alias-fallbacks">
            {fallbacks.length === 0 ? (
              <span className="fb-none">No fallback</span>
            ) : (
              <ol className="fb-chain" aria-label={`${alias} tries these aliases in this order`}>
                {fallbacks.map((f, i) => (
                  <li key={f} className={`fb-chip ${boundNames.has(f) ? '' : 'unbound'}`} data-fallback={f} title={boundNames.has(f) ? undefined : `${f} is not bound yet, so it is skipped`}>
                    <span className="fb-n">{i + 1}.</span>
                    <span className="mono">{f}</span>
                    <button type="button" className="fb-x" aria-label={`Stop ${alias} falling back to ${f}`} onClick={() => closeFb(f)}><CloseIcon /></button>
                  </li>
                ))}
              </ol>
            )}
            {fallbacks.length < MAX_FALLBACKS ? (
              <select aria-label={`Add a fallback for ${alias}`} value="" onChange={(e) => e.target.value && toggleFallback(e.target.value as LlmAliasName, true)}>
                <option value="">{`Add a fallback (${fallbacks.length} of ${MAX_FALLBACKS})…`}</option>
                {others.filter((o) => !fallbacks.includes(o)).map((o) => <option key={o} value={o}>{boundNames.has(o) ? o : `${o} (not bound)`}</option>)}
              </select>
            ) : (
              <span className="fb-none">Three is the most.</span>
            )}
          </div>
        </td>
        <td data-label="State">
          <AliasStateBadge bound={Boolean(bound)} test={test} testable={testable} />
          {st?.note ? <span className="al-note">{st.note}</span> : null}
        </td>
        <td data-label="Actions" className="d-cell" data-empty={dirty || bound ? undefined : 'true'}>
          <div className="bm-actions">
            {dirty ? <button type="button" className="btn primary sm" disabled={busy || model.trim() === ''} onClick={() => void save()}>Save</button> : null}
            {dirty ? <button type="button" className="btn sm" disabled={busy} onClick={reset}>Discard</button> : null}
            {bound ? <button type="button" className="btn sm" disabled={busy} onClick={() => void unbind()}>Unbind</button> : null}
            {bound && testable && !dirty ? <AliasTestButton alias={alias} onResult={onTested} /> : null}
          </div>
        </td>
      </tr>
      {st?.detail ? (
        <tr className="al-detail-row" data-testid="alias-failure" data-for={alias}>
          <td colSpan={5}>
            <div className={`al-detail ${st.tone}`}>{st.detail}</div>
          </td>
        </tr>
      ) : null}
    </Fragment>
  );
}

export function AliasesSection({ providers, aliases, reload }: { providers: LlmProvider[]; aliases: LlmAlias[]; reload: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const byAlias = new Map(aliases.map((a) => [a.alias, a]));
  const tests = useQuery('llm-alias-tests', fetchLlmAliasTests);
  const testOf = new Map((tests.status === 'ok' ? tests.data.tests : []).map((t) => [t.alias as string, t]));

  return (
    <section className="block" aria-labelledby="llm-aliases">
      <h2 className="bh" id="llm-aliases">Aliases</h2>
      <div className="block-body">
        <p className="lede">
          An alias is a stable name that bots use, like <span className="mono">smart</span>, mapped to a real model. The eight names are fixed; you choose the model behind each.
          A run that asks for an unbound alias fails, so every row says whether it is bound and whether its last test worked.
        </p>
        <p className="fld-hint" data-testid="alias-fallback-help">
          <b>If it fails, try</b>: when the model behind an alias errors or is out of reach, the gateway tries the aliases listed here, in order, up to three. An alias that is not bound is skipped.
        </p>
        {error ? <Alert>{error}</Alert> : null}
        {note ? <Notice>{note}</Notice> : null}
        <div className="table-wrap">
          <table className="table al-table" data-testid="llm-aliases">
            <thead>
              <tr>
                <th scope="col">Alias</th>
                <th scope="col">Model and provider</th>
                <th scope="col">If it fails, try</th>
                <th scope="col">State</th>
                <th scope="col"><span className="faint">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {LLM_ALIASES.map((alias) => (
                <AliasRow
                  key={alias}
                  alias={alias}
                  bound={byAlias.get(alias)}
                  boundNames={new Set(byAlias.keys())}
                  providers={providers}
                  test={testOf.get(alias)}
                  onTested={() => {
                    tests.reload();
                    announceOnboardingChange();
                  }}
                  onSaved={(m) => {
                    setError(null);
                    setNote(m);
                    reload();
                    tests.reload();
                    announceOnboardingChange();
                  }}
                  onError={(err) => {
                    setNote(null);
                    setError(isApiError(err) ? err.message : 'Something went wrong. Try again.');
                  }}
                />
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
