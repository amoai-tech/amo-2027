import type { NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/proxy";

/**
 * Next.js 16 Proxy (the `middleware.ts` replacement). Refreshes the Supabase
 * session and protects `/app` and `/wizard`. See `src/lib/supabase/proxy.ts`.
 */
export async function proxy(request: NextRequest) {
  return await updateSession(request);
}

export const config = {
  matcher: [
    /*
     * Run on application routes and API routes, skipping Next.js internals and
     * static assets. `_next/static`, `_next/image` and common public file
     * extensions never need auth cookies or session refresh.
     */
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|css|js|map|txt|xml|woff|woff2|ttf|otf)$).*)",
  ],
};
