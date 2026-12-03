/* Theme entry point.
 *
 * Load order matters and is the only thing this file does:
 *
 *   contracts.js  the DOM contract, no side effects
 *   layout.js     column tagging
 *   nav.js        selection marker, brand mark
 *   session.js    sign-in form default, sign-out cleanup
 *   content.js    product name, discover trim
 *   theme.js      this file: schedules the passes and wires the observers
 *
 * One scheduler drives every module. Each module used to run its own MutationObserver throttled to
 * a frame, which meant four tree walks per frame on a page that virtualises its list. One pass, one
 * walk, and a module that throws does not stop the others.
 */
;(function () {
  "use strict"

  var R = window.Riven
  if (!R) {
    console.error("[riven] contracts.js did not load; the theme is inactive")
    return
  }

  /** Modules that tag the DOM, in the order they should run. */
  var PASSES = [
    ["layout", function () {
      R.layout.apply()
    }],
    ["nav", function () {
      R.nav.apply()
    }],
  ]

  var scheduled = false
  var failures = {}

  function runPasses() {
    for (var i = 0; i < PASSES.length; i++) {
      var name = PASSES[i][0]
      var fn = PASSES[i][1]
      try {
        fn()
        delete failures[name]
      } catch (err) {
        // Reported once per module per page: a module that keeps throwing would otherwise fill the
        // console and hide the first, useful message.
        if (!failures[name]) {
          failures[name] = true
          console.error("[riven] " + name + " pass failed:", err)
        }
      }
    }
  }

  function schedule() {
    if (scheduled) return
    scheduled = true
    requestAnimationFrame(function () {
      scheduled = false
      runPasses()
    })
  }

  function start() {
    // Session work is not layout work: it must run before the first pass, and it may reload the page.
    try {
      R.session.seedLoginMethod()
    } catch (err) {
      console.error("[riven] could not seed the sign-in form:", err)
    }
    try {
      R.session.repairSignedOutState()
    } catch (err) {
      console.error("[riven] sign-out repair failed:", err)
    }
    try {
      R.content.start()
    } catch (err) {
      console.error("[riven] content module failed:", err)
    }

    runPasses()

    // One observer for the whole layer. Attribute changes are included because the renderer marks
    // selection with them, and a selection change does not add or remove nodes.
    if (window.MutationObserver) {
      new MutationObserver(schedule).observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["aria-current", "data-active", "class"],
      })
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

    // A resize changes which boxes are wide enough to be columns.
    var resizeTimer = null
    window.addEventListener("resize", function () {
      if (resizeTimer) clearTimeout(resizeTimer)
      resizeTimer = setTimeout(schedule, 120)
    })
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start)
  } else {
    start()
  }
})()
