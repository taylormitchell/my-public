# Decision log

A dated record of Taylor's product decisions and the judgments behind the behavior contracts. Contracts state only current behavior and cite these entries by bare ID (for example "Why: ORI-82."). History, owner quotes, and the reasons for a change live here and in git.

## Reading an entry

- ORI-xx entries are owner decisions and requests, numbered in the order they were recorded. ORI-01 to ORI-33 were the owner's answers to the 2026-10-10 review questions.
- DEC-xx entries are judgments behind contracts: owner decisions carried out with agent-selected details, and judgments the owner adopted with the catalogue. Entries without a specific date were adopted on 2026-10-10 and say "date approximate".
- OD-xx entries are open owner decisions or questions that were later resolved. Open ones are in [open.md](open.md); resolved ones are in their month file with a pointer to the deciding entry.
- Owner quotes are verbatim as recorded. "Agent-selected" lists details an agent chose within an owner decision; they are open to the owner's revision unless noted. "Relayed" means the owner's words were passed on by a coordinator or another session rather than recorded directly.
- The old log issued three numbers twice. The first entry keeps the plain ID and the second has a `b` suffix: ORI-70 (the web shows where a symlinked item lives) and ORI-70b (standard files); DEC-47 (Enter continues the effective type) and DEC-47b (one selection in the TUI); DEC-51 (explicit workspace schema upgrades) and DEC-51b (web drafts stay).

## Adding an entry

1. Append to the file for the current month (`YYYY-MM.md`), at the end, keeping entries in date order. Create the file when the month is new.
2. Use the next unused number in the right series. Never renumber or reuse an ID.
3. Use this format. Leave out the quote when there is none, and leave out Agent-selected and Superseded when empty.

```
## ORI-82 One View control on the desktop top bar

2026-11-07 · Owner-requested · Contracts: LAY-11, WSP-10

> Taylor's exact words, verbatim, as recorded.

Outcome: one to three sentences stating what was decided.

Agent-selected: short list or sentence of the agent-chosen details, only those still meaningful.

Superseded: by ORI-xx, if any (one line saying which part).
```

4. When a new entry changes an older one, add a Superseded line to the older entry.
5. Cite the entry from the contracts it governs with a bare ID at the end of the paragraph ("Why: ORI-82."). Do not repeat the history in the contract.
6. An open question goes in [open.md](open.md). When it is decided, move it to the month file with status "resolved by <ID>".

A `Contracts:` line may name contracts that the catalogue has since dropped because a test or the code holds the rule; the entry stays as the record. An entry is current unless it carries a Superseded line; an open question is in `open.md`. To find an entry, search its ID (`grep "^## ORI-82 " decisions/*.md`); the headings are the index.
