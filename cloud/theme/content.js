/* Text-level adjustments: the product name in rendered strings, and the discover shelves.
 *
 * The renderer compiles its strings into the bundle — "Welcome to Folo", "Personalize my Folo AI"
 * and six more in every locale, plus the document title written on each navigation. Editing the
 * source tree would fork it and editing the build would be lost on the next rebuild, so the
 * substitution happens on the rendered result.
 *
 * Two guards keep it from touching data: it rewrites text nodes only, and it skips anything inside
 * a field, a code block or a contenteditable region, where the reader's own words live.
 */
;(function () {
  "use strict"

  var R = window.Riven
  if (!R) return

  var FROM = "Folo"
  var TO = "Riven"

  // ---------------------------------------------------------------- product name

  var seen = new WeakSet()

  function shouldSkip(node) {
    var el = node.parentElement
    if (!el) return true
    if (el.isContentEditable) return true
    var tag = el.tagName
    return tag === "SCRIPT" || tag === "STYLE" || tag === "TEXTAREA" || tag === "INPUT" || tag === "CODE" || tag === "PRE"
  }

  function rewrite(node) {
    var value = node.nodeValue
    if (!value || value.indexOf(FROM) === -1) return
    if (shouldSkip(node)) return
    node.nodeValue = value.split(FROM).join(TO)
  }

  function walk(root) {
    if (!root) return
    if (root.nodeType === 3) {
      if (seen.has(root)) return
      seen.add(root)
      rewrite(root)
      return
    }
    if (root.nodeType !== 1) return

    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null)
    var node
    while ((node = walker.nextNode())) {
      if (seen.has(node)) continue
      seen.add(node)
      rewrite(node)
    }
  }

  /**
   * Intercepts the document title at the property.
   *
   * The renderer writes `document.title = template.replace("%s", pageTitle)` on every navigation,
   * and the template already carries the product name. Rewriting text nodes does not reach it, and
   * an observer would fire after the window chrome has already shown the old value.
   */
  function interceptTitle() {
    var descriptor = Object.getOwnPropertyDescriptor(Document.prototype, "title")
    if (!descriptor || !descriptor.get || !descriptor.set) return

    function rewriteTitle(value) {
      return typeof value === "string" ? value.split(FROM).join(TO) : value
    }

    Object.defineProperty(document, "title", {
      configurable: true,
      enumerable: descriptor.enumerable,
      get: function () {
        return rewriteTitle(descriptor.get.call(this))
      },
      set: function (value) {
        descriptor.set.call(this, rewriteTitle(value))
      },
    })
  }

  // ---------------------------------------------------------------- discover shelves

  /**
   * Removes the discover page's shelf panel, leaving the search card.
   *
   * The panel switches between Trending and Categories. Trending asks the server for feeds other
   * people follow — an endpoint a self-hosted instance does not have — and Categories is a browse
   * shelf for a catalogue that does not exist here. Both render empty, and the shelf takes the
   * bottom half of the page to say so.
   */
  function trimDiscover() {
    var panel = R.select.discoverPanel()
    if (!panel) return

    panel.setAttribute("hidden", "")
    panel.setAttribute("aria-hidden", "true")
    panel.style.display = "none"

    var page = panel.parentElement
    if (page) page.style.justifyContent = "flex-start"
  }

  // ---------------------------------------------------------------- driver

  var scheduled = false
  function schedule() {
    if (scheduled) return
    scheduled = true
    requestAnimationFrame(function () {
      scheduled = false
      try {
        walk(document.body)
        trimDiscover()
      } catch (err) {
        /* a text adjustment must never break the page */
      }
    })
  }

  R.content = {
    start: function () {
      interceptTitle()
      seed()

      if (window.MutationObserver) {
        new MutationObserver(function (records) {
          // Only additions and text edits need a walk; attribute changes are handled by layout.
          for (var i = 0; i < records.length; i++) {
            if (records[i].type === "childList" && records[i].addedNodes.length) {
              schedule()
              return
            }
            if (records[i].type === "characterData") {
              schedule()
              return
            }
          }
        }).observe(document.body, { childList: true, subtree: true, characterData: true })
      }

      window.addEventListener("popstate", schedule)
      var push = history.pushState
      if (push) {
        history.pushState = function () {
          var result = push.apply(this, arguments)
          schedule()
          return result
        }
      }
    },
  }

  function seed() {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", schedule)
    } else {
      schedule()
    }
  }
})()
