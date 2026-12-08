/** What the middle column is showing. One value drives the list, its title and its empty state. */

export type Selection =
  | { kind: "all" }
  | { kind: "unread" }
  | { kind: "starred" }
  | { kind: "feed"; feedId: string }
  /**
   * A folder. `view` is part of the identity, not decoration: a category is a label on a
   * subscription, and the same label can exist under two view tabs (a "博客" of articles and a
   * "博客" of videos are two folders). Keying on the name alone merged them into one row whose
   * list then mixed both, and the view each was filed under disappeared from the UI.
   */
  | { kind: "category"; name: string; view: number }
  /**
   * A site row: every loose subscription that shares a host.
   *
   * It exists because the tree draws those sources folded behind one host row, and clicking that
   * row has to mean the same thing as clicking a folder: show the articles of everything under it.
   * Without its own kind the row had no selection to name, so a click on it fell through to the
   * rail background and showed every article in the view - which reads as "the group is not a
   * group, it is a shortcut back to everything".
   */
  | { kind: "site"; host: string; view: number }
  | { kind: "list"; listId: string }

/** A stable key for the selection, so effects can depend on it without deep comparison. */
export function selectionKey(selection: Selection): string {
  switch (selection.kind) {
    case "all":
    case "unread":
    case "starred":
      return selection.kind
    case "feed":
      return `feed:${selection.feedId}`
    case "category":
      return `category:${selection.name}:${selection.view}`
    case "site":
      return `site:${selection.host}:${selection.view}`
    case "list":
      return `list:${selection.listId}`
  }
}
