// The menu that says where an item goes: an agent open in the workspace, a new
// one there, or a new workspace of a project. HTML text only, as ./view.

import { ago, esc } from './format'
import type { Words } from './i18n'
import { icon } from './icons'
import type { IconName } from './icons'
import type { AgentState, FromComment, SendTargets } from './model'

/** The menu open: whose item, from which comment if from one, what it offers (null until the worker answered), and the agent a new workspace starts with (null outside that step). */
export type Sending = { id: number; comment?: FromComment; targets: SendTargets | null; type: string | null }

const STATE: Record<AgentState, [colour: string, label: keyof Words['agentState']]> = {
  working: ['var(--good)', 'working'],
  blocked: ['var(--warn)', 'needsYou'],
  waiting: ['var(--warn)', 'needsYou'],
  done: ['var(--mut)', 'idle'],
}

const option = (action: string, value: string, ic: IconName, name: string, extra = '', mark = '') =>
  `<button class="op" role="menuitem" data-a="${action}" data-v="${esc(value)}" data-f="${action}-${esc(value)}">${mark}${icon(ic, 14)}<span class="el">${esc(name)}${extra}</span></button>`

const step = ({ targets, type }: Sending, now: number, words: Words) => {
  if (!targets) return `<div class="wait">${esc(words.readingAgents)}</div>`
  const { agents, types, projects } = targets
  if (type !== null)
    return (
      `<button class="op" role="menuitem" data-a="workspace" data-v="" data-f="workspace-back">${icon('chevron-left', 14)}<span>${esc(words.newWorkspace)}</span></button><hr><h5>${esc(words.agent)}</h5>` +
      types
        .map(t => `<button class="op" role="menuitemradio" aria-checked="${t.id === type}" aria-current="${t.id === type}" data-a="workspace" data-v="${esc(t.id)}" data-f="workspace-${esc(t.id)}">${icon('bot', 14)}<span class="el">${esc(t.name)}</span>${t.id === type ? icon('check', 14, 2.2) : ''}</button>`)
        .join('') +
      `<hr><h5>${esc(words.createIn)}</h5><div class="ac">${projects.map(p => option('send-workspace', p.id, 'folder', p.name)).join('')}</div>`
    )
  const open = agents.map(a => {
    const [colour, label] = STATE[a.state]
    return option('send-agent', a.terminalId, 'bot', a.title, `<small>${esc(words.agentState[label])} · ${esc(ago(a.stateStartedAt, now, words))}</small>`, `<i class="dot" style="--c:${colour}"></i>`)
  })
  const parts = [
    open.length ? `<h5>${esc(words.sendTo)}</h5>${open.join('')}` : '',
    types.length ? `<h5>${esc(words.newAgent)}</h5>${types.map(t => option('send-new', t.id, 'bot', t.name)).join('')}` : '',
    types.length && projects.length
      ? `<button class="op" role="menuitem" data-a="workspace" data-v="${esc(types[0]!.id)}" data-f="workspace">${icon('git-branch', 14)}<span>${esc(words.newWorkspace)}</span>${icon('chevron-right', 14)}</button>`
      : '',
  ].filter(Boolean)
  return parts.join('<hr>') || `<div class="wait">${esc(words.noAgent)}</div>`
}

export const sendMenu = (sending: Sending, now: number, words: Words) => `<div class="pop send" role="menu" tabindex="-1" data-f="send" aria-label="${esc(words.hand)}">${step(sending, now, words)}</div>`
