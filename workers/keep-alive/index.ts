import { ping, type KeepAliveEnv } from './ping';

// Minimal local types so the Worker needs no @cloudflare/workers-types.
type ScheduledContext = { waitUntil(promise: Promise<unknown>): void };

export default {
  scheduled(_event: unknown, env: KeepAliveEnv, ctx: ScheduledContext) {
    ctx.waitUntil(ping(fetch, env));
  },
};
