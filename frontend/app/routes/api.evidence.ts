import fs from "fs/promises";
import path from "path";
import { getEarningsEvidenceDir } from "~/utils/paths.server";

export async function loader({ request }: { request: Request }) {
  const url = new URL(request.url);
  const fileParam = url.searchParams.get("file");

  if (!fileParam || typeof fileParam !== "string") {
    return new Response("file parameter required", { status: 400 });
  }

  // Security: prevent null bytes and absolute paths
  if (fileParam.includes("\0") || path.isAbsolute(fileParam)) {
    return new Response("Invalid file path", { status: 400 });
  }

  const baseDir = path.resolve(getEarningsEvidenceDir());
  const normalized = path.normalize(fileParam);
  const targetPath = path.resolve(baseDir, normalized);

  // Must strictly reside inside evidence directory
  const baseDirWithSep = baseDir.endsWith(path.sep) ? baseDir : baseDir + path.sep;
  if (!targetPath.startsWith(baseDirWithSep)) {
    return new Response("Forbidden", { status: 403 });
  }

  // Resolve realpath to guard against symlink escapes
  let realBaseDir: string;
  try {
    realBaseDir = await fs.realpath(baseDir);
  } catch (err: unknown) {
    if ((err as { code?: string })?.code === "ENOENT") {
      return new Response("File not found", { status: 404 });
    }
    return new Response("Forbidden", { status: 403 });
  }

  try {
    await fs.lstat(targetPath);
  } catch (err: unknown) {
    if ((err as { code?: string })?.code === "ENOENT") {
      return new Response("File not found", { status: 404 });
    }
    return new Response("Forbidden", { status: 403 });
  }

  const realTargetPath = await fs.realpath(targetPath).catch(() => null);
  const realBaseWithSep = realBaseDir.endsWith(path.sep) ? realBaseDir : realBaseDir + path.sep;
  if (!realTargetPath || !realTargetPath.startsWith(realBaseWithSep)) {
    return new Response("Forbidden", { status: 403 });
  }

  try {
    const stats = await fs.stat(realTargetPath);
    if (!stats.isFile()) {
      return new Response("Not a file", { status: 404 });
    }

    const content = await fs.readFile(realTargetPath);
    const ext = path.extname(realTargetPath).toLowerCase();

    let contentType = "application/octet-stream";
    if (ext === ".json") contentType = "application/json; charset=utf-8";
    else if (ext === ".md") contentType = "text/markdown; charset=utf-8";
    else if (ext === ".csv") contentType = "text/csv; charset=utf-8";
    else if (ext === ".html" || ext === ".htm") contentType = "text/html; charset=utf-8";
    else if (ext === ".pdf") contentType = "application/pdf";
    else if (ext === ".txt" || ext === ".log") contentType = "text/plain; charset=utf-8";

    const headers: Record<string, string> = {
      "Content-Type": contentType,
      "Content-Disposition": `inline; filename="${path.basename(realTargetPath)}"`,
      "X-Content-Type-Options": "nosniff",
    };

    if (ext === ".html" || ext === ".htm") {
      headers["Content-Security-Policy"] = "default-src 'none'; style-src 'unsafe-inline'; sandbox";
    }

    return new Response(content, {
      status: 200,
      headers,
    });
  } catch {
    return new Response("File not found", { status: 404 });
  }
}
