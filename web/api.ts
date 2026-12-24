import {
  MutationCache,
  QueryCache,
  QueryClient,
  queryOptions,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import type { ClaimInput, Decision, LeaveInput } from "../src/core/requests.ts";
import type { AnyRequest, ApiError, LeaveBalance, Me, RequestDetail } from "../src/http/api.ts";

/** A refusal from the server. Its message is written for the person to read. */
export class ApiFailure extends Error {
  readonly code: ApiError["code"] | "offline";
  constructor({ code, message }: { code: ApiFailure["code"]; message: string }) {
    super(message);
    this.code = code;
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(`/api${path}`, {
    method,
    ...(body === undefined
      ? {}
      : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }),
  }).catch(() => {
    throw new ApiFailure({ code: "offline", message: "Lulus can't be reached. Try again." });
  });
  if (response.status === 204) return undefined as T;
  // Not every answer is from Lulus: when the Worker itself fails, Cloudflare sends a web page.
  const result = await response.json().catch(() => {
    throw new ApiFailure({ code: "fault", message: "Something went wrong in Lulus. Try again." });
  });
  if (!response.ok) throw new ApiFailure((result as { error: ApiError }).error);
  return result as T;
}

const ME = ["me"];

/** Asks who is signed in again, which shows the sign-in page if a session has ended. */
function onFailure(error: Error): void {
  if (error instanceof ApiFailure && error.code === "signed_out") {
    void queryClient.resetQueries({ queryKey: ME });
  }
}

export const queryClient: QueryClient = new QueryClient({
  queryCache: new QueryCache({
    onError: (error, query) => {
      if (query.queryKey !== ME) onFailure(error);
    },
  }),
  mutationCache: new MutationCache({ onError: onFailure }),
  defaultOptions: { queries: { retry: false } },
});

export const meQuery = queryOptions<Me, ApiFailure>({
  queryKey: ME,
  queryFn: () => call("GET", "/me"),
});
export const balancesQuery = (year: number) =>
  queryOptions<LeaveBalance[], ApiFailure>({
    queryKey: ["balances", year],
    queryFn: () => call("GET", `/balances/${year}`),
  });
export const requestsQuery = queryOptions<AnyRequest[], ApiFailure>({
  queryKey: ["requests"],
  queryFn: () => call("GET", "/requests"),
});
export const queueQuery = queryOptions<AnyRequest[], ApiFailure>({
  queryKey: ["queue"],
  queryFn: () => call("GET", "/queue"),
});
export const requestQuery = (id: string) =>
  queryOptions<RequestDetail, ApiFailure>({
    queryKey: ["request", id],
    queryFn: () => call("GET", `/requests/${id}`),
    // A request must not change on screen while someone is deciding. If it changed on the server,
    // the version they send is out of date and the server refuses it.
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

/** What a person can do to a request they are looking at. */
export type RequestAction =
  | { readonly type: "submit" | "withdraw" | "discard" }
  | { readonly type: "decide"; readonly decision: Decision };

/** Acts on exactly the version of the request that is on screen. */
export function useRequestAction({ id, version }: AnyRequest) {
  const client = useQueryClient();
  return useMutation<unknown, ApiFailure, RequestAction>({
    mutationFn: (action) =>
      action.type === "decide"
        ? call("POST", `/requests/${id}/decision`, { version, ...action.decision })
        : call("POST", `/requests/${id}/${action.type}`, { version }),
    onSuccess: (_result, action) => {
      // Its page closes, and there is nothing left to load.
      if (action.type === "discard") client.removeQueries({ queryKey: ["request", id] });
      return client.invalidateQueries({ predicate: (query) => query.queryKey !== ME });
    },
  });
}

type Content = { readonly leave: Required<LeaveInput> } | { readonly claim: ClaimInput };

/** Saves a new draft, or a new version of an existing request. */
export function useSaveRequest(existing: AnyRequest | undefined) {
  const client = useQueryClient();
  return useMutation<AnyRequest, ApiFailure, Content>({
    mutationFn: (content) =>
      existing
        ? call("PUT", `/requests/${existing.id}`, { version: existing.version, ...content })
        : call("POST", "/requests", content),
    onSuccess: () => client.invalidateQueries({ predicate: (query) => query.queryKey !== ME }),
  });
}

/** Makes a demo company for this visitor and signs them in to it. */
export const startDemo = (): Promise<void> => call("POST", "/demo");

/** Carries on as someone else in the demo company. */
export const switchPerson = (employeeId: string): Promise<void> =>
  call("POST", "/demo/person", { employeeId });

export async function signOut(): Promise<void> {
  try {
    await call("POST", "/sign-out");
  } catch {
    // Not reported here: the fresh page shows whether they are still signed in.
  }
  // Everything on screen belonged to the person who left.
  window.location.assign("/");
}
