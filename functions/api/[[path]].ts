// Cloudflare Pages Function handler for /api/*
// Supports three deployment modes in Cloudflare Web Dashboard:
// 1. Separate Worker via Service Binding (`API_WORKER`)
// 2. Separate Worker via URL (`WORKER_API_URL`)
// 3. Direct Cloudflare Pages + D1 Binding (`DB`) running the Worker router inside Pages Functions

import app from '../../worker/src/index';
import type { Env } from '../../worker/src/types';

interface PagesEnv extends Env {
  API_WORKER?: { fetch: (req: Request) => Promise<Response> };
  WORKER_API_URL?: string;
}

export const onRequest = async (context: {
  request: Request;
  env: PagesEnv;
  waitUntil: (promise: Promise<unknown>) => void;
}) => {
  const { request, env, waitUntil } = context;

  if (env.API_WORKER) {
    return env.API_WORKER.fetch(request);
  }

  if (env.WORKER_API_URL) {
    const incomingUrl = new URL(request.url);
    const targetBase = env.WORKER_API_URL.replace(/\/+$/, '');
    const targetUrl = `${targetBase}${incomingUrl.pathname}${incomingUrl.search}`;

    const forwarded = new Request(targetUrl, {
      method: request.method,
      headers: request.headers,
      body: request.method !== 'GET' && request.method !== 'HEAD' ? request.body : undefined,
      redirect: 'manual',
    });

    return fetch(forwarded);
  }

  if (env.DB) {
    // Same-origin Pages deployment: allow the request's own origin by default if ALLOWED_ORIGIN is unset
    const origin = new URL(request.url).origin;
    const effectiveEnv: Env = {
      ...env,
      ENVIRONMENT: env.ENVIRONMENT ?? 'production',
      ALLOWED_ORIGIN: env.ALLOWED_ORIGIN ?? origin,
      COOKIE_SAMESITE: env.COOKIE_SAMESITE ?? 'Lax',
      SESSION_TTL_HOURS: env.SESSION_TTL_HOURS ?? '12',
    };
    return app.fetch(request, effectiveEnv, {
      waitUntil,
      passThroughOnException: () => {},
    } as ExecutionContext);
  }

  return new Response(
    JSON.stringify({
      error:
        'Backend is not connected. In Cloudflare Pages Settings -> Bindings, bind a D1 database named DB (or bind API_WORKER / set WORKER_API_URL).',
      code: 'BACKEND_NOT_CONFIGURED',
    }),
    { status: 502, headers: { 'Content-Type': 'application/json' } },
  );
};
