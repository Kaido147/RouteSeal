import { createApiApp, extractSafeErrorDiagnostics } from './app.ts';
import { ConfigValidationError, parseApiConfig, type ApiEnvInput } from './config.ts';
import { NeonDataStore } from './db/repository.ts';

export interface WorkerEnv extends ApiEnvInput {
  ASSETS: Fetcher;
}

/**
 * Cloudflare Worker entrypoint (`HACK-01`):
 * - Routes `/api/*` to the non-authoritative Hono API (Neon Postgres FORCE RLS + Neon Auth EdDSA JWKS).
 * - Falls through all non-API routes (including walletless `/verify/:id` and SPA pages) to
 *   Cloudflare Workers Static Assets (`env.ASSETS.fetch(request)`).
 * - Holds ZERO Stellar secret keys.
 */
const worker: ExportedHandler<WorkerEnv> = {
  async fetch(request: Request, env: WorkerEnv, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      try {
        const config = parseApiConfig(env, { requireDatabaseUrl: true });
        const store = new NeonDataStore(config.databaseUrl!);
        const app = createApiApp({ config, store });
        return await app.fetch(request, env, ctx);
      } catch (err) {
        const requestId = request.headers.get('cf-ray') ?? globalThis.crypto.randomUUID();
        if (err instanceof ConfigValidationError) {
          console.error('[worker:config-error]', {
            requestId,
            path: url.pathname,
            method: request.method,
            message: err.message,
          });
          return new Response(
            JSON.stringify({
              error: {
                code: 'CONFIGURATION_ERROR',
                message: err.message,
                requestId,
              },
            }),
            {
              status: 503,
              headers: { 'content-type': 'application/json; charset=utf-8' },
            },
          );
        }
        console.error(
          '[worker:error]',
          extractSafeErrorDiagnostics(err, {
            path: url.pathname,
            method: request.method,
            requestId,
          }),
        );
        return new Response(
          JSON.stringify({
            error: {
              code: 'INTERNAL_ERROR',
              message: 'Unexpected Worker runtime error.',
              requestId,
            },
          }),
          {
            status: 500,
            headers: { 'content-type': 'application/json; charset=utf-8' },
          },
        );
      }
    }

    return env.ASSETS.fetch(request);
  },
};

export default worker;
