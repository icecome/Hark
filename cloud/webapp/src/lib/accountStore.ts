/**
 * The accounts this browser remembers.
 *
 * Two things live here and nowhere else: the ordered list of sessions the switcher offers, and
 * which one is current. Neither is authoritative — the server owns the sessions and answers
 * `expired: true` for the ones it no longer holds. This is a cache the switcher renders from
 * before that answer arrives.
 *
 * Only PublicID is stored, never a token. That is what makes it safe to keep in localStorage,
 * where any script on the page can read it: a public id names a session, it cannot use one.
 */

/** localStorage key: the ordered list of sessions, most recently used first. */
const LIST_KEY = "riven.accounts"

/** localStorage key: which entry the reader last made current. */
const ACTIVE_KEY = "riven.activeAccount"

/** One entry of the switcher, as this browser remembers it. */
export interface AccountEntry {
  /** Names the session. Not a credential. */
  publicId: string
  /** The account the session belongs to; empty only for an entry the server has not answered for. */
  userId: string
  name: string
  email: string
  /** Unix milliseconds of the last time this entry was made current. */
  lastUsedAt: number
  /** The server said this session is gone. Cleared by signing in again. */
  expired: boolean
}

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return fallback
    return JSON.parse(raw) as T
  } catch {
    // A half-written or hand-edited value must not stop the settings page from opening.
    return fallback
  }
}

function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Quota exceeded. The list is a cache, so losing the append is survivable: the page reloads
    // from the server on the next visit.
  }
}

/** Every remembered entry, most recently used first, with the active one on top. */
export function readAccounts(): AccountEntry[] {
  const list = read<AccountEntry[]>(LIST_KEY, [])
  if (!Array.isArray(list)) return []

  const active = getActiveId()
  return [...list]
    .filter((entry) => entry && typeof entry.publicId === "string")
    .sort((a, b) => {
      if (a.publicId === active) return -1
      if (b.publicId === active) return 1
      return (b.lastUsedAt ?? 0) - (a.lastUsedAt ?? 0)
    })
}

export function writeAccounts(entries: AccountEntry[]): void {
  write(LIST_KEY, entries)
}

export function getActiveId(): string {
  return read<string>(ACTIVE_KEY, "")
}

export function setActiveId(publicId: string): void {
  write(ACTIVE_KEY, publicId)
}

/**
 * Adds an entry, or refreshes the one that already holds this public id.
 *
 * A repeated add is a refresh: switching mints a new session each time, and the new id arrives
 * here from the server's answer.
 */
export function upsertAccount(entry: AccountEntry): AccountEntry[] {
  const list = read<AccountEntry[]>(LIST_KEY, []).filter(
    (item) => item && item.publicId !== entry.publicId,
  )
  list.unshift(entry)
  writeAccounts(list)
  return list
}

/** Removes one entry. Returns the list that remains. */
export function removeAccount(publicId: string): AccountEntry[] {
  const list = read<AccountEntry[]>(LIST_KEY, []).filter(
    (item) => item && item.publicId !== publicId,
  )
  writeAccounts(list)
  if (getActiveId() === publicId) {
    setActiveId(list[0]?.publicId ?? "")
  }
  return list
}

/** Replaces every stored entry with what the server just answered. */
export function replaceAccounts(entries: AccountEntry[]): AccountEntry[] {
  writeAccounts(entries)
  const active = getActiveId()
  if (active && !entries.some((entry) => entry.publicId === active)) {
    setActiveId(entries.find((entry) => !entry.expired)?.publicId ?? "")
  }
  return entries
}

/** Marks one entry expired without dropping it, so the row stays clickable for a re-login. */
export function markAccountExpired(publicId: string, expired: boolean): void {
  const list = read<AccountEntry[]>(LIST_KEY, []).map((entry) =>
    entry.publicId === publicId ? { ...entry, expired } : entry,
  )
  writeAccounts(list)
}

/** Everything about accounts that belongs to this browser, cleared on sign-out of the last one. */
export function clearAccounts(): void {
  try {
    localStorage.removeItem(LIST_KEY)
    localStorage.removeItem(ACTIVE_KEY)
  } catch {
    // Nothing to do: the reader is signed out either way.
  }
}
