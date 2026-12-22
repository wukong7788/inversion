import type { Route } from "./+types/api.starred";
import { toggleStarred } from "~/utils/starred.server";

export async function action({ request }: Route.ActionArgs) {
  if (request.method.toUpperCase() !== "POST") {
    return Response.json({ error: "Method Not Allowed" }, { status: 405 });
  }
  const origin = request.headers.get("origin");
  if (!origin || origin !== new URL(request.url).origin) {
    return Response.json({ error: "Forbidden" }, { status: 403 });
  }
  let rawSymbol: unknown = null;
  const contentType = request.headers.get("content-type")?.toLowerCase() ?? "";
  if (contentType.includes("application/json")) {
    try {
      const body: unknown = await request.json();
      if (body && typeof body === "object" && !Array.isArray(body) && "symbol" in body) {
        rawSymbol = body.symbol;
      }
    } catch {
      return Response.json({ error: "Invalid JSON payload" }, { status: 400 });
    }
  } else {
    const formData = await request.formData();
    rawSymbol = formData.get("symbol");
  }

  if (typeof rawSymbol !== "string" || !rawSymbol.trim()) {
    return Response.json({ error: "Missing symbol" }, { status: 400 });
  }

  const result = toggleStarred(rawSymbol.trim());
  return Response.json(result);
}
