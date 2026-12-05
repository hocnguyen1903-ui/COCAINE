/**
 * Google Sheets API v4 client (chỉ đọc) dùng Service Account RS256 JWT.
 */

const SHEETS_SCOPE = "https://www.googleapis.com/auth/spreadsheets.readonly";
const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";

let cachedAccessToken = "";
let cachedTokenExpiresAt = 0;

function base64UrlEncode(input: Uint8Array | string): string {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function pemToArrayBuffer(pem: string): ArrayBuffer {
  const normalized = pem
    .replace(/\\n/g, "\n")
    .replace(/-----BEGIN PRIVATE KEY-----/g, "")
    .replace(/-----END PRIVATE KEY-----/g, "")
    .replace(/\s+/g, "");
  const binary = atob(normalized);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

async function getGoogleAccessToken(): Promise<string> {
  const nowSec = Math.floor(Date.now() / 1000);
  if (cachedAccessToken && nowSec < cachedTokenExpiresAt - 60) {
    return cachedAccessToken;
  }

  const clientEmail = (Deno.env.get("GOOGLE_SA_CLIENT_EMAIL") || "").trim();
  const privateKeyPem = (Deno.env.get("GOOGLE_SA_PRIVATE_KEY") || "").trim();
  if (!clientEmail || !privateKeyPem) {
    throw new Error("Thiếu biến môi trường GOOGLE_SA_CLIENT_EMAIL hoặc GOOGLE_SA_PRIVATE_KEY");
  }

  const header = { alg: "RS256", typ: "JWT" };
  const claimSet = {
    iss: clientEmail,
    scope: SHEETS_SCOPE,
    aud: TOKEN_ENDPOINT,
    iat: nowSec,
    exp: nowSec + 3600
  };

  const signingInput = `${base64UrlEncode(JSON.stringify(header))}.${base64UrlEncode(JSON.stringify(claimSet))}`;
  const cryptoKey = await crypto.subtle.importKey(
    "pkcs8",
    pemToArrayBuffer(privateKeyPem),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sigBuffer = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    cryptoKey,
    new TextEncoder().encode(signingInput)
  );
  const jwt = `${signingInput}.${base64UrlEncode(new Uint8Array(sigBuffer))}`;

  const tokenRes = await fetch(TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: jwt
    })
  });

  const tokenData = await tokenRes.json();
  if (!tokenRes.ok || !tokenData.access_token) {
    throw new Error(
      `Không thể lấy Google OAuth token (${tokenRes.status}): ${tokenData.error_description || tokenData.error || "Unknown"}`
    );
  }

  cachedAccessToken = tokenData.access_token;
  cachedTokenExpiresAt = nowSec + Math.min(Number(tokenData.expires_in) || 3600, 3000);
  return cachedAccessToken;
}

function getSpreadsheetId(): string {
  const id = (Deno.env.get("GOOGLE_SHEET_ID") || "").trim();
  if (!id) throw new Error("Thiếu biến môi trường GOOGLE_SHEET_ID");
  return id;
}

/**
 * Đọc một dải ô từ Google Sheets API v4.
 */
export async function sheetsGetValues(
  range: string,
  valueRenderOption: "FORMATTED_VALUE" | "UNFORMATTED_VALUE" | "FORMULA" = "FORMATTED_VALUE",
  dateTimeRenderOption?: "SERIAL_NUMBER" | "FORMATTED_STRING"
): Promise<unknown[][]> {
  const token = await getGoogleAccessToken();
  const sheetId = getSpreadsheetId();
  const params = new URLSearchParams({ valueRenderOption });
  if (dateTimeRenderOption) params.set("dateTimeRenderOption", dateTimeRenderOption);

  const url =
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values/${encodeURIComponent(range)}` +
    `?${params.toString()}`;

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` }
  });
  const body = await res.json();
  if (!res.ok) {
    throw new Error(`Sheets API lỗi (${res.status}) khi đọc '${range}': ${body?.error?.message || "Unknown"}`);
  }
  return Array.isArray(body.values) ? body.values : [];
}

/**
 * Đọc đồng thời nhiều dải ô qua batchGet và trả về map theo đúng thứ tự ranges đầu vào.
 */
export async function sheetsBatchGetValues(
  ranges: string[],
  valueRenderOption: "FORMATTED_VALUE" | "UNFORMATTED_VALUE" | "FORMULA" = "FORMATTED_VALUE",
  dateTimeRenderOption?: "SERIAL_NUMBER" | "FORMATTED_STRING"
): Promise<Record<string, unknown[][]>> {
  if (!ranges.length) return {};
  const token = await getGoogleAccessToken();
  const sheetId = getSpreadsheetId();
  const params = new URLSearchParams();
  for (const r of ranges) params.append("ranges", r);
  params.set("valueRenderOption", valueRenderOption);
  if (dateTimeRenderOption) params.set("dateTimeRenderOption", dateTimeRenderOption);

  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values:batchGet?${params.toString()}`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` }
  });
  const body = await res.json();
  if (!res.ok) {
    throw new Error(`Sheets batchGet lỗi (${res.status}): ${body?.error?.message || "Unknown"}`);
  }

  const out: Record<string, unknown[][]> = {};
  const valueRanges = Array.isArray(body.valueRanges) ? body.valueRanges : [];
  for (let i = 0; i < ranges.length; i++) {
    const vr = valueRanges[i];
    out[ranges[i]] = Array.isArray(vr?.values) ? vr.values : [];
  }
  return out;
}
