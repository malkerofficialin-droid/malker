// Optional Cloudflare Pages Function proxy for same-origin /api/* routing to the backend Worker.
// Bind either a Service Binding named API_WORKER or set WORKER_API_URL in Pages environment variables.

interface PagesEnv {
  API_WORKER?: { fetch: (req: Request) => Promise<Response> };
  WORKER_API_URL?: string;
}

export const onRequest = async (context: { request: Request; env: PagesEnv }) => {
  const { request, env } = context;
  const incomingUrl = new URL(request.url);

  if (env.API_WORKER) {
    return env.API_WORKER.fetch(request);
  }

  if (!env.WORKER_API_URL) {
    return new Response(
      JSON.stringify({ error: 'API proxy target not configured (API_WORKER or WORKER_API_URL).' }),
      { status: 502, headers: { 'Content-Type': 'application/json' } },
    );
  }

  const targetBase = env.WORKER_API_URL.replace(/\/+$/, '');
  const targetUrl = `${targetBase}${incomingUrl.pathname}${incomingUrl.search}`;

  const forwarded = new Request(targetUrl, {
    method: request.method,
    headers: request.headers,
    body: request.method !== 'GET' && request.method !== 'HEAD' ? request.body : undefined,
    redirect: 'manual',
  });

  return fetch(forwarded);
};
