/**
 * Temporary fail-closed boundary until AMO-30 installs verified server identity.
 *
 * Preview and Production must never fall through to the anonymous in-memory
 * runner, whether or not CopilotKit Intelligence is configured. Development
 * keeps the starter demo behavior so local UI work can continue.
 */
export function guardManagedChat(
  _managed: boolean,
  development: boolean,
): Response | undefined {
  if (!development) {
    return Response.json(
      { error: 'Authentication required' },
      { status: 503, headers: { 'cache-control': 'no-store' } },
    );
  }
}
