// An item's comments between Azure DevOps and the panel: what is read of them,
// the people they can mention, and how a mention is written.

import type { Raw } from './azure'
import { esc } from './format'
import type { Comment, Person } from './model'

const GUID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i

/** The most people one search offers. */
export const PEOPLE_MAX = 8

export const commentOf = (raw: Raw['comment'], me: string | null): Comment => ({
  id: raw.id,
  author: raw.createdBy?.displayName ?? '',
  authorId: raw.createdBy?.id ?? '',
  isMine: me !== null && raw.createdBy?.id === me,
  at: Date.parse(raw.createdDate ?? '') || 0,
  html: raw.renderedText || (raw.format === 'html' ? (raw.text ?? '') : esc(raw.text ?? '')),
})

/** The people a comment can mention: someone the organization has no id for yet cannot be. */
export const peopleOf = (found: Raw['identity'][]): Person[] => {
  const people = new Map<string, Person>()
  for (const { localId, displayName, mail, signInAddress } of found) {
    if (localId && GUID.test(localId) && displayName) people.set(localId, { id: localId, name: displayName, mail: mail || signInAddress || '' })
  }
  return [...people.values()].slice(0, PEOPLE_MAX)
}

/** The text with each `@Name` written as Azure DevOps stores a mention in Markdown, `@<id>`. */
export const withMentions = (text: string, people: Pick<Person, 'id' | 'name'>[]) => {
  const ids = new Map(people.filter(p => p.name && GUID.test(p.id)).map(p => [p.name, p.id]))
  if (!ids.size) return text
  // The longest name first, so that `@Ann Lee` is not read as `@Ann`.
  const names = [...ids.keys()].sort((a, b) => b.length - a.length).map(n => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  return text.replace(new RegExp(`(?<![\\p{L}\\p{N}])@(${names.join('|')})(?![\\p{L}\\p{N}])`, 'gu'), (_, name: string) => `@<${ids.get(name)}>`)
}
