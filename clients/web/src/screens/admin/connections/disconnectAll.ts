/**
 * "Disconnect everyone" for one service: the page asks the server for the people's sign-ins (the same list as the By person tab) and uses the ordinary one-sign-in Disconnect on each one
 * that belongs to the service. There is no route that does it in one call, so this goes one by one; a failure is counted and does not stop the rest.
 */
export async function disconnectAll(
  connector: string,
  list: () => Promise<{ people: ReadonlyArray<{ connectionId: string; connector: string }> }>,
  disconnect: (connectionId: string) => Promise<unknown>,
): Promise<{ done: number; failed: number }> {
  const { people } = await list();
  let done = 0;
  let failed = 0;
  for (const p of people) {
    if (p.connector !== connector) continue;
    try {
      await disconnect(p.connectionId);
      done += 1;
    } catch {
      failed += 1;
    }
  }
  return { done, failed };
}
