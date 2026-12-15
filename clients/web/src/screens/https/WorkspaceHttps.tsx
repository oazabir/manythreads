import { fetchWorkspaceHttps } from '../../api/endpoints';
import { useQuery } from '../../app/useQuery';
import { Callout, StatusBadge } from '../../components/StatusBadge';
import { QueryView } from '../../components/states';
import { PageHeader } from '../../components/PageHeader';
import { ago, formatStamp } from '../../components/when';
import { allOptions, appHostPattern, CHECK_TITLES, currentTitle, describeModeParts, statusTone, statusWord } from './commands';
import { CopyButton } from './CopyButton';
import { certificateLeft, httpsBanner } from './verdict';

/** Text a line may break inside: after a slash, dot or dash, and never inside a placeholder such as <team>. */
function Breakable({ text }: { text: string }) {
  const parts = text.match(/<[^>]+>|[^<]+/g) ?? [];
  return (
    <>
      {parts.map((part, i) =>
        part.startsWith('<') ? (
          <span key={i} className="https-ph">{part}</span>
        ) : (
          <span key={i}>
            {part.split(/(?<=[/.-])/).map((bit, j) => (
              <span key={j}>{j > 0 ? <wbr /> : null}{bit}</span>
            ))}
          </span>
        ),
      )}
    </>
  );
}

/**
 * Settings, Domain & HTTPS (onboarding step 3). Read-only: the HTTPS mode is chosen when the install is deployed, so this
 * page shows what is set, runs live checks, and hands the admin the deploy command that switches to another mode.
 * The verdict at the top is worked out from facts (what the install is set to against how this request arrived); the Setup checklist reads the same checks
 * through `httpsVerdict`.
 */
export function WorkspaceHttps() {
  const q = useQuery('workspace-https', fetchWorkspaceHttps);
  return (
    <div className="https-page" data-landmark="https">
      <PageHeader title="Domain & HTTPS" />
      <p className="lede" data-landmark="lede">
        How people reach this workspace, and whether the secure padlock works. With a Cloudflare proxy, Cloudflare serves visitors and
        this install only talks to Cloudflare. With Let&apos;s Encrypt, this install gets its own certificate and serves visitors directly.
      </p>
      <QueryView q={q}>
        {(h) => {
          const pattern = appHostPattern(h.appsDomain, h.appsRouting);
          const banner = httpsBanner(h);
          const cert = h.certificate ?? null;
          const options = allOptions(h);
          const mode = describeModeParts(h);
          return (
            <>
              <Callout tone={banner.tone} title={banner.title} testId="https-verdict">
                {banner.text}
              </Callout>
              <section className="box" aria-labelledby="https-now" data-landmark="https-now">
                <h2 className="box-h" id="https-now">Current setup</h2>
                <p className="https-mode"><b>{mode.title}.</b> {mode.text}</p>
                <dl className="https-facts">
                  <div className="https-fact">
                    <dt>Domain</dt>
                    <dd>
                      <code className="https-value mono" data-testid="https-domain">{h.domain ? <Breakable text={h.domain} /> : 'not a valid address'}</code>
                      {h.domain ? <CopyButton text={h.domain} label="domain" /> : null}
                    </dd>
                  </div>
                  <div className="https-fact">
                    <dt>App addresses</dt>
                    <dd>
                      <code className="https-value mono" data-testid="https-apps">{pattern ? <Breakable text={pattern} /> : 'apps have no domain of their own'}</code>
                      {pattern ? <CopyButton text={pattern} label="app address" /> : null}
                    </dd>
                  </div>
                  <div className="https-fact">
                    <dt>The install is set to</dt>
                    <dd>{currentTitle(h)}</dd>
                  </div>
                  <div className="https-fact" data-vt-mask>
                    <dt>This request arrived</dt>
                    <dd>
                      <span>
                        {h.seenAs.viaCloudflare ? 'through Cloudflare' : 'directly, not through Cloudflare'}. The server sees you as <span className="mono wrap-any">{h.seenAs.clientIp}</span>.
                      </span>
                    </dd>
                  </div>
                  <div className="https-fact" data-testid="https-cert">
                    <dt>{h.seenAs.viaCloudflare ? 'Certificate visitors see (from Cloudflare)' : 'Certificate'}</dt>
                    <dd>
                      {cert ? (
                        <>
                          From {cert.issuer}. Valid from {formatStamp(cert.validFrom)} until {formatStamp(cert.validTo)} ({certificateLeft(cert.validTo)}).{' '}
                          <StatusBadge tone={cert.trusted ? 'ok' : 'warn'}>{cert.trusted ? 'Trusted' : 'Not trusted by this server'}</StatusBadge>
                        </>
                      ) : (
                        <span className="faint">{h.checks.find((c) => c.id === 'public-url')?.status === 'skipped' ? 'Not checked: the public address is not an https:// address.' : 'Could not be read.'}</span>
                      )}
                    </dd>
                  </div>
                </dl>
              </section>
              <section className="box" aria-labelledby="https-checks" data-landmark="https-checks">
                <h2 className="box-h" id="https-checks">
                  Checks
                  <span className="push https-run">
                    {h.checkedAt ? (
                      <span className="faint" data-testid="https-checked">
                        Last checked {formatStamp(h.checkedAt)} ({ago(h.checkedAt)})
                      </span>
                    ) : null}
                    <button type="button" className="btn" onClick={q.reload}>Run again</button>
                  </span>
                </h2>
                {h.checks.map((c) => (
                  <div className="https-row" key={c.id} data-check={c.id} data-status={c.status}>
                    <div className="https-st"><StatusBadge tone={statusTone(c.status)}>{statusWord(c.status)}</StatusBadge></div>
                    <div className="https-what">
                      <div className="https-title">{CHECK_TITLES[c.id]}</div>
                      <div className="d" data-vt-mask>{c.detail}</div>
                    </div>
                  </div>
                ))}
              </section>
              <section className="box" aria-labelledby="https-switch" data-landmark="https-switch">
                <h2 className="box-h" id="https-switch">Switch to another mode</h2>
                <p className="fld-hint">
                  Run one of these on the machine you deploy from. The workspace restarts briefly. Names such as origin.pem and you@example.com are examples: each option says what to replace.
                </p>
                {options.map((o) => (
                  <div className="https-opt" key={o.id} data-option={o.id} data-current={o.current || undefined} data-recommended={banner.recommended === o.id || undefined}>
                    <div className="https-opt-head">
                      <b>{o.title}</b>
                      {o.current ? <StatusBadge tone="info">In use now</StatusBadge> : null}
                      {banner.recommended === o.id ? <StatusBadge tone="ok" testId="https-recommended">Recommended</StatusBadge> : null}
                    </div>
                    <div className="d https-opt-sum">{o.summary}</div>
                    <div className="https-cmdbox">
                      <pre className="https-cmd mono" tabIndex={0} aria-label={`Command for ${o.title}`}>{o.command}</pre>
                      <CopyButton text={o.command} label={`the command for ${o.title}`} />
                    </div>
                    {o.replace ? <div className="fld-hint">{o.replace}</div> : null}
                  </div>
                ))}
              </section>
            </>
          );
        }}
      </QueryView>
    </div>
  );
}
