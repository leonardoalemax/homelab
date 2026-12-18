// Proxy /api/* -> backend Go. A API key fica só no servidor do Next.
const BACKEND = process.env.BACKEND_URL ?? "http://localhost:8079";
const API_KEY = process.env.API_KEY ?? "";

type Ctx = { params: Promise<{ path: string[] }> };

async function forward(req: Request, { params }: Ctx) {
  const { path } = await params;
  const url = new URL(req.url);
  const target = `${BACKEND}/api/${path.map(encodeURIComponent).join("/")}${url.search}`;

  const headers = new Headers();
  const ct = req.headers.get("content-type");
  if (ct) headers.set("content-type", ct);
  if (API_KEY) headers.set("authorization", `Bearer ${API_KEY}`);

  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  const res = await fetch(target, {
    method: req.method,
    headers,
    body: hasBody ? await req.arrayBuffer() : undefined,
    cache: "no-store",
  });

  return new Response(res.status === 204 ? null : res.body, {
    status: res.status,
    headers: { "content-type": res.headers.get("content-type") ?? "application/json" },
  });
}

export const dynamic = "force-dynamic";
export { forward as GET, forward as POST, forward as PUT, forward as PATCH, forward as DELETE };
