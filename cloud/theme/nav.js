/* Sidebar details: the selected-row marker and the brand mark.
 *
 * Both exist because the renderer draws them in ways this theme cannot restyle directly:
 *
 *   - selection is published twice, as `aria-current="page"` on a feed and as `data-active="true"`
 *     on a built-in row, and painted differently for each. One marker plus one CSS rule makes them
 *     look the same.
 *   - the product name in the sidebar header is not text: it is a path inside a 32px SVG wordmark,
 *     so replacing the string does not change what the eye reads. The drawing is hidden and the
 *     name is inserted as real text.
 */
;(function () {
  "use strict"

  var R = window.Riven
  if (!R) return

  var P = R.PREFIX

  function mark(el, name, value) {
    if (el && el.nodeType === 1) el.setAttribute("data-" + P + "-" + name, value === undefined ? "" : value)
  }

  /** Tags the selected row so one CSS rule can style every kind of selection. */
  function markActiveRow() {
    var previous = R.select.markedRows()
    for (var i = 0; i < previous.length; i++) previous[i].removeAttribute("data-" + P + "-nav-active")

    var rows = R.select.navRows()
    for (var j = 0; j < rows.length; j++) {
      var row = rows[j]
      var rect = row.getBoundingClientRect()

      // A row is one line tall; the filter drops containers that carry the attribute.
      if (rect.height < 20 || rect.height > 48) continue
      if (rect.width < 80) continue

      // A selected row inside another selected row is a descendant, not a second selection.
      if (row.parentElement && row.parentElement.closest("[" + R.attr("nav-active") + "]")) continue

      mark(row, "nav-active")
    }
  }

  /**
   * Replaces the sidebar's wordmark drawing with the product's own mark.
   *
   * Two SVGs sit in the header: a 24px app icon and a 32px wordmark whose single path spells the
   * upstream product name. Both are hidden; a tile with the initial and the name as text takes
   * their place. The letter is drawn by CSS ::after so it never joins the header's text content.
   */
  function markBrand() {
    var header = R.select.brandHeader()
    if (!header) return
    if (header.querySelector("[data-" + P + "-brand-tile]")) return

    var svgs = header.querySelectorAll("svg")
    var logos = []
    for (var i = 0; i < svgs.length; i++) {
      var rect = svgs[i].getBoundingClientRect()
      if (rect.width >= 20 && rect.width <= 48) logos.push(svgs[i])
    }
    if (!logos.length) return

    for (var k = 0; k < logos.length; k++) {
      logos[k].setAttribute("data-" + P + "-brand-original", "")
    }

    var block = document.createElement("span")
    block.setAttribute("data-" + P + "-brand-block", "")

    var tile = document.createElement("span")
    tile.setAttribute("data-" + P + "-brand-tile", "")
    tile.setAttribute("role", "img")
    tile.setAttribute("aria-label", "Riven")

    var label = document.createElement("span")
    label.setAttribute("data-" + P + "-brand-name", "")
    label.textContent = "Riven"

    block.appendChild(tile)
    block.appendChild(label)
    header.insertBefore(block, header.firstChild)
  }

  R.nav = {
    apply: function () {
      markActiveRow()
      markBrand()
    },
  }
})()
