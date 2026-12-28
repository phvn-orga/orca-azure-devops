// Mentioning someone while a comment is typed: what is being looked for, and
// which of the people already found still answer it.

import type { Person } from './model'

/** The longest name looked for. */
const LONGEST = 40

const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

/** The start of a name typed after `@` just before the caret, and where its `@` is; null when none is. */
export const typedName = (text: string, caret: number, picked: readonly { name: string }[] = []): { query: string; from: number } | null => {
  const match = /(?:^|[\s(])@([^@\n]*)$/.exec(text.slice(0, caret))
  const query = match?.[1]
  if (!query || query.length > LONGEST || query !== query.trimStart()) return null
  // Someone picked already is not looked for again while the sentence goes on.
  if (picked.some(p => query.startsWith(p.name))) return null
  return { query, from: caret - query.length - 1 }
}

/** Whether a person answers what is typed: the start of any of their names, or of their address. */
export const answers = (person: Person, query: string) => {
  const wanted = plain(query)
  const names = plain(person.name).split(/\s+/)
  return names.some((_, i) => names.slice(i).join(' ').startsWith(wanted)) || plain(person.mail).startsWith(wanted)
}
