// Route-level probe: imports the real route module and invokes every exported
// HTTP method. Without a verified Supabase session (and in this standalone
// process, without a request cookie jar), the route must return 401 before any
// agent/model dispatch.
const route = await import("../src/app/api/copilotkit/[[...slug]]/route.ts");

const calls = [
  ["GET", route.GET],
  ["POST", route.POST],
  ["PATCH", route.PATCH],
  ["DELETE", route.DELETE],
] as const;

const results = [];
for (const [method, handler] of calls) {
  const response = await handler(
    new Request("http://localhost/api/copilotkit", { method }),
  );
  results.push({
    method,
    status: response.status,
    cacheControl: response.headers.get("cache-control"),
    body: await response.text(),
  });
}
console.log("__PROBE__" + JSON.stringify(results));
