import { useState } from 'react';
import { RunnersScreen } from './RunnersScreen';
import { ServersSection } from './ServersSection';

/**
 * Workspace → Runners, in the order an admin works: the servers the installer put a bridge on (P26-13), then the runners that use them, then the pod network and the older team
 * connections (P56-01). A change made in the servers part (a server's agent signed in, a server added or removed) changes the runner list below it, so the list is told to read again.
 * The servers part is made here and handed down, so it keeps what it is showing while the list reloads.
 */
export function RunnersPage() {
  const [generation, setGeneration] = useState(0);
  return <RunnersScreen reloadSignal={generation} servers={<ServersSection onRunnersChanged={() => setGeneration((n) => n + 1)} />} />;
}
