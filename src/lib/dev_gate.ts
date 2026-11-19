// The dev site's fixed-password gate (see src/middleware.ts). Web Crypto only, so it runs in middleware.
export const DEV_COOKIE = "dev_gate";
export async function devToken(password: string): Promise<string> {
  const bytes = new TextEncoder().encode(`${password}:dev-gate`);
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
}
