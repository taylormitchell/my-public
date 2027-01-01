/** Whether this window shows only its page, for an app that frames it: opened with `?bare`, and kept while it follows links. */
export const bare = new URLSearchParams(window.location.search).has("bare");
