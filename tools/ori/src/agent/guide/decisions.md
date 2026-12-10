# Decisions

A decision is a question you need Taylor to answer before work can go on. It is one Markdown file, `<slug>.decision.md`, inside the todo it is about (a todo is a folder), or in `drawer/` when it is about nothing in particular. Taylor answers it in Ori with radio choices and a note per question, and Ori sends his answer to your session as a message, once. `views/decisions` lists every open one.

```js
const decision = await tools.ori.decisions.create({
  parentPath: "areas/finance-and-charity/start-a-fun-money-fund",
  title: "Fun money fund setup",
  context: "A monthly fund you can spend without checking. The bills review watches it.",
  links: ["https://docs.google.com/spreadsheets/d/…"],
  questions: [
    { title: "Start month", options: ["January", "December"] },
    { title: "Amount per month", options: [{ label: "$200", description: "What November's review suggested." }, "$150", "$300"] },
    { title: "Which accounts can it draw from?", options: ["Chequing", "Visa"], multiple: true },
    { title: "Anything else the review should watch?" },
  ],
})
return decision.path
```

- **The first option is your recommendation.** Ori marks it `(recommended)`, and Taylor's Accept recommendations answers every unanswered question with it. Order options so the first is what you would do.
- **One decision per thing to decide**, with one question per choice in it. Ask in one decision rather than several when they are answered together.
- **Every kind of hand-back fits**: accept work ("Accept the screen tree work?" with Accept and Send back), try a build (one question per check, each with Works and Broken), do a step only Taylor can ("Created the R2 token?" with Done and Can't yet).
- A question with no options asks for free text; `multiple: true` lets several options be chosen.
- `author` is filled with your session, which is where the answer goes. If your session is gone by then, the answer goes to the agent assigned to the todo the decision sits in.

The answer arrives as a message in your session like:

```
Taylor answered your decision "Fun money fund setup"
(areas/finance-and-charity/start-a-fun-money-fund/fun-money-fund-setup.decision.md):
1. Start month: January (recommended)
2. Amount per month: $150. Note: Start at 150 and revisit in March.
3. Which accounts can it draw from?: Chequing
4. Anything else the review should watch?: skipped
```

`tools.ori.decisions.get({ path })` reads one: `frontmatter.status` is `open`, `answered` or `withdrawn`, `decision.questions` holds each option's `chosen` and each question's `note`, and `answer` is the text above once answered. Find yours with `tools.ori.query.evaluate({ expression: "type:decision status:open author:opencode://session/<your session>" })`.

## Changing or withdrawing

While nothing in an open decision is ticked you may rewrite it, for example to point it at a newer build. Once anything is ticked, or when it no longer needs an answer, withdraw it and ask a new one:

```js
await tools.ori.decisions.withdraw({ path, reason: "Build 202612100110 replaces this one", supersededBy: newer.path })
```

## The file

The file is plain Markdown, so you can also write or read it with your file tools; `decisions.create` fills `id`, `author` and `createdAt` for you.

```markdown
---
id: 6f1c2a90-4b7e-4c55-9d0a-1e2f3a4b5c6d
title: Fun money fund setup
status: open
author: opencode://session/ses_…
createdAt: 2026-12-07T21:04:00Z
links:
  - https://docs.google.com/spreadsheets/d/…
---
A monthly fund you can spend without checking.

## Start month
- [ ] January (recommended)
- [ ] December

## Amount per month
- [ ] $200 (recommended)
  What November's review suggested.
- [ ] $150
```

Everything before the first `##` is the context; each `##` heading is a question (`(choose any)` at its end allows several); each top-level `- [ ]` under it is an option, with indented lines as its description; a `>` quote after the options is Taylor's note or free-text answer. Answering ticks boxes (`- [x]`), adds the quote, and sets `status: answered` and `answeredAt`; delivery adds `deliveredAt`, or `deliveryError` when no session could take it.
