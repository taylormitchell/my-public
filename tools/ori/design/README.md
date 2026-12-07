# Ori design

Ori's design: the product spec and the look, in one place.

- [behavior/](behavior/README.md): the behavior docs, the source of truth for Ori's terms ([glossary](behavior/glossary.md)), and behavior in every client, with the [decision log](behavior/decisions/README.md) behind them.
- [workbench/](workbench/README.md): a live design sketch of the desktop and iOS apps on one shared state, at https://my-pc.tailc0f1bc.ts.net:8455/. It renders and edits the behavior docs in place.
- [parity/](parity/README.md): which client draws which component and shows which object attribute, from seeded stories ([components.md](parity/components.md)).
- [consistency.md](consistency.md): the strategy for keeping the clients consistent: what each check can and cannot see, why gaps slip through, and what to add next.

Agents building or changing a client start with [AGENTS.md](AGENTS.md).
