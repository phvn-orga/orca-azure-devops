// Turns a comment's HTML, which anyone may have written, into HTML the panel
// can draw: only the tags below come through, without their attributes, and the
// text is escaped again. Parsed apart from the page, so nothing in it runs or
// loads.

import { esc } from './format'

const KEPT = new Set('p div br hr ul ol li b strong i em u s del code pre blockquote table thead tbody tr th td h1 h2 h3 h4 h5 h6'.split(' '))
const EMPTY = new Set(['br', 'hr'])
/** Dropped with what they hold; any other tag gives way to its content. */
const DROPPED = new Set('script style template iframe object embed noscript svg math title head textarea select button'.split(' '))

/** An address a comment may link to; null for anything but the web. */
const webUrl = (raw: string | null) => {
  try {
    const url = new URL(raw ?? '')
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null
  } catch {
    return null
  }
}

/** `image` stands for a picture: the panel has no network to load it. */
export function clean(html: string, image: string): string {
  const write = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) return esc(node.nodeValue ?? '')
    if (!(node.nodeType === Node.ELEMENT_NODE)) return ''
    const el = node as Element
    const tag = el.localName
    if (DROPPED.has(tag)) return ''
    if (tag === 'img') {
      const src = webUrl(el.getAttribute('src'))
      const label = esc(el.getAttribute('alt')?.trim() || image)
      return src ? `<a href="${esc(src)}">${label}</a>` : label
    }
    const inner = [...el.childNodes].map(write).join('')
    if (tag === 'a') {
      if (el.hasAttribute('data-vss-mention')) return `<span class="at">${inner}</span>`
      const href = webUrl(el.getAttribute('href'))
      // A picture inside is a link already.
      return href && !el.querySelector('img') ? `<a href="${esc(href)}">${inner}</a>` : inner
    }
    if (!KEPT.has(tag)) return inner
    return EMPTY.has(tag) ? `<${tag}>` : tag === 'table' ? `<div class="tb"><table>${inner}</table></div>` : `<${tag}>${inner}</${tag}>`
  }
  return [...new DOMParser().parseFromString(html, 'text/html').body.childNodes].map(write).join('')
}
