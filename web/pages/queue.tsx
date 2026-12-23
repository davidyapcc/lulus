import { useQuery } from "@tanstack/react-query";
import { queueQuery } from "../api.ts";
import { Failure, Loading, PageTitle, RequestList } from "../parts.tsx";

export function QueuePage() {
  const queue = useQuery(queueQuery);
  return (
    <>
      <PageTitle>To approve</PageTitle>
      {queue.isPending && <Loading />}
      {queue.error && <Failure error={queue.error} />}
      {queue.data?.length === 0 && (
        <p className="quiet">Nothing is waiting for you. You can't approve your own requests.</p>
      )}
      {queue.data && <RequestList requests={queue.data} showName />}
    </>
  );
}
