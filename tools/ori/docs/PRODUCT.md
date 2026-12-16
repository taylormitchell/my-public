# Ori: principles and smells

This page is the product in one read. It does not list behaviors. It gives the few ideas every behavior should follow from, and the signs that a change has drifted from them. When a principle and a detailed contract in the [behavior catalogue](../design/behavior/README.md) disagree, suspect the contract. Why: ORI-90, ORI-116.

## What Ori is

Ori is a thin layer over files and folders. Every item is a file or a folder. A todo, a heading, a query, or a link is a file or folder that means something more. Its clients (principle 3) are one product.

## Principles

**1. Files and folders first.** What you can do to a file or folder, such as open, rename, move, copy, remove, and select, you can do to every item, in the same places, whatever its type. A type adds what it means on top of that base and takes nothing away. Differences between types are the exception and each one has a stated reason.

> The app is a thin layer over files and folders, and files and folders have a lot of overlap in terms of operations you can do on them. Same should be true for ori. That should be the default position.

**2. General, not ad hoc.** A behavior follows from what a thing is: an item, a folder, a query, a layout. So it holds for every thing of that kind. A request names one case of something general. Find the general thing and build that. "It makes the case Taylor asked about work" is not a reason. When no general reason exists, the design is wrong or a principle is missing, and that is a question for Taylor.

> you want primitives and product concepts that are consistent with each other and that are general. If you don't have that, then a user of the app can't easily build up an intuition for how the app behaves in different contexts if you have just a bunch of ad hoc rules.

**3. One product, every client.** Ori's maintained clients are web (desktop and phone layouts), the macOS app, iOS and the CLI. A command has one name, one meaning, and one outcome in each. Clients differ only where the platform forces it: input device, screen size, or what a terminal or browser can do. The platform may change how you reach something. It does not change what you can do or what you can find out. So a request made while using one client is a change to the product, finished when every maintained client it applies to has it. A client is left out when its platform can't do the thing, or when how it should look there needs Taylor's call; the report then says which. Effort is not a reason: deferring a client to a backlog todo is how they drift. Behaviour lives in the shared core (`core/ori-view`, `core/ori-data`) wherever it can, so a change reaches every client from one place and only drawing is written per client. The TUI has been paused since 2026-12-15, because Taylor no longer uses it: it is kept building and fixed when a shared change breaks it, and new work leaves it out.

> the commands and shortcuts and things like that are consistent across them. There are going to be differences ... but ... they can be actually more similar than they are right now.

**4. One set of commands, many surfaces.** Keys, the command bar, menus, slash commands, and phone sheets are different doors to the same commands. A surface may choose what to put first. It does not own a command that the others cannot reach.

**5. Respect the intuition people bring.** Where Ori looks like something familiar, such as a document, a file manager, or a desktop app with a command bar, it behaves the way that thing does.

> what you see as an empty draft to them is just an empty line ... if you blur or escape, that line doesn't go away. And so that's the intuition they're gonna come into that situation with.

## Smells

A smell is a reason to stop and look, not a rule. If the fix is small, fix it. If it needs a product decision, raise it with Taylor.

In the product:

- **One type has something the others lack.** Example: hover Open appeared only on todos.
- **A general view knows the name of a specific one.** Example: a query page that says "Nothing due today".
- **The reason for a behavior is the example that prompted it.**
- **Clients differ and nobody can name the platform reason.** Example: Backspace on an empty new line cancels it in the TUI and keeps a blank item on the web.
- **A small screen removes something instead of moving it.** Hiding is fine when the thing is one step away. It is a smell when the phone cannot see or do it at all.
- **One thing has two names.** Example: "Open" on the web and "Open file" in the TUI for the same command.
- **Something works from one surface only.** Example: a command in the menu that Cmd+K cannot run.
- **A change reached the client it was noticed in and stopped there.** The other clients drift quietly, and the next request about them repeats the work. A follow-up todo for the rest is the same smell when nothing but time stopped the work.

In the code:

- **A list of commands written by hand for one surface or one type.** The next command added will be missing from it.
- **Logic about what a command does, or which rows a view shows, inside a client's folder (`src/web`, `src/desktop`, `src/ios`).** Client folders hold input and rendering. What happens belongs in the shared core, written once.
- **A check for phone or desktop that changes an outcome.** Such checks should change layout and input only, and "phone" should be decided in one place.
- **A check on an item's type where the rule is about every item.**
- **A command found by its label text.**
- **A difference between clients with no comment saying which platform property forces it.**
