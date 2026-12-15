import { useState } from 'react';
import { Link } from 'react-router';
import type { BotSummary, TeamDetail, TeamTemplate as TemplateDefinition } from '@manythreads/shared';
import { isAdmin, useSession } from '../../app/session';
import { useQuery } from '../../app/useQuery';
import { PageHeader } from '../../components/PageHeader';
import { QueryView } from '../../components/states';
import { Callout, StatusBadge } from '../../components/StatusBadge';
import { Alert, Avatar } from '../../components/ui';
import { fetchTeamTags, unarchiveTeam } from '../../api/endpoints';
import { fetchBots } from '../bots/api';
import { botHomePath } from '../bots/botPaths';
import { definitionOf, failure, useTeamPage } from './common';
import { fetchChannelOverview, fetchShippedTemplates } from './api';
import { TeamTitle } from './TeamTitle';
import { appliedLine, channelKey, driftCount, templateDrift, versionLine, type Drift } from './teamWords';

/*
 * Team settings → Template (P56-01). The one place the whole template definition is shown. It says what the team was made from, which version the team holds, and whether the
 * live team still has everything the template names. The server has no "update this team to a newer template" step, so the page lists the differences read-only and says how
 * to close each one by hand.
 */

function State({ team, def, drift, shipped }: { team: TeamDetail; def: TemplateDefinition; drift: Drift | null; shipped: number | null }) {
  const v = versionLine(def.version, shipped);
  return (
    <section className="block tm-block" aria-labelledby="tpl-state" data-landmark="template-state" data-testid="template-state">
      <h2 className="bh" id="tpl-state">Where this team stands</h2>
      <div className="block-body tm-state">
        <p><b>{appliedLine(team.name, team.createdAt, def.version)}</b></p>
        <p className="tm-origin">
          {v.text} The team keeps its own copy. Later changes to the template do not change this team; the template is used again only when a new team is made.
        </p>
        {drift === null ? (
          <p><StatusBadge tone="info">Not compared</StatusBadge> The team’s channels, bots or tags could not be read just now, so the template and the live team were not compared.</p>
        ) : drift.inSync ? (
          <p><StatusBadge tone="ok">Matches the template</StatusBadge> Every channel, bot and tag the template names is in the team.</p>
        ) : (
          <>
            <p><StatusBadge tone="warn">{driftCount(drift)} not in the team yet</StatusBadge> The live team lacks {driftCount(drift) === 1 ? 'one thing' : `${String(driftCount(drift))} things`} the template names (marked below).</p>
            <ul className="tm-todo" data-testid="template-todo">
              {drift.missingChannels.length > 0 ? <li>Channels: {drift.missingChannels.join(', ')}. Add them on the <Link to={`/settings/team/${team.slug}/channels`}>Channels</Link> page.</li> : null}
              {drift.missingBots.length > 0 ? <li>Bots: {drift.missingBots.map((b) => b.name).join(', ')}. A workspace admin adds a bot with <Link to={`/t/${team.slug}/bots/new`}>Add a bot</Link>.</li> : null}
              {drift.missingTags.length > 0 ? <li>Tags: {drift.missingTags.map((t) => t.replace(/^role:/, '')).join(', ')}. Nobody holds {drift.missingTags.length === 1 ? 'it' : 'them'} yet. A team lead gives a tag to a person on the <Link to={`/settings/team/${team.slug}/roster`}>Roster</Link>.</li> : null}
            </ul>
          </>
        )}
        {v.newer ? <Callout tone="info" title="Updating to the newer version">There is no one-step update yet. Version v{shipped} applies only to teams made after it. To give this team what it adds, create the new channels and bots by hand.</Callout> : null}
      </div>
    </section>
  );
}

export function TeamTemplate() {
  const { slug, q } = useTeamPage();
  const session = useSession();
  const team = q.status === 'ok' ? q.data.team : undefined;
  const def = team ? definitionOf(team) : null;
  const bots = useQuery(`tpl-bots:${slug}`, () => fetchBots(slug));
  const channels = useQuery(`tpl-channels:${slug}`, () => fetchChannelOverview(slug));
  const tags = useQuery(`tpl-tags:${slug}`, () => fetchTeamTags(slug));
  const shipped = useQuery('tpl-shipped', () => fetchShippedTemplates());
  return (
    <QueryView q={q}>
      {({ team: t }) => {
        const live =
          bots.status === 'ok' && channels.status === 'ok' && tags.status === 'ok'
            ? { channels: channels.data.channels.filter((c) => !c.archivedAt).map((c) => c.name), bots: bots.data.bots.map((b) => b.slug), tags: tags.data.tags.map((x) => x.name) }
            : null;
        const drift = def && live ? templateDrift(def, live) : null;
        const shippedVersion = def && shipped.status === 'ok' ? (shipped.data.templates.find((x) => x.id === def.id)?.version ?? null) : null;
        return (
          <>
            <PageHeader
              title={<TeamTitle team={t.name} page="Template" />}
              description={def ? 'The starting set of channels, board and bots this team was created from.' : undefined}
            />
            {def ? null : <p className="lede">This team was created blank, so there is no template definition.</p>}
            {def ? <State team={t} def={def} drift={drift} shipped={shippedVersion} /> : null}
            {def ? <Definition def={def} drift={drift} slug={t.slug} liveChannels={live?.channels ?? null} liveBots={bots.status === 'ok' ? bots.data.bots : null} /> : null}
            {t.archivedAt && (t.myRole === 'lead' || isAdmin(session)) ? <UnarchiveButton slug={slug} /> : null}
          </>
        );
      }}
    </QueryView>
  );
}

