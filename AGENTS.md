# AMO-2027 agent instructions

Use native CopilotKit, Mastra, AG-UI and Supabase. Use Vercel Preview for acceptance. OpenBot is a service offering, not an application dependency.

On the AMO development workstation, prefer /home/sk/amo/ as the primary checkout and /home/sk/amo-wt/ for isolated worktrees. If these paths are unavailable (for example, in CI or another workstation), use the verified repository checkout and an approved isolated worktree location. Verify branch and remote before edits. Preserve existing files and credentials. Obtain explicit approval before merging, deploying to production, modifying hosted databases or enabling paid inference.

Read relevant skills in .agents/skills; .claude/skills uses relative links. Verify official documentation and package compatibility. Run focused tests and update Linear AMO-80 with evidence.

## Boundaries and constraints

- Do not expose credentials or secrets.
- Do not merge PRs or deploy to production without explicit approval.
- Do not modify hosted databases or enable paid inference without explicit approval.
- Do not delete existing files or worktrees without explicit approval.
- Do not bypass security or CI checks.
