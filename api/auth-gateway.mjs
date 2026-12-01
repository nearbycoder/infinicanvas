// Vercel overwrites x-vercel-forwarded-for with the visitor's IP. Authenticate
// that hop to the Worker so unrelated visitors have separate sign-in limits.
export const config = { runtime: "edge" };

export default async function handler(request) {
  const action = new URL(request.url).searchParams.get("action");
  if (action === "mcp-register" && request.method === "OPTIONS")
    return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
      },
    });
  if (
    request.method !== "POST" ||
    !["signup", "login", "recover", "mcp-register"].includes(action)
  ) {
    return Response.json(
      { error: "Unsupported sign-in action." },
      { status: 405 },
    );
  }
  const headers = new Headers();
  for (const name of ["content-type", "origin", "sec-fetch-site"]) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  const ip = request.headers
    .get("x-vercel-forwarded-for")
    ?.split(",")[0]
    ?.trim();
  if (ip && process.env.AUTH_PROXY_SECRET) {
    headers.set("X-Infinicanvas-IP", ip);
    headers.set("X-Infinicanvas-Proxy", process.env.AUTH_PROXY_SECRET);
  }
  return fetch(
    "https://infinicanvas.nearbycoder.workers.dev" +
      (action === "mcp-register" ? "/oauth/register" : "/api/auth/" + action),
    {
      method: "POST",
      headers,
      body: request.body,
      redirect: "manual",
    },
  );
}
