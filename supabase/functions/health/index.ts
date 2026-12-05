import { errorResponse, jsonResponse, requireInternalAuth } from "../_shared/auth.ts";
import { sheetsGetValues } from "../_shared/google-sheets.ts";

/**
 * Endpoint kiểm tra kết nối GAS <-> Supabase Edge Function và Google Sheets API v4.
 */
Deno.serve(async (req: Request) => {
  const authError = requireInternalAuth(req);
  if (authError) return authError;

  let body: { checkSheets?: boolean } = {};
  if (req.method === "POST") {
    try {
      const text = await req.text();
      if (text.trim()) body = JSON.parse(text);
    } catch {
      return errorResponse("Invalid JSON payload", 400);
    }
  }

  const result: Record<string, unknown> = {
    ok: true,
    ts: new Date().toISOString()
  };

  if (body.checkSheets) {
    try {
      const rows = await sheetsGetValues("DATABCONS!A1:B2");
      result.sheets = { ok: true, sampleRows: rows.length };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return jsonResponse({ ok: false, ts: result.ts, sheets: { ok: false, error: message } }, 502);
    }
  }

  return jsonResponse(result, 200);
});
