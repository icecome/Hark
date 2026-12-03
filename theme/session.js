/* Session lifecycle: which form the sign-in modal opens on, and what a sign-out leaves behind.
 *
 * Two problems with one cause — the renderer assumes a hosted service that remembers the reader
 * between visits:
 *
 *   1. The sign-in modal opens on the *register* form unless the browser remembers a previous
 *      sign-in. On this instance registration can never succeed, so a new visitor's first screen
 *      is the one form that cannot work.
 *
 *   2. Sign-out deletes the local database and reloads immediately. The deletion is issued as a
 *      bare `indexedDB.deleteDatabase()`, which returns nothing to await, and the SQLite connection
 *      still holds the database open — so the request stays blocked and the reload discards it. The
 *      next boot reads the previous account's feeds from the database it failed to delete.
 */
;(function () {
  "use strict"

  var R = window.Riven
  if (!R) return

  // ---------------------------------------------------------------- sign-in form

  /**
   * Makes the sign-in modal open on the email form.
   *
   * better-auth's last-login-method plugin stores the last method used in a cookie, and the modal
   * reads it on mount. Writing that cookie first is what puts it in sign-in mode; the value
   * "credential" is the plugin's name for email-and-password.
   */
  var LAST_METHOD_COOKIE = "better-auth.last_used_login_method"

  function seedLoginMethod() {
    try {
      var existing = document.cookie.split("; ").some(function (part) {
        return part.indexOf(LAST_METHOD_COOKIE + "=") === 0
      })
      if (existing) return

      document.cookie =
        LAST_METHOD_COOKIE +
        "=credential; path=/; max-age=" +
        60 * 60 * 24 * 365 +
        "; SameSite=Lax"
    } catch (err) {
      /* Cookies blocked: the modal keeps its own default. */
    }
  }

  // ---------------------------------------------------------------- sign-out cleanup

  var DB_NAME = "WA_SQLITE"
  var GUARD_KEY = "__riven_signout_cleanup__"

  function sessionIsEmpty() {
    return fetch("/better-auth/get-session", { cache: "no-store", credentials: "same-origin" })
      .then(function (res) {
        return res.json()
      })
      .then(function (body) {
        return !body || !body.user
      })
      .catch(function () {
        // An unreachable API is not a signed-out one. Leaving the page alone is the safe choice.
        return false
      })
  }

  /**
   * Empties the local database's object stores, reporting whether anything was removed.
   *
   * Clearing stores works while a connection holds the database open, which is exactly the state
   * the page is in. Deleting the database does not: it blocks until the connection closes, and the
   * reload happens first.
   */
  function clearLocalDatabase() {
    return new Promise(function (resolve) {
      var request = indexedDB.open(DB_NAME)

      request.onerror = function () {
        resolve(false)
      }
      request.onupgradeneeded = function () {
        request.result.close()
        resolve(false)
      }
      request.onsuccess = function () {
        var connection = request.result
        var names = Array.prototype.slice.call(connection.objectStoreNames)
        if (names.length === 0) {
          connection.close()
          resolve(false)
          return
        }

        var transaction = connection.transaction(names, "readwrite")
        for (var i = 0; i < names.length; i++) {
          transaction.objectStore(names[i]).clear()
        }
        transaction.oncomplete = function () {
          connection.close()
          resolve(true)
        }
        transaction.onerror = function () {
          connection.close()
          resolve(false)
        }
        transaction.onabort = function () {
          connection.close()
          resolve(false)
        }
      }
    })
  }

  /** Drops the app's own localStorage keys, leaving anything a third party wrote. */
  function clearAppStorage() {
    try {
      var keys = Object.keys(localStorage)
      for (var i = 0; i < keys.length; i++) {
        var key = keys[i]
        if (key.indexOf("follow:") === 0 || key.indexOf("folo:") === 0) {
          localStorage.removeItem(key)
        }
      }
    } catch (err) {
      /* private mode */
    }
  }

  function repairSignedOutState() {
    var attempted = sessionStorage.getItem(GUARD_KEY) === "1"
    sessionStorage.setItem(GUARD_KEY, "1")

    sessionIsEmpty().then(function (signedOut) {
      if (!signedOut) {
        // Signed in: clear the guard so the next sign-out gets its own attempt.
        sessionStorage.removeItem(GUARD_KEY)
        return
      }

      // Signed out and already repaired once in this tab: a second reload would repeat the work.
      if (attempted) return

      clearLocalDatabase().then(function (cleared) {
        if (!cleared) return
        clearAppStorage()
        window.location.reload()
      })
    })
  }

  R.session = {
    seedLoginMethod: seedLoginMethod,
    repairSignedOutState: repairSignedOutState,
  }
})()
