/**
 * Whose limit a request counts towards: its IP address, or its network for IPv6. There one person
 * usually has the whole second half of the address, and can use a new one for every request.
 */
export function addressOf(request: Request): string {
  const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
  if (!ip.includes(":")) return ip;
  // "::" stands for as many zeros as it takes to make eight groups.
  const zeros = "0:".repeat(9 - ip.split(":").length);
  return ip.replace("::", `:${zeros}`).split(":").slice(0, 4).join(":");
}

export function tooManyRequests(): Response {
  return Response.json(
    { error: { code: "too_many_requests", message: "Too many requests. Try again in a minute." } },
    { status: 429, headers: { "retry-after": "60" } },
  );
}
