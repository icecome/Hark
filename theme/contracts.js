/* The theme layer's contract with the renderer.
 *
 * Every DOM lookup the theme performs is declared here, once, with the reason it is expected to
 * hold. Everything else in the layer reads from `select`, so a renderer upgrade that breaks a
 * structure shows up in one place instead of six.
 *
 * The rule for what belongs in this file: prefer a signal the renderer publishes on purpose over
 * one this layer infers from geometry. A published id, an ARIA attribute and a semantic element
 * survive a restyle; a width or a DOM depth does not — three separate bugs in this project came
 * from measuring boxes to decide what a column was.
 *
 * Each entry carries a `fallback`: a second way to find the same thing, tried when the primary
 * match is missing. A contract with no fallback must have a reason written next to it.
 */
;(function () {
  "use strict"

  var R = (window.Hark = window.Hark || {})

  /** Contract version. Bumped when an entry's meaning changes, not when one is added. */
  R.CONTRACT_VERSION = 4

  /**
   * Namespaces every attribute and custom property this layer writes.
   *
   * `rv` rather than a longer prefix because these names appear in CSS selectors on every rule.
   */
  R.PREFIX = "hk"

  /** The attribute name for a marker, e.g. attr("col") === "data-hk-col". */
  R.attr = function (name) {
    return "data-" + R.PREFIX + "-" + name
  }

  /**
   * The lookup table.
   *
   * Every getter returns an Element, an array of Elements, or null — never throws.
   */
  R.contracts = {
    /**
     * The app's root container.
     *
     * The renderer exports this id as a constant (ROOT_CONTAINER_ID in constants/dom.ts) and puts it
     * on the outermost div of the desktop layout. It is the one anchor that is stable by design.
     */
    root: {
      primary: function () {
        return document.getElementById("follow-root-container")
      },
      fallback: function () {
        return document.querySelector("#root > div, #root > section")
      },
      note: "id exported by the renderer as a constant",
    },

    /**
     * The main content column.
     *
     * A literal <main> element, which is semantic HTML rather than a styling choice: it survives
     * every restyle of the surrounding layout.
     */
    main: {
      primary: function () {
        return document.querySelector("main")
      },
      fallback: null,
      note: "semantic element; no fallback because a layout without <main> has no main column",
    },

    /** The sidebar column: the scroll container that holds the feed rows. */
    sidebar: {
      primary: function () {
        var root = R.select.root()
        // The feed rows carry data-feed-id; their nearest block ancestor that is not the row itself
        // is the column that holds them.
        var row = document.querySelector("[data-feed-id]")
        if (row) {
          var node = row.parentElement
          for (var i = 0; i < 8 && node; i++) {
            if (node === root) break
            if (node.contains(document.querySelector("[data-feed-id]"))) return node
            node = node.parentElement
          }
        }
        return null
      },
      fallback: null,
      note: "derived from the published data-feed-id attribute",
    },

    /**
     * Rows that can be selected: feeds, lists and the built-in views.
     *
     * Two attributes, because the renderer marks them differently — `aria-current="page"` on a feed
     * or list, `data-active="true"` on a built-in row such as 收藏. Both are published signals.
     */
    navRows: {
      primary: function () {
        return document.querySelectorAll('[aria-current="page"], [data-active="true"]')
      },
      fallback: null,
      note: "ARIA plus the renderer's own data-active",
    },

    /** The theme's own marker for the selected row, read back to clear it. */
    markedRows: {
      primary: function () {
        return document.querySelectorAll("[" + R.attr("nav-active") + "]")
      },
      fallback: null,
      note: "written by this layer",
    },

    /** The three columns of the app layout, as laid out by the renderer. */
    columnRow: {
      primary: function () {
        var root = R.select.root()
        if (!root) return null

        // The row is the root when the root lays out as a flex row; otherwise its first element
        // child is the row. Both shapes have been seen across renderer versions.
        if (isFlexLike(root)) return root
        var first = root.firstElementChild
        if (first && isFlexLike(first)) return first

        // Last resort: the direct ancestor of <main> that lays out as a row.
        var main = R.select.main()
        var node = main && main.parentElement
        for (var i = 0; i < 4 && node; i++) {
          if (isFlexLike(node)) return node
          node = node.parentElement
        }
        return null
      },
      fallback: null,
      note: "root, or the flex box that holds <main>",
    },

    /** The brand header inside the sidebar. */
    brandTile: {
      primary: function () {
        var header = R.select.brandHeader()
        return header ? header.querySelector(R.attr("brand-tile")) : null
      },
      fallback: null,
      note: "the replacement wordmark, once this layer has built it",
    },
    brandSvgs: {
      primary: function () {
        var header = R.select.brandHeader()
        return header ? header.querySelectorAll("svg") : []
      },
      fallback: null,
      note: "the renderer's own logo SVGs, hidden in favour of the wordmark",
    },

    markedColumns: {
      primary: function () {
        return document.querySelectorAll(R.attr("col"))
      },
      fallback: null,
      note: "the column markers this layer writes; read back to clear them between passes",
    },

    brandHeader: {
      primary: function () {
        var side = R.select.sidebarColumn()
        if (!side) return null
        // The header holds the product name as a heading-like element with an SVG wordmark.
        var svgs = side.querySelectorAll("svg")
        for (var i = 0; i < svgs.length; i++) {
          var rect = svgs[i].getBoundingClientRect()
          if (rect.width >= 20 && rect.width <= 48) {
            return svgs[i].parentElement
          }
        }
        return null
      },
      fallback: null,
      note: "the element that owns the 24-32px logo SVG",
    },

    /** A tooltip or popup that must never be mistaken for a column. */
    popups: {
      primary: function () {
        return document.querySelectorAll(
          '[role="tooltip"], [data-radix-popper-content-wrapper]',
        )
      },
      fallback: null,
      note: "Radix marks its popups; a fixed-position box inside the row is the geometric backup",
    },

    /** The discover view's content panel (trending and category shelves). */
    discoverPanel: {
      primary: function () {
        if (!/^\/discover/.test(location.pathname)) return null
        var tabs = document.querySelectorAll('[role="tab"]')
        var categories = null
        for (var i = 0; i < tabs.length; i++) {
          if (matchesLabel(tabs[i], R.labels.categories)) categories = tabs[i]
        }
        if (!categories) return null

        // Climb to the section that holds the tablist, then take it if it is not the first child of
        // the page (the search card is).
        var node = categories
        for (var d = 0; d < 10 && node; d++) {
          var parent = node.parentElement
          if (!parent) return null
          if (parent.children.length >= 2) {
            for (var k = 0; k < parent.children.length; k++) {
              if (parent.children[k] === node && k > 0) return node
            }
          }
          node = parent
        }
        return null
      },
      fallback: null,
      note: "the section above which the search card sits",
    },
  }

  /**
   * The sidebar column, cached per pass.
   *
   * `contracts.sidebar` walks ancestors, which is cheap but not free; the layer calls it several
   * times per pass.
   */
  R.select = {
    root: function () {
      return tryOne(R.contracts.root)
    },
    main: function () {
      return tryOne(R.contracts.main)
    },
    sidebar: function () {
      return tryOne(R.contracts.sidebar)
    },
    navRows: function () {
      return tryMany(R.contracts.navRows)
    },
    markedRows: function () {
      return tryMany(R.contracts.markedRows)
    },
    columnRow: function () {
      return tryOne(R.contracts.columnRow)
    },
    brandHeader: function () {
      return tryOne(R.contracts.brandHeader)
    },
    popups: function () {
      return tryMany(R.contracts.popups)
    },
    discoverPanel: function () {
      return tryOne(R.contracts.discoverPanel)
    },

    /**
     * The sidebar column: the box laid out beside <main>.
     *
     * Found by position, not by order of discovery. The sidebar sits behind a `display: contents`
     * wrapper, so its own box is a grandchild of the row; the reliable description is "the wide box
     * in the row that is not <main>". Anything narrower than 120px or shorter than half the viewport
     * is a divider, a spacer or an overlay.
     */
    sidebarColumn: function () {
      var row = R.select.columnRow()
      var main = R.select.main()
      if (!row || !main) return null

      var best = null
      var bestWidth = 0

      for (var i = 0; i < row.children.length; i++) {
        var candidates = []
        collectBoxes(row.children[i], candidates)

        for (var j = 0; j < candidates.length; j++) {
          var el = candidates[j]
          if (el === main) continue
          if (el.contains(main) || main.contains(el)) continue

          var rect = el.getBoundingClientRect()
          if (rect.width < 120) continue
          if (rect.height < window.innerHeight * 0.5) continue
          if (isPopup(el)) continue

          // The sidebar is the widest non-main box in the row. A narrow rail would be a divider.
          if (rect.width > bestWidth) {
            bestWidth = rect.width
            best = el
          }
        }
      }
      return best

      /** Collects a box and, when it is a layout-transparent wrapper, its descendants. */
      function collectBoxes(el, out) {
        if (!el || el.nodeType !== 1) return
        if (isContents(el)) {
          for (var k = 0; k < el.children.length; k++) collectBoxes(el.children[k], out)
          return
        }
        out.push(el)
      }
    },
  }

  // ---------------------------------------------------------------- layout helpers

  /**
   * Lays out as a row.
   *
   * Width is deliberately not part of this: a zero-width `display: contents` wrapper is a row
   * container and a 200px toolbar is not, and only the display value tells them apart.
   */
  function isFlexLike(el) {
    var display = getComputedStyle(el).display
    return display === "flex" || display === "grid"
  }

  /**
   * The children that participate in a box's layout, stepping through wrappers.
   *
   * Two wrapper kinds appear in this renderer: `display: contents`, whose children are laid out by
   * the grandparent, and a single child of identical size, which the sidebar uses to nest two
   * boxes. Both are stepped through; nothing deeper is, because a grandchild is not a sibling.
   */
  R.layoutChildren = function (el) {
    var out = []
    if (!el) return out

    // A `display: contents` box has no box of its own: every one of its children is laid out by the
    // grandparent. Only a single-child box of identical size is a plain wrapper, stepped through to
    // the one child it stands in for.
    var queue = []
    for (var i = 0; i < el.children.length; i++) queue.push(el.children[i])

    var guard = 0
    while (queue.length && guard++ < 64) {
      var node = queue.shift()
      if (!node || node.nodeType !== 1) continue

      if (isContents(node)) {
        for (var c = 0; c < node.children.length; c++) queue.push(node.children[c])
        continue
      }

      if (isSameSizeWrapper(node)) {
        queue.push(node.children[0])
        continue
      }

      var rect = node.getBoundingClientRect()
      if (rect.width < 40 || rect.height < 40) continue
      if (isPopup(node)) continue

      out.push(node)
    }
    return out
  }

  function isContents(el) {
    return Boolean(el) && el.nodeType === 1 && getComputedStyle(el).display === "contents"
  }

  function isSameSizeWrapper(el) {
    if (!el || el.children.length !== 1) return false
    var only = el.children[0]
    if (!only || only.nodeType !== 1 || isContents(only)) return false
    var outer = el.getBoundingClientRect()
    var inner = only.getBoundingClientRect()
    return (
      outer.height > 0 &&
      Math.abs(inner.width - outer.width) < 2 &&
      Math.abs(inner.height - outer.height) < 2
    )
  }

  /**
   * True for a popup: a tooltip or popper, which sits outside the flow and must not be counted as a
   * column. The geometry check is the backup for builds where Radix drops its wrapper attribute.
   */
  function isPopup(el) {
    if (!el || el.nodeType !== 1) return false
    if (el.getAttribute("role") === "tooltip") return true
    if (el.hasAttribute("data-radix-popper-content-wrapper")) return true
    if (el.querySelector('[role="tooltip"]')) return true
    return getComputedStyle(el).position === "fixed"
  }
  R.isPopup = isPopup

  // ---------------------------------------------------------------- label matching

  /** Translated labels the layer has to recognise, in every language the build ships. */
  R.labels = {
    trending: ["趋势", "Trending", "トレンド", "트렌드", "Тренды", "Tendances", "Тренди", "Em alta"],
    categories: ["分类", "Categories", "カテゴリ", "카테고리", "Категории", "Catégories", "Categorias"],
  }

  function matchesLabel(el, labels) {
    var text = (el.textContent || "").trim()
    for (var i = 0; i < labels.length; i++) {
      if (text === labels[i]) return true
    }
    return false
  }
  R.matchesLabel = matchesLabel

  // ---------------------------------------------------------------- resolution

  function tryOne(entry) {
    try {
      var found = entry.primary()
      if (found) return found
      if (entry.fallback) {
        var alt = entry.fallback()
        if (alt) return alt
      }
    } catch (err) {
      // A contract that throws is reported by the self-check, not surfaced to the reader.
    }
    return null
  }

  function tryMany(entry) {
    try {
      var found = entry.primary()
      if (found && found.length !== undefined) {
        if (found.length > 0) return found
      } else if (found) {
        return [found]
      }
      if (entry.fallback) {
        var alt = entry.fallback()
        if (alt && alt.length !== undefined) return alt
        if (alt) return [alt]
      }
    } catch (err) {
      /* reported by the self-check */
    }
    return []
  }

  // ---------------------------------------------------------------- self-check

  /**
   * Reports which contracts resolve on the current page.
   *
   * Run from the console as `Hark.check()` after a renderer upgrade: a contract that returns null
   * names the structure that moved, which is far more useful than a theme that silently stops
   * applying.
   */
  R.check = function () {
    var rows = []
    for (var name in R.contracts) {
      if (!Object.prototype.hasOwnProperty.call(R.contracts, name)) continue
      var entry = R.contracts[name]
      var value
      try {
        value = entry.primary()
      } catch (err) {
        rows.push({ contract: name, resolved: "threw", note: String(err) })
        continue
      }
      var count = value == null ? 0 : value.length === undefined ? 1 : value.length
      rows.push({
        contract: name,
        resolved: count > 0 ? count : "no",
        fallback: entry.fallback ? "yes" : "no",
      })
    }
    if (console.table) console.table(rows)
    return rows
  }
})()
