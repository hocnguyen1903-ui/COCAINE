/**
 * Xác thực nội bộ giữa Google Apps Script và Supabase Edge Functions qua x-internal-key.
 */

export function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" }
  });
}

export function errorResponse(message: string, status = 400): Response {
  return jsonResponse({ ok: false, error: message }, status);
}

/**
 * So sánh chuỗi theo thời gian hằng số để tránh timing attack.
 */
export function constantTimeEqual(a: string, b: string): boolean {
  const sa = String(a || "");
  const sb = String(b || "");
  if (sa.length !== sb.length) return false;
  let diff = 0;
  for (let i = 0; i < sa.length; i++) {
    diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Kiểm tra header x-internal-key; trả về null nếu hợp lệ, hoặc Response lỗi nếu từ chối.
 */
export function requireInternalAuth(req: Request): Response | null {
  const expectedKey = (Deno.env.get("INTERNAL_API_KEY") || "").trim();
  if (!expectedKey) {
    return errorResponse("Server chưa cấu hình INTERNAL_API_KEY", 500);
  }
  const providedKey = (req.headers.get("x-internal-key") || "").trim();
  if (!providedKey || !constantTimeEqual(providedKey, expectedKey)) {
    return errorResponse("Unauthorized", 401);
  }
  return null;
}
