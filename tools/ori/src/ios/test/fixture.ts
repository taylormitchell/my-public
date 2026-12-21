import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createEmbeddedOriClient, disposeOriClient } from "../../sdk/runtime";
import { fakeSessionDetails } from "../../shared/fake-session-details";
import { todayLocalDate } from "../../shared/todo";

/** The OpenCode integration the `session` query field needs, pointed at an address where nothing listens, so no agent call leaves the machine. */
const OPENCODE_NOWHERE = {
  opencode: { servers: ["test"], connections: { test: { url: "http://127.0.0.1:9", directory: "/tmp", host: "ios-test-host", runtime: "v2" } } },
};

type Answered = Record<string, unknown> & { title?: string };

/** The test host stands for my-pc, whose answers carry live sessions: "Try Claude Max"'s agent is working. */
export const withFixtureSessions = (items: Answered[]) => {
  for (const item of items) {
    if (item.title !== "Try Claude Max") continue;
    item.assignee = { uri: "opencode://session/ses_0000000000000000000000test", target: null, title: "Test session", details: fakeSessionDetails("opencode://session/ses_0000000000000000000000test", "Test session", { state: "working", activity: "Running tests", serverId: "test" }) };
  }
};

/**
 * Fills an empty directory with the workspace the iOS UI tests read, through the same API the apps use. Each suite's items sit under `ios-test/`
 * (`step2/` for RowActionFlows, `step3/` for TodoFlows, `step4/` for CreationFlows, the folder itself for OriFlows); the saved queries and favourites
 * that Home shows sit where the real workspace keeps them.
 */
