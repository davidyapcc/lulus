/** The part of Cloudflare's rate-limit binding that Lulus uses. */
export interface RateLimiter {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export function tooManyRequests(): Response {
  return Response.json(
    { error: "Too many requests. Try again in a minute." },
    { status: 429, headers: { "retry-after": "60" } },
  );
}
