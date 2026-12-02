import type { ori } from "./script";

type Assert<Condition extends true> = Condition;
type IsRequiredMethod<Method extends (...args: never[]) => unknown> =
  [] extends Parameters<Method> ? false : true;

type TodoCreateInput = Parameters<typeof ori.todo.create>[0];
type FileCreateInput = Parameters<typeof ori.file.create>[0];
type LogAppendInput = Parameters<typeof ori.todo.logs.append>[0];
type TodoCreateResult = Awaited<ReturnType<typeof ori.todo.create>>;
type TodoUpdateInput = NonNullable<Parameters<typeof ori.todo.update>[0]>;
type ReviewInput = { ask: string } | null;
type TodoCreateAcceptsReview = Assert<ReviewInput extends TodoCreateInput["review"] ? true : false>;
type TodoUpdateAcceptsReview = Assert<ReviewInput extends NonNullable<TodoUpdateInput["patch"]>["review"] ? true : false>;
type TodoReturnsReview = Assert<TodoCreateResult["review"] extends ReviewInput ? true : false>;
type FileCreateResult = Awaited<ReturnType<typeof ori.file.create>>;
type LogAppendResult = Awaited<ReturnType<typeof ori.todo.logs.append>>;

type TodoCreateRequiresInput = Assert<IsRequiredMethod<typeof ori.todo.create>>;
type TodoCreateRequiresTitle = Assert<
  Record<string, never> extends TodoCreateInput ? false : true
>;
type FileCreateRequiresNameOrTitle = Assert<
  Record<string, never> extends FileCreateInput ? false : true
>;
type LogAppendRequiresInput = Assert<
  IsRequiredMethod<typeof ori.todo.logs.append>
>;
type LogAppendRequiresPathAndBody = Assert<
  Record<string, never> extends LogAppendInput ? false : true
>;
type TodoCreateReturnsPath = Assert<
  TodoCreateResult extends { path: string } ? true : false
>;
type FileCreateReturnsPath = Assert<
  FileCreateResult extends { path: string } ? true : false
>;
type LogAppendReturnsPath = Assert<
  LogAppendResult extends { path: string } ? true : false
>;

export type ScriptTypeAssertions =
  | TodoCreateAcceptsReview
  | TodoUpdateAcceptsReview
  | TodoReturnsReview
  | TodoCreateRequiresInput
  | TodoCreateRequiresTitle
  | FileCreateRequiresNameOrTitle
  | LogAppendRequiresInput
  | LogAppendRequiresPathAndBody
  | TodoCreateReturnsPath
  | FileCreateReturnsPath
  | LogAppendReturnsPath;
