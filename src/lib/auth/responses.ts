import { NextResponse } from "next/server";
import { authErrorPath } from "@/lib/auth/redirect";

/**
 * Cache headers for responses that set or clear auth cookies. Mirrors the
 * headers `@supabase/ssr` asks for so a CDN/reverse proxy never caches one
 * user's session response for another user.
 */
export const NO_STORE_HEADERS = {
  "Cache-Control": "private, no-cache, no-store, must-revalidate, max-age=0",
  Expires: "0",
  Pragma: "no-cache",
} as const;

export function applyNoStore<T extends NextResponse>(response: T): T {
  for (const [key, value] of Object.entries(NO_STORE_HEADERS)) {
    response.headers.set(key, value);
  }
  return response;
}

/** 303 See Other to an internal path (never an absolute external URL). */
export function redirectTo(
  request: Request,
  path: string,
  status = 303,
): NextResponse {
  return applyNoStore(
    NextResponse.redirect(new URL(path, request.url), status),
  );
}

/** 303 back to `/auth` with a fixed error code and a sanitized `next`. */
export function redirectToAuthError(
  request: Request,
  code: string,
  next: unknown,
): NextResponse {
  return redirectTo(request, authErrorPath(code, next));
}

export function forbiddenResponse(): NextResponse {
  return applyNoStore(
    new NextResponse("Forbidden", {
      status: 403,
      headers: { "content-type": "text/plain; charset=utf-8" },
    }),
  );
}
