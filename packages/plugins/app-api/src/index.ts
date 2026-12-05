import { definePlugin } from '@manythreads/sdk';
import { OPERATIONS } from './ops/index.ts';
import { createAppApiSource } from './source.ts';

export { OPERATIONS, operationNamed } from './ops/index.ts';
export { createAppApiSource } from './source.ts';

/**
 * app-api: what a bot can ask the app to do for the person it is talking to (PLAN P46, docs/plugins/app-api.md). Each operation is one of the app's own API
 * routes, offered to a bot as a typed tool and called AS the person who asked (`ctx.api`, the door), so the route's own role check and row-level security decide.
 * A run nobody asked is offered none of them; the risky ones wait as a card in Approvals; nothing is deleted for good.
 */
export default definePlugin({
  manifest: {
    name: 'app-api',
    version: '0.1.0',
    kind: 'server',
    // tool.source: offers the operations to bots; api.act: calls the server's own routes as the person who asked (docs/plugins/security.md)
    extends: ['tool.source', 'api.act'],
    // None is destructive: nothing deletes for good (people are locked, channels archived, changes to bots and skills are proposals), which is why a bot may be granted them.
    capabilities: OPERATIONS.map((o) => ({ name: o.name, destructive: false })),
    // the routes it calls belong to these plugins; loading them first means a missing one is a start-up error, not a 404 in a conversation
    dependsOn: ['teams', 'channels'],
  },
  register(ctx) {
    ctx.toolSources.register(createAppApiSource(ctx.api));
  },
});
