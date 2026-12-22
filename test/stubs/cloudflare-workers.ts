// The OAuth library imports this from the Workers runtime, which Node doesn't have. It only uses the
// class to recognise handlers written as entrypoints, and Lulus has none.
export class WorkerEntrypoint {}
