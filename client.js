/**
 * dsh-duet, browser half for the stock dsh app.
 *
 * Adds one link to the foot of the dsh sidebar that opens Duet. It is written
 * by hand in the format dsh's client module loader expects (a registered
 * factory, `require` for shared modules), so the package needs no extra build.
 */
window.__ModuleLoader__.load({
  id: '@gnanesh/dsh-duet',
  factory: (require) => {
    const module = { exports: {} }
    const { createElement: h } = require('react')

    // The dsh page and Duet share one host; Duet sits next to the page.
    const HREF = 'duet/'

    const CSS = `
.duet-link {
  display: flex;
  align-items: center;
  gap: var(--dsh-sidebar-label-gap, 6px);
  flex: 1;
  min-width: 0;
  min-height: 32px;
  margin: 0 var(--dsh-sidebar-paint-inset, 3px) 2px;
  padding: 5px calc(var(--dsh-sidebar-row-padding, 12px) - var(--dsh-sidebar-paint-inset, 3px));
  box-sizing: border-box;
  border-radius: var(--dsw-radius-md, 8px);
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  line-height: 22px;
  text-decoration: none;
  cursor: pointer;
}
.duet-link[data-wide='false'] {
  flex: none;
  justify-content: center;
  width: 36px;
  height: 36px;
  margin: 0 0 6px;
  padding: 0;
}
.duet-link:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, currentColor);
  outline-offset: -2px;
}
.duet-link span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
@media (hover: hover) {
  .duet-link:hover { background-color: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.14)); }
}`

    /** Duet's mark: a filled circle overlapping an outlined one. */
    function Mark({ size }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 48 48', 'aria-hidden': true, style: { flex: 'none' } },
        h('circle', { cx: 29, cy: 24, r: 12, fill: '#e2a03f' }),
        h('circle', { cx: 19, cy: 24, r: 12, fill: 'none', stroke: 'currentColor', strokeWidth: 3.5 }))
    }

    function DuetLink({ wide }) {
      return h('a', { className: 'duet-link', href: HREF, 'data-wide': String(wide), title: wide ? undefined : 'Duet', 'aria-label': 'Open Duet' },
        h('style', null, CSS),
        h(Mark, { size: wide ? 16 : 18 }),
        wide && h('span', null, 'Duet'))
    }

    module.exports.inject = ['slots']
    module.exports.apply = (ctx) => {
      ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
        name: 'sidebar.footer.action',
        id: 'duet',
        order: -10,
      }, DuetLink))
    }
    return module.exports
  },
})
