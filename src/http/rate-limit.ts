export function tooManyRequests(): Response {
  return Response.json(
    { error: { code: "too_many_requests", message: "Too many requests. Try again in a minute." } },
    { status: 429, headers: { "retry-after": "60" } },
  );
}
