import { useEffect, useState } from "react";
import { useOriStore } from "../../../client/store";
import { aboutLabel, aboutTarget, commentAuthorLabel, commentWhenLabel, isAgentAuthor } from "../../../client/comments";
import { store } from "../../lib/api";
import { renderMarkdown } from "../../lib/markdown";
import { openPath } from "../../lib/location";
import { TodoInlineField } from "../todos/TodoInlineField";
import { followMarkdownLink } from "../page/FileContents";
import { Icon } from "../ui/Icon";

/**
 * A comment opened as its own page (COM-07): the bubble and its title, then
 * Author, When, About, and Tag, then the rendered body. The title and body are
 * inline editors; each commit is one undo step that keeps the file name.
 */
export function CommentPage({ path }: { path: string }) {
  const comment = useOriStore((state) => state.commentByPath[path]);
  const [missing, setMissing] = useState(false);
  const [editing, setEditing] = useState<"title" | "body" | null>(null);
  const aboutPath = comment?.about ? (comment.directoryPath ? `${comment.directoryPath}/${comment.about}` : comment.about) : null;
  const child = useOriStore((state) => comment?.about ? aboutTarget(comment.directoryPath, comment.about, state.itemsByPath) : null);
  const [aboutGone, setAboutGone] = useState(false);
  // Undo and Redo can bring the entry back or take it away without the comment changing.
  const historyPosition = useOriStore((state) => state.undoSteps.length);

  useEffect(() => {
    let active = true;
    setMissing(false);
    void store.getState().loadComment(path).then((loaded) => { if (active && !loaded) setMissing(true); });
    return () => { active = false; };
  }, [path]);

  useEffect(() => {
    if (!aboutPath || child) return;
    let active = true;
    void store.getState().loadItems([aboutPath]).then((failed) => { if (active) setAboutGone(failed.length > 0); });
    return () => { active = false; };
  }, [aboutPath, child, historyPosition]);

  if (!comment) return missing ? <p className="page-note" role="alert">This comment is no longer available.</p> : null;
  const save = async (fields: { summary?: string | null; body?: string }) => Boolean(await store.getState().updateComment({ path, ...fields }));
  const title = comment.title ?? comment.name;
  return (
    <article className="item-page comment-page">
      <header className="page-header">
        <div className="page-title-row" data-title="">
          <span className="glyph type-icon" aria-hidden="true"><Icon name="comment" size={20} /></span>
          {editing === "title" ? (
            <div className="page-title comment-title-field">
              <TodoInlineField path={path} field="title" label="Title" value={comment.summary ?? comment.title ?? ""} placeholder="Title" autoEdit onDone={() => setEditing(null)} onSave={(value) => save({ summary: value.trim() || null })} />
            </div>
          ) : (
            <h1 className="page-title" onClick={() => setEditing("title")}>{title}</h1>
          )}
        </div>
      </header>
      <div className="comment-content">
      <dl className="comment-properties">
        {comment.author ? <div><dt>Author</dt><dd title={comment.author}>{isAgentAuthor(comment.author) ? (
          <a className="assignee-pill" href={comment.author}><span className="assignee-pill-text">{commentAuthorLabel(comment.author, comment.authorTitle)}</span></a>
        ) : commentAuthorLabel(comment.author, comment.authorTitle)}</dd></div> : null}
        <div><dt>When</dt><dd>{commentWhenLabel(comment.createdAt)}</dd></div>
        <div><dt>About</dt><dd>{comment.about ? (
          child || !aboutGone ? <button type="button" className="comment-about" onClick={() => aboutPath && void openPath(aboutPath)}>{aboutLabel(comment.about, child)}</button> : <span className="comment-about-gone">{comment.about}</span>
        ) : <span className="chip">none</span>}</dd></div>
        <div><dt>Tag</dt><dd><span className="chip">{comment.tag ?? "none"}</span></dd></div>
      </dl>
      {editing === "body" ? (
        <div className="comment-body-field">
          <TodoInlineField path={path} field="body" label="Body" value={comment.body} placeholder="Body" multiline autoEdit onDone={() => setEditing(null)} onSave={(value) => save({ body: value })} />
        </div>
      ) : (
        <div
          className={`md-view comment-body${comment.body.trim() ? "" : " empty"}`}
          tabIndex={0}
          aria-label="Comment body"
          onClick={(event) => {
            if (followMarkdownLink(event, comment.directoryPath ? `${comment.directoryPath}/comment.md` : "comment.md")) return;
            setEditing("body");
          }}
          onKeyDown={(event) => {
            if (event.target !== event.currentTarget || event.metaKey || event.ctrlKey || event.altKey) return;
            if (event.key === "e" || event.key === "Enter") {
              event.preventDefault();
              setEditing("body");
            }
          }}
          dangerouslySetInnerHTML={{ __html: comment.body.trim() ? renderMarkdown(comment.body, comment.directoryPath ? `${comment.directoryPath}/comment.md` : "comment.md") : "<p>Add a body</p>" }}
        />
      )}
      </div>
    </article>
  );
}
