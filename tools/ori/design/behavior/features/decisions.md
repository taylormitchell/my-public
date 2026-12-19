# Decisions

Owns decisions: questions someone, usually an agent, needs Taylor to answer before work can go on, and how the answer reaches the session that asked.

## State

A decision is a file whose name ends in `.decision.md`, stored where it is about: inside the todo it concerns, or in a folder such as `drawer/` when it concerns nothing in particular. It is an item like any file (MOD-03) and its body is checklist Markdown, so it can be answered in any editor by ticking boxes, and a hand-edited file always opens. Its status is open, answered, or withdrawn. Why: ORI-201.

## Shared rules

**DCN-02 Asking.** An agent asks by writing the file, which puts the decision at the top of its parent. While nothing in an open decision is chosen its asker may rewrite it; once anything is, the asker withdraws it and asks a new one, so an answer is never overwritten. Why: ORI-201.

**DCN-03 Answering.** Each choice or note is written to the file at once, so a half-answered decision survives closing the page or changing device. Reopen keeps the choices and clears the answer, so sending again delivers again. Why: ORI-201.

**DCN-04 Delivery.** An answered decision is delivered once to the session that asked, as a message that carries an ID so a retry never sends it twice and a reopened decision sent again sends again. If that session no longer exists, the answer goes to the todo's assigned agent, and a decision with no author or answered more than two weeks ago is never sent. Why: ORI-201.

**DCN-05 Rows and page.** A decision is a diamond that is open, answered, or withdrawn, and nothing in its row answers it, so activating the glyph opens its page, a form drawn from the file. Why: ORI-201.
