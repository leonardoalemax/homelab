import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";

// Basic auth em todo o app, inclusive /api/* (que injeta a API key no backend).
// Sem WEB_PASSWORD definida o app fica fechado: melhor falhar do que abrir.
export function proxy(req: NextRequest) {
  const user = process.env.WEB_USER || "admin";
  const password = process.env.WEB_PASSWORD ?? "";

  if (!password) {
    return new NextResponse("WEB_PASSWORD não configurada (INVENTARIO_WEB_PASSWORD no .env do homelab).", { status: 503 });
  }

  const header = req.headers.get("authorization") ?? "";
  if (header.startsWith("Basic ")) {
    const decoded = Buffer.from(header.slice(6), "base64").toString("utf8");
    const sep = decoded.indexOf(":");
    if (sep >= 0 && same(decoded.slice(0, sep), user) && same(decoded.slice(sep + 1), password)) {
      return NextResponse.next();
    }
  }

  return new NextResponse("Autenticação necessária", {
    status: 401,
    headers: { "WWW-Authenticate": 'Basic realm="Inventario", charset="UTF-8"' },
  });
}

function same(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