function Definition({ def, drift, slug, liveChannels, liveBots }: { def: TemplateDefinition; drift: Drift | null; slug: string; liveChannels: string[] | null; liveBots: BotSummary[] | null }) {
  const haveChannel = (n: string): boolean | null => (liveChannels === null ? null : liveChannels.some((c) => channelKey(c) === channelKey(n)));
  const liveBot = (s: string): BotSummary | undefined => liveBots?.find((b) => b.slug === s);
  const haveBot = (s: string): boolean | null => (liveBots === null ? null : liveBot(s) !== undefined);
  const mark = (have: boolean | null) => (have === null ? null : have ? <StatusBadge tone="ok">In the team</StatusBadge> : <StatusBadge tone="warn">Missing in the team</StatusBadge>);
  return (
    <section className="block tm-block" aria-labelledby="tpl-def" data-landmark="template-definition">
      <h2 className="bh" id="tpl-def">
        Template definition
        <span className="cnt">v{def.version}</span>
      </h2>
      <div className="tm-def-head">Channels <span className="faint">{def.channels.length}</span></div>
      {def.channels.map((c) => (
        <div className="tm-row tm-def tm-plain" key={c.name}>
          <div className="tm-who"><div className="tm-name">{c.name}</div><div className="d">{c.purpose}</div></div>
          <div className="tm-role">{mark(haveChannel(c.name))}</div>
        </div>
      ))}
      <div className="tm-def-head">Board</div>
      <div className="tm-row tm-def tm-plain">
        <div className="tm-who"><div className="tm-name">{def.board.name}</div><div className="d">{def.board.columns.join(' · ')}</div></div>
      </div>
      <div className="tm-def-head">Bots <span className="faint">{def.bots.length}</span></div>
      {def.bots.map((tb) => {
        // the live bot is the one source of its name, description, picture and kind; the template's words are used only for a bot the team does not have yet
        const b = liveBot(tb.slug);
        const automation = b ? b.kind === 'automation' : tb.automation === true;
        const name = b?.name ?? tb.name;
        return (
        <div className="tm-row tm-def bot-row" key={tb.slug}>
          <Avatar name={name} kind={automation ? 'automation' : 'agent'} avatar={b?.avatar ?? null} />
          <div className="tm-who">
            <div className="tm-name">{b ? <Link to={botHomePath(slug, b.slug)}>{name}</Link> : name} <span className={`kind ${automation ? 'ru' : 'ag'}`}>{automation ? 'Automation' : 'Agent'}</span></div>
            <div className="d">{b ? b.role || 'No role written yet.' : tb.role}</div>
          </div>
          <div className="tm-role">{mark(haveBot(tb.slug))}</div>
        </div>
        );
      })}
      {def.roleTags.length > 0 ? (
        <>
          <div className="tm-def-head">Tags <span className="faint">{def.roleTags.length}</span></div>
          <div className="tm-row tm-def tm-plain">
            <div className="tm-who">{def.roleTags.map((t) => <span key={t} className="tagx">{t.replace(/^role:/, '')}</span>)}</div>
            <div className="tm-role">{drift && drift.missingTags.length > 0 ? <StatusBadge tone="info">Not held by anyone yet</StatusBadge> : drift ? <StatusBadge tone="ok">In the team</StatusBadge> : null}</div>
          </div>
        </>
      ) : null}
      <p className="note-row">This is a read-only copy of what the team was made from. Edit a channel, bot or tag where it lives: <Link to={`/settings/team/${slug}/channels`}>Channels</Link>, <Link to={`/t/${slug}/bots`}>Bots</Link> or the <Link to={`/settings/team/${slug}/roster`}>Roster</Link>.</p>
    </section>
  );
}

function UnarchiveButton({ slug }: { slug: string }) {
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      {error ? <Alert>{error}</Alert> : null}
      <button type="button" className="btn" onClick={() => unarchiveTeam(slug).then(() => window.location.reload(), (e: unknown) => setError(failure(e)))}>Restore team</button>
    </>
  );
}
