/**
 * The title of a team settings page (P56-01): a small line that says these are the team's settings, then the page's own name. The line is part of the one h1, so a
 * screen reader hears "Team settings · Engineering Roster", and the page cannot be taken for a workspace page.
 */
export function TeamTitle({ team, page }: { team: string; page: string }) {
  return (
    <>
      <span className="tm-eyebrow">Team settings · {team}</span>
      <span className="tm-title">{page}</span>
    </>
  );
}
