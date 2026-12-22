export function tooManyRequests(): Response {
  return Response.json(
    { error: "Too many requests. Try again in a minute." },
    { status: 429, headers: { "retry-after": "60" } },
  );
}
