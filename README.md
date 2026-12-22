# Lulus

Leave and expense claims where an AI agent can draft, but only a signed-in person can submit and only a manager can approve. *Lulus* is Malay for "approved".

**Status: in development.** The rules, database and tests are in place for leave. The MCP server, the web app and expense claims are not built yet.

## The approval boundary

| Rule | Enforced by |
| --- | --- |
| An agent can only save and discard drafts | The request service, plus a database check on the audit log |
| Nobody decides their own request | The request service, plus a database check |
| A decision applies to exactly what the manager saw | A version number checked in the same statement as the write |
| A request is decided once | The same version check, plus one audit event per version |
| Every change is logged with who, how and what it said | The same transaction as the change, in an append-only table |

Why it works this way: [ADR 0001](docs/adr/0001-approval-boundary.md). How leave days are worked out, and what isn't covered: [ADR 0002](docs/adr/0002-leave-policy.md). Terms: [CONTEXT.md](CONTEXT.md).

> A demo, not an HR product. Use made-up people only.

## Develop

Needs Node 24 or later and pnpm.

```sh
pnpm install
pnpm check          # lint, types and tests
pnpm test:coverage
```

Tests run against a real local Cloudflare D1 database, with the files in `migrations/` applied.

## License

[MIT](LICENSE)
