// Route-level probe: imports the real route module and invokes every exported
// HTTP method. Run only with NODE_ENV=production so the temporary fail-closed
// guard returns before any agent/model dispatch.
import path from "node:path";
import { pathToFileURL } from "node:url";

const routePath = path.resolve(
  process.cwd(),
  "src/app/api/copilotkit/[[...slug]]/route.ts",
);
const route = await import(pathToFileURL(routePath).href);

const methods = ["GET", "POST", "PATCH", "DELETE"] as const;
const results = [];
for (const method of methods) {
  const handler = route[method] as (request: Request) => Promise<Response>;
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
