import type { Instrumentation } from "next";

/**
 * Server errors as one structured line for the platform's log drain or error
 * monitor (docs/operations.md). Deliberately without the error message, query
 * string or headers: they can carry supplier data, prices or credentials.
 * ERROR_REPORT_URL, if set, receives the same fields.
 */
export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  const report = {
    event: "server.error",
    time: new Date().toISOString(),
    name: error instanceof Error ? error.name : typeof error,
    digest: typeof error === "object" && error !== null && "digest" in error ? String(error.digest) : undefined,
    method: request.method,
    path: request.path.split("?")[0],
    route: context.routePath,
    routeType: context.routeType,
  };
  console.error(JSON.stringify(report));
  if (process.env.ERROR_REPORT_URL)
    await fetch(process.env.ERROR_REPORT_URL, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(report), signal: AbortSignal.timeout(2000) }).catch(() => undefined);
};
