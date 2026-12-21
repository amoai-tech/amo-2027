/** Temporary fail-closed boundary until AMO-30 installs verified identity. */
export function guardManagedChat(managed: boolean, development: boolean): Response | undefined {
  if (managed && !development) {
    return Response.json({ error: 'Managed chat requires authentication setup' }, { status: 503 });
  }
}
