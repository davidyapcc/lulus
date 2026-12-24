// The few pages the Worker renders itself. The rest of the web app is in web/.

export function errorPage(message: string, status: number, headers?: Headers): Response {
  return page(
    "Sign-in failed",
    `<h1>Sign-in failed</h1><p>${escapeHtml(message)}</p><p><a href="/">Go to Lulus</a></p>`,
    status,
    headers,
  );
}

/** For a server without a GitHub OAuth App. The demo still works on one. */
export function noGithubPage(): Response {
  return errorPage("GitHub sign-in isn't set up here. You can start a demo instead.", 503);
}

/** `title` and `body` are HTML, so anything from outside must go through `escapeHtml` first. */
export function page(
  title: string,
  body: string,
  status: number,
  headers = new Headers(),
): Response {
  headers.set("content-type", "text/html; charset=utf-8");
  return new Response(
    `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>:root{color-scheme:light dark}body{font:1rem/1.5 system-ui,sans-serif;max-width:34rem;margin:3rem auto;padding:0 1rem}
.warn{border:1px solid #bf8700;padding:.75rem;border-radius:6px}
button{font:inherit;padding:.5rem 1.25rem}</style></head>
<body>${body}</body></html>`,
    { status, headers },
  );
}

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

export function redirect(location: string, headers = new Headers()): Response {
  headers.set("location", location);
  return new Response(null, { status: 302, headers });
}
