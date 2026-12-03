/* Turns the renderer's three columns into cards on a canvas.
 *
 * The work is small — tag a row, tag its columns, tag the split inside the main column — but every
 * lookup goes through Riven.contracts, so a renderer upgrade that moves a structure breaks one
 * declared contract instead of silently breaking the layout.
 *
 * Markers written here, all read by theme/layout.css:
 *
 *   data-rv-shell       the row that holds the columns; it becomes the padded canvas
 *   data-rv-col="..."   a column: sidebar, list, content, or main-pane
 *   data-rv-split       the main column is split into a list and a reading pane
 *   data-rv-spacer      an empty box the renderer uses to reserve the sidebar's width
 */
;(function () {
  "use strict"

  var R = window.Riven
  if (!R) return

  var P = R.PREFIX

  function mark(el, name, value) {
    if (!el || el.nodeType !== 1) return
    el.setAttribute("data-" + P + "-" + name, value === undefined ? "" : value)
  }

  /** Removes the role markers so a pass never stacks them. */
  function clearColumns() {
    var stale = document.querySelectorAll("[data-" + P + "-col]")
    for (var i = 0; i < stale.length; i++) stale[i].removeAttribute("data-" + P + "-col")
  }

  /**
   * Hides the width-reserving box the sidebar is drawn against.
   *
   * The renderer positions the sidebar absolutely and puts an equally wide, empty sibling beside it
   * so the flex row leaves room. This theme makes the sidebar static so it can stretch to the cards'
   * height, and the sibling then reserves the same width a second time — a blank band between the
   * sidebar and the list.
   */
  function markSpacers(children) {
    for (var i = 0; i < children.length; i++) {
      var el = children[i]
      if (el.children.length === 0 && (el.textContent || "").trim() === "") {
        mark(el, "spacer")
      }
    }
  }

  /**
   * The list and reading pane inside the main column.
   *
   * Descends through wrappers until a box has two wide children side by side. The floating action
   * button lives in this subtree too and is a 64px square, hence the width floor.
   */
  function findPanes(main) {
    var frontier = [main]

    for (var depth = 0; depth < 6 && frontier.length; depth++) {
      var next = []

      for (var i = 0; i < frontier.length; i++) {
        var node = frontier[i]
        var wide = []

        for (var j = 0; j < node.children.length; j++) {
          var child = node.children[j]
          if (!child || child.nodeType !== 1) continue

          if (getComputedStyle(child).display === "contents") {
            next.push(child)
            continue
          }
          if (R.isPopup(child)) continue

          var rect = child.getBoundingClientRect()
          if (rect.height < 40 || rect.width < 200) continue
          wide.push(child)
        }

        if (wide.length >= 2) return wide
        for (var k = 0; k < wide.length; k++) next.push(wide[k])
      }
      frontier = next
    }

    return []
  }

  function apply() {
    var row = R.select.columnRow()
    if (!row) return

    clearColumns()
    mark(row, "shell")

    var main = R.select.main()
    if (!main) return

    // The sidebar is the column beside <main>, not a box found by walking and guessing which of the
    // results is wide enough. This renderer keeps the sidebar behind a `display: contents` wrapper
    // whose children include a width-reserving spacer and a hairline divider; collecting those and
    // then filtering by width produced the wrong element more often than the right one.
    var sidebar = R.select.sidebarColumn()
    if (sidebar) {
      mark(sidebar, "col", "sidebar")
      mark(sidebar, "nav")
    }

    // The spacer that reserves the sidebar's width is the empty sibling of the sidebar's wrapper.
    var wrappers = R.layoutChildren(row)
    for (var i = 0; i < wrappers.length; i++) {
      var el = wrappers[i]
      if (el === main || el === sidebar) continue
      if (el.children.length === 0 && (el.textContent || "").trim() === "") mark(el, "spacer")
    }
    markSpacers(row.children ? Array.prototype.slice.call(row.children) : [])

    var panes = findPanes(main)

    // Overlapping boxes cannot be two columns: a wrapper and its child can both qualify on some
    // routes, and tagging both drew the list and the reading pane on top of each other.
    if (panes.length >= 2 && panes[0].contains(panes[1])) panes = [panes[0]]
    if (panes.length >= 2 && panes[1].contains(panes[0])) panes = [panes[1]]
    if (panes.length >= 2) {
      var a = panes[0].getBoundingClientRect()
      var b = panes[panes.length - 1].getBoundingClientRect()
      if (Math.abs(a.left - b.left) < 4) panes = []
    }

    if (panes.length >= 2) {
      mark(main, "split")
      mark(panes[0], "col", "list")
      mark(panes[panes.length - 1], "col", "content")
    } else {
      // One pane: a route with no article open shows only the list, which is not a content column.
      mark(main, "col", "main-pane")
    }
  }

  R.layout = { apply: apply }
})()
