# Decisions

Owns decisions: questions someone, usually an agent, needs Taylor to answer before work can go on. Their file, rows, page, answering, and delivery of the answer to the session that asked.

## State

A decision is a file whose name ends in `.decision.md`, stored where it is about: inside the todo it concerns, or in a folder such as `drawer/` when it concerns nothing in particular. It is an item like any file ([model.md](../foundations/model.md) MOD-03): it renames, moves, copies, deletes and links like one, and its numbered name keeps `.decision.md` whole. Its frontmatter holds `id`, `title`, `status` (`open`, `answered` or `withdrawn`), `author` (the asking session, as on comments), `createdAt`, `links`, and optionally `about`, `answeredAt`, `deliveredAt`, `deliveryError`, `withdrawnReason` and `supersededBy`. Why: ORI-201.

## Shared rules

**DCN-01 The decision file.** A decision's body is checklist Markdown. Everything before the first `##` heading is its context. Each `##` heading is a question; a heading ending in `(choose any)` lets several options be chosen, otherwise one. Each top-level `- [ ]` task under a question is an option, the first the recommendation, marked `(recommended)`; indented lines under an option are its description. A `>` quote after the options is the note, or the answer to a question with no options, which asks for free text. A ticked option is chosen; a question with no tick and no note is skipped. Anything else inside a question shows as prose, and a hand-edited file always opens. A file whose status is none of the three reads as open. Why: ORI-201.

**DCN-02 Asking.** An agent asks by writing the file, with its file tools or the decisions API, which fills `id`, `author` and `createdAt` and puts the decision at the top of its parent. While nothing in an open decision is chosen its asker may rewrite it; once anything is, the asker withdraws it and asks a new one. Why: ORI-201.

**DCN-03 Answering.** Choosing an option or writing a note is written to the file at once, so a half-answered decision survives closing the page or changing device. Send sets the status to answered with the time. Accept recommendations chooses the first option of every question that has no choice and no note, then sends. An answered or withdrawn decision is read-only until Reopen, which sets it open again, keeps the choices and notes, and clears the answer and delivery times, so sending again delivers again. Withdraw sets it withdrawn with an optional reason and the decision that replaces it. Each of these is one undo step ([undo-history.md](../patterns/undo-history.md) UND-02). The file can equally be answered in any editor by ticking boxes, adding quotes and setting the status. Why: ORI-201.

**DCN-04 Delivery.** Once a decision is answered and its author is an agent session, the Ori service on the host that runs that session's OpenCode server sends the answer to the session as a message, listing each question with its choice, note or "skipped", and records `deliveredAt`. The message carries an ID made from the decision and its answer time, so a retry never sends it twice and a reopened decision sent again sends again. If the session no longer exists, the answer goes to the agent assigned to the todo the decision sits in or names in `about`; if there is none, `deliveryError` says so and the row shows Not delivered. A decision with no author, or answered more than two weeks ago, is never sent. Why: ORI-201.

**DCN-05 Rows, cards and page.** A decision's glyph is a diamond: an outline in the attention colour when open, filled grey when answered, dashed when withdrawn ([presentation-and-accessibility.md](../patterns/presentation-and-accessibility.md) PRE-01). Activating the glyph opens the decision, since no click alone answers it. Its label is its title. An open decision's row shows a standing chip with its question count; an answered one's shows its answer in short; a withdrawn one's shows its reason; a quiet chip names who asked and opens that session. A card's preview is the context. The decision's page is a form drawn from the file: the context, its links as pills, then each question numbered, its options as radio rows (check boxes for `(choose any)`) with the recommendation labelled and descriptions under their options, and a note field; Send to the asker and Accept recommendations end it. An answered page is read-only: a banner names when it was answered and delivered, chosen options are highlighted and others dimmed, notes show as quotes, skipped questions are marked, and Reopen is a header command. A withdrawn page says why, linking the replacement. Edit source opens the raw file as on any file page ([files.md](files.md)). Why: ORI-201.

**DCN-06 A todo waiting on a decision.** A todo that holds an open decision among its entries shows a standing chip "1 decision" (or "N decisions"), and Group by Attention puts it, and every open decision, under Needs you ([layouts.md](layouts.md) LAY-20). Why: ORI-201.

**DCN-07 Decisions in queries.** `type:decision` matches decisions, and `status`, `title`, `author`, `createdAt`, `answeredAt`, `deliveredAt`, `links` and `about` read their frontmatter ([queries.md](queries.md) QRY-01). The default `filter` folds answered and withdrawn items as it folds done and closed todos ([search-and-visibility.md](search-and-visibility.md)). `views/decisions` is the saved query `type:decision status:open`, oldest first, grouped by parent. Why: ORI-201.

## Client profiles

### Web phone

DCN-05: The page is one scrolling form, with Send pinned at the bottom. On an answered page the alternatives are hidden until a question is tapped.
