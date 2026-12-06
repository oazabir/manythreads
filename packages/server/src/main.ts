import { databaseUrlsFromEnv } from './db-env.ts';
import { startServer } from './start.ts';

/**
 * Environment:
 *   MANYTHREADS_DB_CONNECT_TIMEOUT_SECONDS   how long the start waits for the database's first connection (120; 0 = one try)
 *   PORT                      listen port (3000)
 *   DATABASE_URL              manythreads_owner URL, used for migrations (dev default: the compose Postgres)
 *   MANYTHREADS_APP_DATABASE_URL   manythreads_app URL; derived from DATABASE_URL when unset
 *   MANYTHREADS_APP_PASSWORD       password for manythreads_app (set by the migration runner; default is dev-only)
 *   MANYTHREADS_SYSTEM_DATABASE_URL / MANYTHREADS_SYSTEM_PASSWORD   same for the kernel's manythreads_system login
 *   MANYTHREADS_TEST_PLUGINS=1     also load test-kernel and example-hello
 *   MANYTHREADS_SPIKE_SLACK_COMPAT=1  load the slack-compat spike plugin (off by default; replaced by P5-10)
 *   MANYTHREADS_PUBLIC_URL         public base URL (links in mails, the first-admin bootstrap line); default http://localhost:PORT
 *   MANYTHREADS_TRUST_PROXY=1      believe x-forwarded-for from ONE proxy hop (the ingress, which must append to it); N = N hops,
 *                                  or a list of proxy CIDRs. The sign-in lockout and rate limits key on the client address
 *   MANYTHREADS_CLIENT_IP_HEADER=cf-connecting-ip   a header with the real client address, written by an edge you trust (Cloudflare); wins over
 *                                  x-forwarded-for when it is one valid address. For a cluster whose load balancer hides the visitor
 *   MANYTHREADS_OIDC_ALLOW_PRIVATE_ISSUERS=1   production only: let OIDC discovery reach private/loopback hosts (in-cluster IdP)
 *   MANYTHREADS_SMTP_URL           smtp://user:pass@host:587 (dev mailpit: smtp://localhost:1025); unset = mail is not sent
 *   MANYTHREADS_MAIL_FROM          From address of outgoing mail
 *   MANYTHREADS_SESSION_IDLE_MINUTES (4320) / MANYTHREADS_SESSION_ABSOLUTE_DAYS (30) / MANYTHREADS_SESSION_ROTATE_HOURS (4)
 *   MANYTHREADS_COOKIE_SECURE      1|0 forces the Secure flag on session cookies (default: on, except NODE_ENV=test|development
 *                                  or an http:// public URL)
 *   MANYTHREADS_TEST_AUTH_TOKEN    TEST ONLY: mounts POST /api/test/session (see docs/testing.md); never set in production
 *   MANYTHREADS_JOB_WORKERS=0      do not run job workers in this process (the kms.rewrap queue and plugin queues); default on
 *   MANYTHREADS_KMS_KEY / MANYTHREADS_KMS_PREVIOUS_KEYS   master key, and (comma-separated base64) the keys it replaced until
 *                                  `admin kms-rewrap` has moved every secret
 *   MANYTHREADS_WEB_DIR            directory of the built web client; when set, this process serves it too (Docker Compose installs; see web-static.ts)
 *   NODE_ENV=test                  the only setting that honours the x-manythreads-dev-actor header
 */
const env = process.env;
const { ownerUrl, appUrl, systemUrl, appPassword } = databaseUrlsFromEnv(env);

const server = await startServer({
  port: Number(env['PORT'] ?? 3000),
  host: env['HOST'] ?? '0.0.0.0',
  ownerUrl,
  appUrl,
  systemUrl,
  appPassword,
  testPlugins: env['MANYTHREADS_TEST_PLUGINS'] === '1',
  spikePlugins: env['MANYTHREADS_SPIKE_SLACK_COMPAT'] === '1',
  jobWorkers: env['MANYTHREADS_JOB_WORKERS'] !== '0',
  logger: true,
});

let closing = false;
const shutdown = (signal: string): void => {
  if (closing) return;
  closing = true;
  server.app.log.info({ signal }, 'shutting down');
  const timer = setTimeout(() => process.exit(1), 10_000);
  timer.unref();
  server.close().then(
    () => process.exit(0),
    (err: unknown) => {
      server.app.log.error({ err }, 'shutdown failed');
      process.exit(1);
    },
  );
};
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
