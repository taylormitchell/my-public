import { connectOriClient, disposeOriClient } from "./runtime";
import { resolveWorkspaceRoot } from "./workspace";
import type {
  OriFileCreateData,
  OriFileCreateResponse,
  OriTodoCreateData,
  OriTodoCreateResponse,
  OriTodoLogsAppendData,
  OriTodoLogsAppendResponse,
  OriCommentsAddData,
  OriCommentsAddResponse,
} from "./gen/types.gen";
export { initOriWorkspace } from "./workspace";

type RequiredInputMethod<Input, Result> = (parameters: Input) => Promise<Result>;

type FileCreateInput = Omit<OriFileCreateData["body"], "name" | "title"> &
  ({ name: string; title?: never } | { name?: never; title: string });

const localWorkspaceRoot = await resolveWorkspaceRoot();
const api = await connectOriClient(localWorkspaceRoot);
const generatedOri = api.ori;
const appendLog = generatedOri.todo.logs.append.bind(generatedOri.todo.logs);
generatedOri.todo.logs.append = (input, options) => appendLog({
  ...input,
  author: input?.author === undefined ? process.env.OPENCODE_SESSION_URI : input.author,
}, options);
const addComment = generatedOri.comments.add.bind(generatedOri.comments);
generatedOri.comments.add = (input, options) => addComment({
  ...input,
  author: input?.author === undefined ? process.env.OPENCODE_SESSION_URI : input.author,
}, options);
type GeneratedOri = typeof generatedOri;
type ScriptLogs = Omit<GeneratedOri["todo"]["logs"], "append"> & {
  append: RequiredInputMethod<
    OriTodoLogsAppendData["body"],
    OriTodoLogsAppendResponse
  >;
};
type ScriptTodo = Omit<GeneratedOri["todo"], "create" | "logs"> & {
  create: RequiredInputMethod<
    OriTodoCreateData["body"],
    OriTodoCreateResponse
  >;
  logs: ScriptLogs;
};
type ScriptComments = Omit<GeneratedOri["comments"], "add"> & {
  add: RequiredInputMethod<
    OriCommentsAddData["body"],
    OriCommentsAddResponse
  >;
};
type ScriptFile = Omit<GeneratedOri["file"], "create"> & {
  create: RequiredInputMethod<FileCreateInput, OriFileCreateResponse>;
};
export type OriScriptOperations = Omit<GeneratedOri, "todo" | "file" | "comments"> & {
  todo: ScriptTodo;
  file: ScriptFile;
  comments: ScriptComments;
};
export type OriScriptClient = OriScriptOperations & {
  readonly workspaceRoot: string;
};
const workspaceRoot = localWorkspaceRoot;

export const ori = Object.defineProperty(generatedOri, "workspaceRoot", {
  value: workspaceRoot,
  enumerable: true,
}) as unknown as OriScriptClient;

export async function dispose(): Promise<void> {
  await disposeOriClient(api);
}

export function print(value: unknown): void {
  console.log(JSON.stringify(value, null, 2));
}
