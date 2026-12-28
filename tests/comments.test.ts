import { assert, test } from 'orca/testing'

import { PEOPLE_MAX, commentOf, peopleOf, withMentions } from '../src/comments'
import { ADA, GRACE } from './fake-devops'

test('writes the people picked as mentions, and nothing else', () => {
  const people = [{ id: ADA, name: 'Ann' }, { id: GRACE, name: 'Ann Lee' }]
  assert.equal(withMentions('@Ann Lee, see @Ann. And @Ann!', people), `@<${GRACE}>, see @<${ADA}>. And @<${ADA}>!`)
  assert.equal(withMentions('me@Ann.example, @Annie, @Bob', people), 'me@Ann.example, @Annie, @Bob')
  assert.equal(withMentions('@Zoé (Ops) ok', [{ id: ADA, name: 'Zoé (Ops)' }]), `@<${ADA}> ok`)
  assert.equal(withMentions('@Ann', []), '@Ann')
  // Only an id Azure DevOps gives goes in.
  assert.equal(withMentions('@Ann', [{ id: 'x> <b>', name: 'Ann' }]), '@Ann')
})

test('offers the people who can be mentioned, once each', () => {
  const found = [{ localId: ADA, displayName: 'Ada', mail: 'ada@example.com' }, { localId: ADA, displayName: 'Ada', mail: 'ada@example.com' }, { displayName: 'Unknown here' }, { localId: GRACE, displayName: 'Grace', signInAddress: 'grace@example.com' }]
  assert.deepEqual(peopleOf(found), [{ id: ADA, name: 'Ada', mail: 'ada@example.com' }, { id: GRACE, name: 'Grace', mail: 'grace@example.com' }])
  const many = Array.from({ length: 20 }, (_, i) => ({ localId: `${String(i).padStart(8, '0')}-0000-4000-8000-000000000000`, displayName: `P${i}` }))
  assert.equal(peopleOf(many).length, PEOPLE_MAX)
})

test('a comment without its rendering: HTML as it is, Markdown as text', () => {
  assert.equal(commentOf({ id: 1, text: '<b>a</b>', format: 'html' }, null).html, '<b>a</b>')
  assert.equal(commentOf({ id: 1, text: '<b>a</b>', format: 'markdown' }, null).html, '&lt;b&gt;a&lt;/b&gt;')
})
