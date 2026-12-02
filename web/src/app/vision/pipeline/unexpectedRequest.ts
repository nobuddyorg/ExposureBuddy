/** A message `handler` was never meant to get: names what arrived, so a misrouted port is diagnosable. */
export function unexpectedRequest(handler: string, request: unknown): Error {
  const type = (request as { type?: unknown } | null)?.type;
  return new Error(
    `The ${handler} got a request it does not know: ${String(type)}.`,
  );
}
