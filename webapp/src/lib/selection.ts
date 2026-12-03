/** What the middle column is showing. One value drives the list, its title and its empty state. */

export type Selection =
  | { kind: "all" }
  | { kind: "unread" }
  | { kind: "starred" }
  | { kind: "feed"; feedId: string }
  | { kind: "category"; name: string }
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
      return `category:${selection.name}`
    case "list":
      return `list:${selection.listId}`
  }
}
