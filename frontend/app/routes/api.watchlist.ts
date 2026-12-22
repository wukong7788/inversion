import type { Route } from "./+types/api.watchlist";
import {
  addSymbolToGroup,
  addWatchlistGroup,
  deleteWatchlistGroup,
  removeSymbolFromGroup,
} from "~/utils/watchlist.server";

export async function action({ request }: Route.ActionArgs) {
  if (request.method.toUpperCase() !== "POST") {
    return Response.json({ ok: false, error: "Method Not Allowed" }, { status: 405 });
  }
  const origin = request.headers.get("origin");
  if (!origin || origin !== new URL(request.url).origin) {
    return Response.json({ ok: false, error: "Forbidden" }, { status: 403 });
  }

  let intent = "";
  let group = "";
  let symbol = "";

  const contentType = request.headers.get("content-type")?.toLowerCase() ?? "";
  if (contentType.includes("application/json")) {
    try {
      const body: unknown = await request.json();
      if (body && typeof body === "object" && !Array.isArray(body)) {
        const rec = body as Record<string, unknown>;
        intent = typeof rec.intent === "string" ? rec.intent : "";
        group = typeof rec.group === "string" ? rec.group : "";
        symbol = typeof rec.symbol === "string" ? rec.symbol : "";
      }
    } catch {
      return Response.json({ ok: false, error: "Invalid JSON payload" }, { status: 400 });
    }
  } else {
    const formData = await request.formData();
    const rawIntent = formData.get("intent");
    const rawGroup = formData.get("group");
    const rawSymbol = formData.get("symbol");
    intent = typeof rawIntent === "string" ? rawIntent : "";
    group = typeof rawGroup === "string" ? rawGroup : "";
    symbol = typeof rawSymbol === "string" ? rawSymbol : "";
  }

  let result;
  if (intent === "add_group") {
    result = addWatchlistGroup(group);
  } else if (intent === "delete_group") {
    result = deleteWatchlistGroup(group);
  } else if (intent === "add_symbol") {
    result = addSymbolToGroup(group, symbol);
  } else if (intent === "remove_symbol") {
    result = removeSymbolFromGroup(group, symbol);
  } else {
    return Response.json({ ok: false, error: `Unsupported intent: ${intent}` }, { status: 400 });
  }

  return Response.json(result, { status: result.ok ? 200 : 400 });
}
