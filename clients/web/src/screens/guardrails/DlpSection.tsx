import { useState } from 'react';
import { Link } from 'react-router';
import { DLP_CUSTOM_RULES_MAX, DLP_PATTERN_MAX_LENGTH, DLP_TEST_TEXT_MAX, DlpDetectorSetting, DlpRuleSetting, type DlpCustomRule, type DlpDetectorState, type DlpPolicy, type TestDlpResponse } from '@manythreads/shared';
import { isApiError } from '../../api/client';
import { addDlpRule, changeDlpRule, removeDlpRule, saveDlpDetector, testDlp } from '../../api/endpoints';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { StatusBadge } from '../../components/StatusBadge';
import { Alert, Notice, Toggle } from '../../components/ui';
import { ACTION_LEGEND, DETECTOR_ACTION_LABELS, RULE_ACTION_LABELS, defaultExplainer, effectiveDefault, groupDefaultsNote, patternTestWords, testOutcomeWords } from './format';
import { SavedNote, useFlash } from './saved';

const messageOf = (err: unknown): string => (isApiError(err) ? err.message : 'Something went wrong. Try again.');

type Run = (work: () => Promise<unknown>, done: { flash?: string; note?: string }) => Promise<boolean>;

/** One card's way of doing a change: busy, an error line, an optional note (for adding or removing), and a "Saved" flash beside what changed. */
function useAction(reload: () => void): { error: string | null; note: string | null; busy: boolean; saved: string | null; run: Run } {
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { current, flash } = useFlash();
  const run: Run = async (work, done) => {
    setError(null);
    setNote(null);
    setBusy(true);
    try {
      await work();
      if (done.flash) flash(done.flash);
      if (done.note) setNote(done.note);
      reload();
      return true;
    } catch (err) {
      setError(messageOf(err));
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { error, note, busy, saved: current, run };
}

/** The data-loss half of the page, as three cards: the built-in detectors, the admin's own patterns, and a box to try the settings on. */
export function DlpSection({ policy, reload, preset }: { policy: DlpPolicy; reload: () => void; preset: string | null }) {
  return (
    <>
      <DetectorsCard policy={policy} reload={reload} preset={preset} />
      <PatternsCard policy={policy} reload={reload} />
      <TestCard />
    </>
  );
}

function DetectorsCard({ policy, reload, preset }: { policy: DlpPolicy; reload: () => void; preset: string | null }) {
  const { error, busy, saved, run } = useAction(reload);
  const groups: { id: 'secrets' | 'personal'; title: string; blurb: string }[] = [
    { id: 'secrets', title: 'Secrets', blurb: 'Keys, tokens and passwords that give access to something.' },
    { id: 'personal', title: 'Personal data', blurb: 'Details about people.' },
  ];
  return (
    <section className="block" aria-labelledby="gr-dlp" data-testid="gr-dlp">
      <h2 className="bh" id="gr-dlp">Detectors</h2>
      <div className="block-body">
        <p className="gr-explain" data-testid="gr-default-explainer">
          {defaultExplainer(preset)} <Link to="/settings/workspace/llm">Open LLM settings</Link>
        </p>
        <dl className="gr-legend" aria-label="What each choice does">
          {ACTION_LEGEND.map((a) => (
            <div key={a.action}>
              <dt>{DETECTOR_ACTION_LABELS[a.action]}</dt>
              <dd>{a.text}</dd>
            </div>
          ))}
        </dl>
        <p className="fld-hint gr-save-model">Each choice is saved as soon as you make it. A short &ldquo;Saved&rdquo; appears beside it.</p>
        {error ? <Alert>{error}</Alert> : null}
        <div className="table-wrap">
          <table className="table gr-table" data-testid="gr-detectors">
            <thead>
              <tr>
                <th scope="col">Kind</th>
                <th scope="col">What it matches</th>
                <th scope="col">When it is found</th>
              </tr>
            </thead>
            {groups.map((g) => (
              <tbody key={g.id}>
                <tr className="gr-group-row">
                  <th scope="colgroup" colSpan={3}>
                    <span className="gr-group-title">{g.title}</span>
                    <span className="gr-group-note">{[g.blurb, groupDefaultsNote(g.id)].filter(Boolean).join(' ')}</span>
                  </th>
                </tr>
                {policy.detectors
                  .filter((d) => d.group === g.id)
                  .map((d) => (
                    <DetectorRow
                      key={d.name}
                      d={d}
                      preset={preset}
                      busy={busy}
                      saved={saved === `detector:${d.name}`}
                      onChange={(action) => void run(() => saveDlpDetector(d.name, { action }), { flash: `detector:${d.name}` })}
                    />
                  ))}
              </tbody>
            ))}
          </table>
        </div>
      </div>
    </section>
  );
}

function DetectorRow({ d, preset, busy, saved, onChange }: { d: DlpDetectorState; preset: string | null; busy: boolean; saved: boolean; onChange: (a: DlpDetectorSetting) => void }) {
  const eff = effectiveDefault(preset);
  return (
    <tr className="gr-det" data-detector={d.name} data-action={d.action}>
      <td data-label="Kind"><b>{d.label}</b></td>
      <td data-label="What it matches" className="gr-desc">{d.description}</td>
      <td data-label="When it is found">
        <div className="gr-act">
          <select aria-label={`What to do with ${d.label.toLowerCase()}`} value={d.action} disabled={busy} onChange={(e) => onChange(DlpDetectorSetting.parse(e.target.value))}>
            {DlpDetectorSetting.options.map((o) => (
              <option key={o} value={o}>{DETECTOR_ACTION_LABELS[o]}</option>
            ))}
          </select>
          <SavedNote show={saved} />
        </div>
        {d.action === 'preset' ? (
          <div className="gr-eff" data-testid="gr-effective">
            {eff.words}
            {eff.source ? (
              <>
                , from <Link to="/settings/workspace/llm">{eff.source}</Link>
              </>
            ) : null}
          </div>
        ) : null}
      </td>
    </tr>
  );
}

function PatternsCard({ policy, reload }: { policy: DlpPolicy; reload: () => void }) {
  const { error, note, busy, saved, run } = useAction(reload);
  return (
    <section className="block" aria-labelledby="gr-patterns" data-testid="gr-patterns">
      <h2 className="bh" id="gr-patterns">Your own patterns</h2>
      <div className="block-body">
        <p className="fld-hint gr-lead">
          For things only your company has, such as internal ticket codes or customer ids. A pattern is a short expression, for example <code>ACME-[0-9]&#123;6&#125;</code>, which matches ACME-482913. It can use
          letters, digits, groups, <code>|</code>, <code>?</code>, <code>*</code>, <code>+</code> and <code>&#123;3,6&#125;</code>, but not look-ahead or back-references. Up to {DLP_CUSTOM_RULES_MAX} patterns.
          Choices on a pattern are saved as soon as you make them; adding a pattern has its own button.
        </p>
        {error ? <Alert>{error}</Alert> : null}
        {note ? <Notice>{note}</Notice> : null}
        {policy.rules.length === 0 ? <p className="fld-hint" data-testid="gr-no-rules">No patterns yet.</p> : null}
        <ul className="rows">
          {policy.rules.map((r) => (
            <RuleRow key={r.id} rule={r} busy={busy} saved={saved === `rule:${r.id}`} run={run} />
          ))}
        </ul>
        <NewRule busy={busy} full={policy.rules.length >= DLP_CUSTOM_RULES_MAX} run={run} />
      </div>
    </section>
  );
}

function RuleRow({ rule, busy, saved, run }: { rule: DlpCustomRule; busy: boolean; saved: boolean; run: Run }) {
  const [editing, setEditing] = useState(false);
  const [pattern, setPattern] = useState(rule.pattern);
  const [ignoreCase, setIgnoreCase] = useState(rule.ignoreCase);
  const [removing, setRemoving] = useState(false);
  const flash = { flash: `rule:${rule.id}` };

  return (
    <li className="srow gr-row" data-rule={rule.name} data-enabled={rule.enabled}>
      <div className="gr-rule-main">
        <div>
          <b>{rule.name}</b>
          {rule.enabled ? null : <> <StatusBadge tone="off">Off</StatusBadge></>}
        </div>
        {editing ? (
          <div className="fld">
            <label htmlFor={`gr-pat-${rule.id}`}>Pattern</label>
            <input id={`gr-pat-${rule.id}`} value={pattern} maxLength={DLP_PATTERN_MAX_LENGTH} onChange={(e) => setPattern(e.target.value)} />
            <label className="gr-check">
              <input type="checkbox" checked={ignoreCase} onChange={(e) => setIgnoreCase(e.target.checked)} /> Match upper and lower case
            </label>
            <div className="gr-actions">
              <button
                type="button"
                className="btn primary"
                disabled={busy || pattern.trim() === '' || (pattern === rule.pattern && ignoreCase === rule.ignoreCase)}
                onClick={() => void run(() => changeDlpRule(rule.id, { pattern, ignoreCase }), flash).then((ok) => ok && setEditing(false))}
              >
                Save
              </button>
              <button type="button" className="btn quiet" onClick={() => { setEditing(false); setPattern(rule.pattern); setIgnoreCase(rule.ignoreCase); }}>Cancel</button>
              {pattern === rule.pattern && ignoreCase === rule.ignoreCase ? <span className="faint gr-why">No changes</span> : null}
            </div>
          </div>
        ) : (
          <code className="gr-pattern" data-vt-mask>{rule.pattern}{rule.ignoreCase ? '  (upper and lower case)' : ''}</code>
        )}
      </div>
      <div className="gr-rule-side">
        <select aria-label={`What to do with ${rule.name}`} value={rule.action} disabled={busy} onChange={(e) => void run(() => changeDlpRule(rule.id, { action: DlpRuleSetting.parse(e.target.value) }), flash)}>
          {DlpRuleSetting.options.map((o) => (
            <option key={o} value={o}>{RULE_ACTION_LABELS[o]}</option>
          ))}
        </select>
        <span className="gr-onoff">
          <Toggle label={`Use ${rule.name}`} checked={rule.enabled} disabled={busy} onChange={(v) => void run(() => changeDlpRule(rule.id, { enabled: v }), flash)} />
          <span className="faint" aria-hidden="true">{rule.enabled ? 'On' : 'Off'}</span>
        </span>
        {editing ? null : <button type="button" className="btn quiet" onClick={() => setEditing(true)}>Edit</button>}
        <button type="button" className="btn quiet danger-quiet" disabled={busy} onClick={() => setRemoving(true)}>Remove</button>
        <SavedNote show={saved} />
      </div>
      {removing ? (
        <ConfirmDialog
          title={`Remove ${rule.name}?`}
          confirmLabel="Remove pattern"
          onCancel={() => setRemoving(false)}
          onConfirm={async () => {
            await removeDlpRule(rule.id);
            setRemoving(false);
            void run(async () => undefined, { note: `Removed ${rule.name}.` });
          }}
        >
          <p>Text that matches this pattern will no longer be hidden, held or stopped.</p>
        </ConfirmDialog>
      ) : null}
    </li>
  );
}

function NewRule({ busy, full, run }: { busy: boolean; full: boolean; run: Run }) {
  const [name, setName] = useState('');
  const [pattern, setPattern] = useState('');
  const [ignoreCase, setIgnoreCase] = useState(false);
  const [action, setAction] = useState<DlpRuleSetting>('redact');
  if (full) return <p className="fld-hint">You have reached the limit of {DLP_CUSTOM_RULES_MAX} patterns. Remove one to add another.</p>;
  const missing = name === '' ? 'Enter a name.' : pattern.trim() === '' ? 'Enter a pattern.' : null;
  return (
    <form
      className="gr-new gr-form"
      aria-label="Add a pattern"
      onSubmit={(e) => {
        e.preventDefault();
        if (missing) return;
        void run(() => addDlpRule({ name, pattern, ignoreCase, action, enabled: true }), { note: `Added ${name}.` }).then((ok) => {
          if (ok) {
            setName('');
            setPattern('');
          }
        });
      }}
    >
      <h3 className="gr-h3">Add a pattern</h3>
      <div className="fld">
        <label htmlFor="gr-new-name">Name</label>
        <input id="gr-new-name" value={name} maxLength={40} placeholder="e.g. customer-id" onChange={(e) => setName(e.target.value.toLowerCase())} />
        <div className="fld-hint">Shown in the audit log and in place of a hidden match. Lower-case letters, digits, dashes.</div>
      </div>
      <div className="fld">
        <label htmlFor="gr-new-pattern">Pattern</label>
        <input id="gr-new-pattern" value={pattern} maxLength={DLP_PATTERN_MAX_LENGTH} placeholder="e.g. CUST-[0-9]{6}" onChange={(e) => setPattern(e.target.value)} />
        <div className="fld-hint">For example, <code>CUST-[0-9]&#123;6&#125;</code> matches CUST-482913.</div>
      </div>
      <label className="gr-check">
        <input type="checkbox" checked={ignoreCase} onChange={(e) => setIgnoreCase(e.target.checked)} /> Match upper and lower case
      </label>
      <PatternTest pattern={pattern} ignoreCase={ignoreCase} />
      <div className="fld">
        <label htmlFor="gr-new-action">When it is found</label>
        <select id="gr-new-action" value={action} onChange={(e) => setAction(DlpRuleSetting.parse(e.target.value))}>
          {DlpRuleSetting.options.map((o) => (
            <option key={o} value={o}>{RULE_ACTION_LABELS[o]}</option>
          ))}
        </select>
      </div>
      <div className="gr-actions">
        <button type="submit" className="btn primary" disabled={busy || missing !== null}>Add pattern</button>
        {missing ? <span className="faint gr-why">{missing}</span> : null}
      </div>
    </form>
  );
}

/** Tries the pattern being written on a sample, right under it. Nothing is saved; the sample is checked and forgotten, and only a count comes back. */
function PatternTest({ pattern, ignoreCase }: { pattern: string; ignoreCase: boolean }) {
  const [sample, setSample] = useState('');
  const [answer, setAnswer] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ready = pattern.trim() !== '' && sample !== '';
  const check = async (): Promise<void> => {
    if (!ready) return;
    setBusy(true);
    setAnswer(null);
    setFailure(null);
    try {
      const r = await testDlp({ text: sample, preset: 'standard', rule: { name: 'test', pattern: pattern.trim(), ignoreCase, action: 'redact' } });
      setAnswer(patternTestWords(r));
    } catch (err) {
      setFailure(messageOf(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="fld gr-ptest" data-testid="gr-pattern-test">
      <label htmlFor="gr-ptest-sample">Try it on a sample (optional)</label>
      <div className="gr-ptest-row">
        <input
          id="gr-ptest-sample"
          value={sample}
          maxLength={500}
          placeholder="e.g. Please look at CUST-482913"
          data-vt-mask
          onChange={(e) => { setSample(e.target.value); setAnswer(null); }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              void check();
            }
          }}
        />
        <button type="button" className="btn" disabled={busy || !ready} onClick={() => void check()}>Test pattern</button>
      </div>
      <div className="fld-hint">Nothing is saved or logged.{ready ? '' : ' Write a pattern and a sample to test it.'}</div>
      {answer ? <div className="gr-ptest-answer" role="status">{answer}</div> : null}
      {failure ? <div className="fld-err" role="alert">{failure}</div> : null}
    </div>
  );
}

/** Tries the saved settings on a piece of text. The text is checked and forgotten: it is not saved, logged or sent anywhere else. */
function TestCard() {
  const [text, setText] = useState('');
  const [result, setResult] = useState<TestDlpResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const check = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      setResult(await testDlp({ text, preset: 'standard' }));
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="block" aria-labelledby="gr-try" data-testid="gr-test">
      <h2 className="bh" id="gr-try">Try it</h2>
      <div className="block-body">
        <p className="fld-hint gr-lead">
          Paste some text to see what would happen to it under the settings saved above, the way a bot&rsquo;s tool call would be judged. It is checked here and forgotten: nothing is saved, logged or sent on.
        </p>
        {error ? <Alert>{error}</Alert> : null}
        <div className="gr-form">
        <div className="fld">
          <label htmlFor="gr-test-text">Text to check</label>
          <textarea id="gr-test-text" rows={5} maxLength={DLP_TEST_TEXT_MAX} value={text} onChange={(e) => setText(e.target.value)} data-vt-mask />
        </div>
        <div className="gr-actions">
          <button type="button" className="btn primary" disabled={busy || text === ''} onClick={() => void check()}>Check</button>
          {text === '' ? <span className="faint gr-why">Paste some text first.</span> : null}
        </div>
        {result ? (
          <div className="gr-result" data-testid="gr-result" data-outcome={result.outcome}>
            <p>{testOutcomeWords(result)}</p>
            {result.outcome === 'redact' || result.outcome === 'require_approval' ? <pre className="gr-preview" data-vt-mask>{result.text}</pre> : null}
          </div>
        ) : null}
        </div>
      </div>
    </section>
  );
}
