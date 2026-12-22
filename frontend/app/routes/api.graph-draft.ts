import type { Route } from "./+types/api.graph-draft";
import {
  discardGraphDraft,
  isValidGraphSymbol,
  promoteGraphDraft,
  promoteGraphDraftsBatch,
} from "~/utils/graph-draft.server";

export async function action({ request }: Route.ActionArgs) {
  if (request.method.toUpperCase() !== "POST") {
    return Response.json({ ok: false, error: "Method Not Allowed" }, { status: 405 });
  }
  const origin = request.headers.get("origin");
  if (!origin || origin !== new URL(request.url).origin) {
    return Response.json({ ok: false, error: "Forbidden" }, { status: 403 });
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return Response.json({ ok: false, error: "Invalid form payload" }, { status: 400 });
  }

  const rawIntent = formData.get("intent");
  const intent = typeof rawIntent === "string" ? rawIntent.trim() : "";

  if (intent === "batch_promote") {
    const rawEntries = formData.getAll("symbols");
    const parsedSymbols = rawEntries
      .flatMap((entry) => (typeof entry === "string" ? entry.split(",") : []))
      .map((s) => isValidGraphSymbol(s))
      .filter((s): s is string => s !== null);

    if (parsedSymbols.length === 0) {
      return Response.json(
        {
          ok: false,
          partial: false,
          promoted: [],
          failed: [],
          error: "请选择至少一份有效的待发布草稿",
        },
        { status: 400 },
      );
    }
    const batchResult = await promoteGraphDraftsBatch(parsedSymbols);
    return Response.json(batchResult, { status: batchResult.promoted.length > 0 ? 200 : 400 });
  }

  const rawSymbol = formData.get("symbol");
  const symbol = isValidGraphSymbol(typeof rawSymbol === "string" ? rawSymbol : "");
  if (!symbol) {
    return Response.json({ ok: false, error: "无效标的代码" }, { status: 400 });
  }

  if (intent === "promote") {
    const result = await promoteGraphDraft(symbol);
    return Response.json(result, { status: result.ok ? 200 : 400 });
  }
  if (intent === "discard") {
    const result = await discardGraphDraft(symbol);
    return Response.json(result, { status: result.ok ? 200 : 400 });
  }

  return Response.json({ ok: false, error: "未知操作类型" }, { status: 400 });
}