export async function buildFixture(root: string) {
  await mkdir(join(root, ".ori"), { recursive: true });
  await writeFile(join(root, ".gitignore"), ".ori/trash/\n.ori/cache/\n");
  await writeFile(join(root, ".ori/schema.json"), JSON.stringify({ schemaVersion: 2 }));
  await writeFile(
    join(root, ".ori/settings.json"),
    `${JSON.stringify({ defaultParent: "drawer", todoParent: "drawer", viewParent: "views", notesParent: "drawer", favourites: ["views/today", "views/created"], integrations: OPENCODE_NOWHERE }, null, 2)}\n`,
  );

  const client = createEmbeddedOriClient(root);
  const ori = client.ori;
  const options = { throwOnError: true as const };
  const dir = async (parentPath: string, name: string) => (await ori.directory.create({ parentPath, name }, options)).path;
  const todo = async (parentPath: string, title: string, extra: Record<string, unknown> = {}) =>
    (await ori.todo.create({ parentPath, title, ...extra }, options)).path;
  // An empty folder does not sync to the phone, so each holds a file.
  const placeholder = (parentPath: string) =>
    ori.file.create({ parentPath, name: "placeholder.md", body: "Placeholder so the folder syncs.\n" }, options);
  const texts = (parentPath: string, items: string[]) => ori.file.createMany({ parentPath, texts: items, position: "top" }, options);
  try {
    for (const name of ["drawer", "views", "areas"]) await dir("", name);
    const today = todayLocalDate();
    await todo("drawer", "Water the plants", { schedule: { from: today, by: today } });
    await todo("drawer", "Call the bank");

    await dir("areas", "scaffolding");
    await ori.file.create({ parentPath: "areas/scaffolding", name: "habits.md", body: "# Habits\n\nDrink water.\n" }, options);
    await dir("areas", "dev");
    await todo("areas/dev", "Try Claude Max", {
      description: "A todo with an agent assigned.",
      assignee: "opencode://session/ses_0000000000000000000000test",
    });

    const queries: [string, Record<string, string>][] = [
      ["today", { query: "type:todo owned:false due<=today -booked:true -status:done -status:closed", sort: "due", icon: "☀️" }],
      ["created", { query: "type:todo", sort: "-createdAt", group: "createdAt" }],
      ["by-agent", { query: "type:todo assigned:true", group: "agent" }],
    ];
    for (const [title, fields] of queries) await ori.query.create({ parentPath: "views", title, fields }, options);
    // An engine that does not know `session` lists this view with a notice, which a suite checks; it is written as the real workspace has it.
    await mkdir(join(root, "views/agents"), { recursive: true });
    await writeFile(
      join(root, "views/agents/.ori.json"),
      JSON.stringify({ query: "type:todo session:true -status:done -status:closed", sort: "status", group: "status", order: [] }),
    );

    const base = await dir("", "ios-test");
    await todo(base, "Native test todo");
    const parent = await todo(base, "Native parent todo");
    await todo(parent, "Native child todo");
    const sub = await dir(base, "sub folder");
    await todo(sub, "Todo inside folder");
    await ori.file.create({ parentPath: base, name: "notes.md", body: "# Native notes\n\nSome **bold** text and a [link](https://example.com).\n\n- one\n- two\n" }, options);
    await ori.file.create(
      { parentPath: base, name: "page.html", body: '<html><body style="font-family:sans-serif"><h1>Hello page</h1><p>Live HTML</p><p><a href="notes.md" style="font-size:32px">Open notes</a></p></body></html>' },
      options,
    );
    const viewers = await dir(base, "viewers");
    await ori.file.create({ parentPath: viewers, name: "people.csv", body: 'name,city\nAda,"London, UK"\nLinus,Helsinki\n' }, options);
    await ori.file.create({ parentPath: viewers, name: "data.json", body: '{"name":"Ori","tags":["a","b"],"nested":{"ok":true}}\n' }, options);
    await ori.file.create({ parentPath: viewers, name: "app.ts", body: "export function add(a: number, b: number) {\n  // sum\n  return a + b;\n}\n" }, options);
    await texts(base, ["# Test section", "A plain text item under the heading", "## Second section", "Another text item"]);
    await ori.link.clip({ parentPath: base, url: "https://example.com/page", title: "Example link" }, options);

    const kanban = await dir(base, "kanban");
    await texts(kanban, ["# Backlog", "Kanban card A", "Kanban card B", "# Doing", "Kanban card C"]);

    const step2 = await dir(base, "step2");
    for (const title of ["Step2 todo A", "Step2 todo B", "Step2 todo C"]) await todo(step2, title);
    for (const name of ["Step2 folder", "Step2 target"]) await placeholder(await dir(step2, name));
    await texts(step2, ["# Step2 heading", "Step2 text item"]);
    await ori.file.create({ parentPath: step2, name: "step2-notes.md", body: "# Step2 notes\n\nSome notes for the row actions.\n\n- one\n- two\n" }, options);
    await ori.link.clip({ parentPath: step2, url: "https://example.com/step2", title: "Step2 link" }, options);

    const step3 = await dir(base, "step3");
    const step3Todo = await todo(step3, "Step3 todo", {
      description: "A todo to edit from Details. It has a description long enough to need two lines on the page, so the header excerpt can be checked against the mockup.",
    });
    await todo(step3, "Step3 blocker");
    const step3Gate = await ori.todo.create({ parentPath: step3, title: "Step3 gate" }, options);
    await todo(step3, "Step3 waiting", { blocked: { by: step3Gate.id } });
    await todo(step3Todo, "Step3 child");
    for (let n = 1; n <= 5; n++) {
      await ori.comments.add({ path: step3Todo, body: `Comment ${n} on the step 3 todo. It says something worth reading in a row.`, tag: "decision" }, options);
    }

    const step4 = await dir(base, "step4");
    await todo(step4, "Step4 todo");
    await ori.file.create({ parentPath: step4, name: "step4-notes.md", body: "# Step4 notes\n\nSome text to edit.\n" }, options);
    await placeholder(await dir(step4, "Step4 folder"));
    await texts(step4, ["# Step4 section", "Intro under the heading.", "## Step4 sub section", "More text."]);
    await ori.database.create({ parentPath: step4, name: "step4-db" }, options);
    await ori.database.sql(
      { path: `${step4}/step4-db.uri`, sql: "create table if not exists meals (name text, kcal integer); insert into meals values ('Oatmeal', 300), ('Burger', 900)" },
      options,
    );
  } finally {
    await disposeOriClient(client);
  }
}
