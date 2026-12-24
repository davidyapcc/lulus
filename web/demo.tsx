import { useMutation } from "@tanstack/react-query";
import type { Me } from "../src/http/api.ts";
import { type ApiFailure, startDemo, switchPerson } from "./api.ts";
import { formatMoment } from "./format.ts";
import { Failure } from "./parts.tsx";

export function StartDemo() {
  const start = useMutation<void, ApiFailure>({
    mutationFn: startDemo,
    // A fresh page, so nothing from before the demo is left on screen.
    onSuccess: () => window.location.assign("/"),
  });
  return (
    <>
      <button
        type="button"
        className="primary"
        // Stays off after it works, while the fresh page loads.
        disabled={start.isPending || start.isSuccess}
        onClick={() => start.mutate()}
      >
        Try the demo
      </button>
      {start.error && <Failure error={start.error} />}
    </>
  );
}

/** Lets a visitor act as anyone in their demo company. Each is a separate person to the server. */
export function DemoBar({ me, demo }: { readonly me: Me; readonly demo: NonNullable<Me["demo"]> }) {
  const change = useMutation<void, ApiFailure, (typeof demo.people)[number]>({
    mutationFn: ({ employeeId }) => switchPerson(employeeId),
    // To the page where this person has something to do.
    onSuccess: (_result, { role }) => window.location.assign(role === "manager" ? "/queue" : "/"),
  });
  return (
    <aside className="demo" aria-label="Demo">
      <p>
        This made-up company is only for you. It's deleted on {formatMoment(demo.endsAt)}, Malaysia
        time.
      </p>
      <fieldset className="actions" disabled={change.isPending}>
        <legend>You are</legend>
        {demo.people.map((person) => (
          <button
            type="button"
            key={person.employeeId}
            aria-pressed={person.employeeId === me.employeeId}
            onClick={() => change.mutate(person)}
          >
            {person.name}, {person.role}
          </button>
        ))}
      </fieldset>
      {change.error && <Failure error={change.error} />}
    </aside>
  );
}

/** How a visitor connects their own agent to the demo. It connects as whoever they are now. */
export function ConnectAgent({ me }: { readonly me: Me }) {
  const url = `${window.location.origin}/mcp`;
  return (
    <details>
      <summary>Connect your own AI agent</summary>
      <p>
        Add this MCP server to Claude or another client, and allow it in this browser when it asks.
        It connects as {me.name} and can only draft.
      </p>
      <pre>{url}</pre>
      <p>In Claude Code:</p>
      <pre>claude mcp add --transport http lulus {url}</pre>
      <p>Then ask it to draft some leave or an expense claim, and open the link it gives you.</p>
    </details>
  );
}
