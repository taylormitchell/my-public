# Workspace migrations

Owns the intent behind workspace schema upgrades.

## Shared rules

**MIG-01 Explicit upgrades.** An upgrade is never silent: when a workspace's stored schema version is behind, the client lists each pending migration and runs them only on Run; Not now defers until the next launch. Why: DEC-51.

**MIG-06 Standard files.** Ori reads and writes only the standard forms at every version, so a leftover `.block` or `.link` file, such as one restored from trash, is a plain text file. Why: ORI-70b, ORI-87.

**MIG-07 Held steps.** A step can be held while a rollout across hosts is under way: it counts toward the version Ori understands, so writes stay allowed, but no client prompts for it. It runs only when explicitly asked. Why: ORI-93.
