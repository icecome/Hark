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
    case "list":
      return `list:${selection.listId}`
  }
}
