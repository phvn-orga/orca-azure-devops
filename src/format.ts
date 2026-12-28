// Small text helpers the panel draws with.

import type { Words } from './i18n'
import type { Field, Problem } from './model'

const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

/** Text made safe for HTML, attributes included. */
export const esc = (text: string) => text.replace(/[&<>"']/g, c => ENTITIES[c]!)

/** Two letters for a person: the first of their first two names. */
export const initials = (name: string) => {
  const parts = name.replace(/<[^>]*>/g, '').trim().split(/[\s.\-_@]+/).filter(Boolean)
  return parts.slice(0, 2).map(p => [...p][0]!.toLocaleUpperCase()).join('') || '?'
}

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

/** How long ago, in one short unit: `4 h`, `2 d`, `3 w`. */
export const ago = (at: number, now: number, words: Words) => {
  const span = Math.max(0, now - at)
  const u = words.ago
  if (span < HOUR) return `${Math.max(1, Math.floor(span / MIN))} ${u.min}`
  if (span < DAY) return `${Math.floor(span / HOUR)} ${u.h}`
  if (span < 14 * DAY) return `${Math.floor(span / DAY)} ${u.d}`
  if (span < 60 * DAY) return `${Math.floor(span / (7 * DAY))} ${u.w}`
  return `${Math.floor(span / (30 * DAY))} ${u.mo}`
}

/** When the board was read, as the status bar says it. */
export const updated = (readAt: number, now: number, words: Words) => (now - readAt < MIN ? words.updatedNow : words.updated(ago(readAt, now, words)))

/** A field's name: its form's label, or the panel's word for a field forms leave out. */
export const fieldLabel = (field: Field, words: Words) => field.label ?? words.fields[field.name] ?? field.name

export const fieldText = ({ name, value, isDate }: Field, words: Words) => {
  if (typeof value === 'boolean') return value ? words.yes : words.no
  if (isDate && !Number.isNaN(Date.parse(String(value)))) return new Intl.DateTimeFormat(words.locale, { dateStyle: 'medium' }).format(new Date(value))
  return name === 'System.Tags' ? String(value).split(/\s*;\s*/).join(', ') : String(value)
}

/** A problem in the person's words. */
export const sayProblem = (problem: Problem, words: Words) => {
  const p = words.problem
  switch (problem.kind) {
    case 'auth':
      return problem.detail === 'cli' ? p.authCli : problem.detail === 'pat' ? p.authPat : p.authNone
    case 'missing':
      return problem.detail === 'place' ? p.place : problem.detail === 'board' ? p.board : p.missing
    case 'network':
      return p.network
    case 'refused':
      if (problem.detail === 'keyring') return p.keyring
      if (problem.detail === 'empty') return p.empty
      if (problem.detail === 'type') return words.noType
      return `${p.refused} ${problem.detail}`
    case 'orca':
      switch (problem.detail) {
        case 'agentGone':
        case 'agentAsks':
        case 'noWorkspace':
        case 'projectGone':
        case 'notTaken':
          return p[problem.detail]
      }
      return `${p.orca} ${problem.detail}`
  }
}
