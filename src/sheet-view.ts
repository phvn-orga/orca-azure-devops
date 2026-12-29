// The page of one item, over the board: its title, where it stands, all its
// short fields, then its comments, with the box to write one always in view.
// Pure, as ./view.

import { ago, esc, initials } from './format'
import type { Words } from './i18n'
import { icon } from './icons'
import type { Comment, Comments, Item, Person } from './model'
import { sendMenu } from './send-view'
import { attr, fieldList, openLink, sentTo, standing, statusBar } from './view'
import type { BoardView } from './view'

export type Draft = {
  text: string
  /** The people picked while typing: their `@Name` in the text is a mention. */
  picked: Pick<Person, 'id' | 'name'>[]
}

export type Sheet = {
  item: Item
  /** Null while they are read the first time. `html` is clean. */
  comments: Comments | null
  /** Why the comments could not be read. */
  problem: string | null
  draft: Draft
  isPublishing: boolean
  /** The people offered for the name being typed; empty when none is. */
  people: Person[]
  /** The one Enter picks. */
  at: number
}

const comment = (v: BoardView, item: Item, c: Comment) => {
  const { now, words } = v
  const isSending = v.sending?.id === item.id && v.sending.comment?.id === c.id
  const hand = `<button class="give" data-a="hand" data-id="${item.id}" data-comment="${c.id}" data-f="hand-c${c.id}" aria-haspopup="menu" aria-expanded="${isSending}"${attr('title', words.hand)}${attr('aria-label', words.handComment(c.author))}>${icon('bot', 14)}</button>`
  const sent = v.sent.find(s => s.url === item.url && s.comment === c.id)
  const to = sent ? sentTo(sent, `data-id="${item.id}" data-comment="${c.id}" data-f="tto-c${c.id}"`, words) : ''
  return `<article class="cm" data-f="cm-${c.id}"><header><span class="av${c.isMine ? ' me' : ''}" aria-hidden="true">${esc(initials(c.author))}</span><b class="el">${esc(c.author)}</b><span class="mu">${esc(ago(c.at, now, words))}</span></header><div class="md">${c.html}</div><div class="cma"><button class="rep" data-a="reply" data-id="${c.id}" data-f="rep-${c.id}"${attr('aria-label', words.replyTo(c.author))}>${esc(words.reply)}</button>${hand}${to}</div></article>`
}

const discussion = (v: BoardView, sheet: Sheet) => {
  const { words } = v
  const { comments, problem } = sheet
  if (problem) return `<div class="empty"><div class="err">${icon('circle-alert', 14, 2)}<span>${esc(problem)}</span></div><button class="b" data-a="refresh" data-f="again">${esc(words.retry)}</button></div>`
  if (!comments) return `<div class="wait"><span class="sp"></span>${esc(words.reading)}</div>`
  if (!comments.total) return `<div class="wait">${esc(words.noComment)}</div>`
  const rest = comments.total - comments.comments.length
  const more = rest > 0 ? `<button class="more" data-a="more-comments" data-f="more-comments">${esc(words.more(rest))}${icon('chevron-right', 12, 2.2)}</button>` : ''
  return comments.comments.map(c => comment(v, sheet.item, c)).join('') + more
}

const peopleList = (sheet: Sheet, words: Words) =>
  sheet.people.length
    ? `<div class="who" id="who" role="listbox"${attr('aria-label', words.people)}>${sheet.people
        .map(
          (p, i) =>
            `<button id="who-${i}" role="option" tabindex="-1" data-a="mention" data-v="${i}" aria-selected="${i === sheet.at}"><span class="av" aria-hidden="true">${esc(initials(p.name))}</span><span><b class="el">${esc(p.name)}</b><small class="el">${esc(p.mail)}</small></span></button>`,
        )
        .join('')}</div>`
    : ''

const composer = (sheet: Sheet, words: Words) => {
  const { draft, isPublishing, people } = sheet
  const isEmpty = !draft.text.trim()
  const active = people.length ? ` aria-controls="who" aria-activedescendant="who-${sheet.at}"` : ''
  // `data-f` on the box keeps the caret in it when the people offered come and go.
  // A text area drops the first line break of its content: one is given up here.
  return `<div class="foot">${peopleList(sheet, words)}<div class="box${isEmpty ? '' : ' on'}" data-f="box"><textarea id="comment" data-f="comment" rows="1" aria-autocomplete="list"${active}${attr('placeholder', words.write)}${attr('aria-label', words.write)}${isPublishing ? ' readonly' : ''}>\n${esc(draft.text)}</textarea><div class="ba"><span class="mu">${esc(words.publishKeys)}</span><button class="b pri" data-a="publish" data-f="publish"${isEmpty || isPublishing ? ' disabled' : ''}>${isPublishing ? '<span class="sp"></span>' : ''}${esc(words.publish)}</button></div></div></div>`
}

export const sheetView = (v: BoardView, sheet: Sheet) => {
  const { words, board } = v
  const { item, comments } = sheet
  const colour = board.colours[item.type] ?? '#808080'
  const head = `<div class="hd"><button class="pick" data-a="back" data-f="back">${icon('chevron-left', 14, 2.2)}<span class="el">${esc(board.name)}</span></button><span class="sprint">#${item.id}</span>${openLink(item, words)}</div>`
  const title = `<div class="ttl" style="--c:${esc(colour)}"><h2>${esc(item.title)}</h2><small><span class="k">${esc(item.type)}</span> · ${esc(item.area)} · ${esc(item.assignee ?? words.unassigned)}</small></div>`
  const count = comments?.total ?? item.comments
  return `<div class="panel" id="panel">${head}<div class="scroll" id="sheet" data-f="sheet-${item.id}">${title}<div class="pad">${standing(v, item)}${fieldList(item.fields, words)}</div><h3 class="sec">${esc(words.comments)}<span class="n">${count}</span></h3><div class="talk">${discussion(v, sheet)}</div></div>${composer(sheet, words)}${statusBar(v)}${v.sending ? sendMenu(v.sending, v.now, words) : ''}</div>`
}
