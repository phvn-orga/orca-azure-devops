import { assert, test } from 'orca/testing'

import { areaOf, columnQuery, defOf, fieldsOf, formOf, itemOf, iterationPathOf, mineQuery, movePatch, quote } from '../src/board'
import type { Raw } from '../src/azure'

const RAW: Raw['board'] = {
  id: 'b1',
  name: 'Stories',
  columns: [
    { name: 'New', columnType: 'incoming', isSplit: null, stateMappings: { 'User Story': 'New', Bug: 'New' } },
    { name: "Dev's", columnType: 'inProgress', isSplit: false, stateMappings: { 'User Story': 'Active' } },
    { name: 'Closed', columnType: 'outgoing', isSplit: null, stateMappings: { 'User Story': 'Closed', Bug: 'Closed' } },
  ],
  fields: { columnField: { referenceName: 'WEF_1_Kanban.Column' }, doneField: { referenceName: 'WEF_1_Kanban.Column.Done' } },
}
const FIELDS: Raw['teamFields'] = { field: { referenceName: 'System.AreaPath' }, values: [{ value: 'Shop', includeChildren: false }, { value: "Shop\\Bob's", includeChildren: true }] }
const FORM = `<FORM><Layout>
<Control Label="" FieldName="System.Title" Type="FieldControl" />
<Control Label="Stat&amp;e" LabelPosition="Left" FieldName="System.State" Type="FieldControl" />
<Control Label="Reason" FieldName="System.Reason" Type="FieldControl" />
<Control Label="Ite&amp;ration" FieldName="System.IterationPath" Type="WorkItemClassificationControl" />
<Control Label="Notes" FieldName="Custom.Notes" Type="HtmlFieldControl" />
<Control Label="Due Date" FieldName="Microsoft.VSTS.Scheduling.DueDate" Type="DateTimeControl" />
<Control Label="R&amp;&amp;D &lt;mode&gt;" FieldName="Custom.Mode" Type="FieldControl" Margin="(0,0,0,10)" />
<Control Label="Urgent" FieldName="Custom.Urgent" Type="FieldControl" />
<Control Label="Development" FieldName="Development" Type="LinksControl"></Control>
<Control Label="Mode again" FieldName="Custom.Mode" Type="FieldControl" />
</Layout></FORM>`
const def = defOf('Shop', RAW, FIELDS, { backlogIteration: { name: 'Shop', path: '' } }, [{ name: 'Bug', xmlForm: FORM }])

test('quotes WIQL strings', () => {
  assert.equal(quote("it's"), "'it''s'")
})

test("the team's area, each value with or without what is under it", () => {
  assert.equal(areaOf(FIELDS), "([System.AreaPath] = 'Shop' OR [System.AreaPath] UNDER 'Shop\\Bob''s')")
  assert.equal(areaOf({ field: { referenceName: 'Custom.Team' }, values: [] }), '[System.Id] > 0')
})

test('the backlog iteration as WIQL names it', () => {
  assert.equal(iterationPathOf('Shop', { name: 'Shop', path: '' }), null)
  assert.equal(iterationPathOf('Shop', null), null)
  assert.equal(iterationPathOf('Shop', { name: 'Q1', path: '\\Shop\\Iteration\\Q1' }), 'Shop\\Q1')
  assert.equal(iterationPathOf('Shop', { name: 'Q1', path: 'Shop\\Q1' }), 'Shop\\Q1')
  assert.equal(iterationPathOf('Shop', { name: 'Q1', path: 'Q1\\W2' }), 'Shop\\Q1\\W2')
})

test('the definition: columns in order, the types they take, no done field without split columns', () => {
  assert.deepEqual(def.columns.map(c => c.name), ['New', "Dev's", 'Closed'])
  assert.deepEqual(def.types, ['Bug', 'User Story'])
  assert.equal(def.columnField, 'WEF_1_Kanban.Column')
  assert.equal(def.doneField, null)
  assert.equal(def.iterationPath, null)
  const split = defOf('Shop', { ...RAW, columns: RAW.columns.map((c, i) => ({ ...c, isSplit: i === 1 })) }, FIELDS, { backlogIteration: { name: 'Q1', path: '\\Shop\\Iteration\\Q1' } }, [])
  assert.equal(split.doneField, 'WEF_1_Kanban.Column.Done')
  assert.equal(split.iterationPath, 'Shop\\Q1')
})

test("a column's query: the board's types, area and column, newest first; the last column recent only", () => {
  assert.equal(
    columnQuery(def, "Dev's"),
    "SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [System.WorkItemType] IN ('Bug', 'User Story') AND ([System.AreaPath] = 'Shop' OR [System.AreaPath] UNDER 'Shop\\Bob''s') AND [WEF_1_Kanban.Column] = 'Dev''s' ORDER BY [System.ChangedDate] DESC",
  )
  assert.match(columnQuery(def, 'Closed'), /\[WEF_1_Kanban\.Column\] = 'Closed' AND \[System\.ChangedDate\] >= @Today - 14 ORDER BY/)
  assert.match(mineQuery(def), /\[WEF_1_Kanban\.Column\] <> '' AND \[System\.AssignedTo\] = @Me$/)
  const deep = { ...def, iterationPath: 'Shop\\Q1' }
  assert.match(columnQuery(deep, 'New'), /AND \[System\.IterationPath\] UNDER 'Shop\\Q1' AND/)
  assert.ok(fieldsOf(def).includes('WEF_1_Kanban.Column'))
  assert.ok(fieldsOf(def).includes('Custom.Mode'))
  assert.equal(new Set(fieldsOf(def)).size, fieldsOf(def).length)
})

test('the short fields of a form: the team’s own first, long texts and links left out', () => {
  assert.deepEqual(formOf(FORM), [
    { name: 'Custom.Mode', label: 'R&D <mode>', isDate: false },
    { name: 'Custom.Urgent', label: 'Urgent', isDate: false },
    { name: 'System.State', label: 'State', isDate: false },
    { name: 'System.IterationPath', label: 'Iteration', isDate: false },
    { name: 'Microsoft.VSTS.Scheduling.DueDate', label: 'Due Date', isDate: true },
    { name: 'Microsoft.VSTS.Common.Priority', label: null, isDate: false },
    { name: 'System.BoardLane', label: null, isDate: false },
    { name: 'System.Tags', label: null, isDate: false },
  ])
  assert.equal(formOf(undefined).length, 3)
})

test('an item’s fields: those that hold something, an iteration by its last name', () => {
  const fields = { 'System.WorkItemType': 'Bug', 'System.State': 'New', 'System.IterationPath': 'Shop\\2030\\March', 'Custom.Mode': 'Plan', 'Custom.Urgent': false, 'Microsoft.VSTS.Common.Priority': 2, 'System.Tags': ' ', 'System.CommentCount': 4 }
  const item = itemOf({ id: 1, rev: 1, fields }, def, { organization: 'o', project: 'p', team: 't', board: 'b' }, new Set())
  assert.equal(item.comments, 4)
  assert.deepEqual(item.fields.map(f => [f.name, f.value]), [['Custom.Mode', 'Plan'], ['Custom.Urgent', false], ['System.State', 'New'], ['System.IterationPath', 'March'], ['Microsoft.VSTS.Common.Priority', 2]])
})

test('a row from what Azure DevOps reads', () => {
  const raw: Raw['item'] = {
    id: 7,
    rev: 2,
    fields: { 'System.Title': 'A <title>', 'System.WorkItemType': 'Bug', 'System.State': 'New', 'System.AreaPath': 'Shop', 'System.ChangedDate': '2030-01-02T03:04:05Z', 'System.AssignedTo': { displayName: 'Ada' }, 'WEF_1_Kanban.Column': 'New' },
  }
  const item = itemOf(raw, def, { organization: 'my org', project: 'Shop & Co', team: 't', board: 'b1' }, new Set([7]))
  assert.deepEqual(item, {
    id: 7,
    rev: 2,
    title: 'A <title>',
    type: 'Bug',
    state: 'New',
    column: 'New',
    area: 'Shop',
    assignee: 'Ada',
    isMine: true,
    changedAt: Date.parse('2030-01-02T03:04:05Z'),
    url: 'https://dev.azure.com/my%20org/Shop%20%26%20Co/_workitems/edit/7',
    comments: 0,
    fields: [{ name: 'System.State', label: 'State', isDate: false, value: 'New' }],
  })
  assert.equal(itemOf({ ...raw, fields: { ...raw.fields, 'System.AssignedTo': undefined } }, def, { organization: 'o', project: 'p', team: 't', board: 'b' }, new Set()).assignee, null)
})

test('moving: the column, the state when it changes, the done half reset on a split board', () => {
  assert.deepEqual(movePatch(def, { rev: 4, type: 'User Story', state: 'New' }, "Dev's"), [
    { op: 'test', path: '/rev', value: 4 },
    { op: 'add', path: '/fields/WEF_1_Kanban.Column', value: "Dev's" },
    { op: 'add', path: '/fields/System.State', value: 'Active' },
  ])
  assert.deepEqual(movePatch(def, { rev: 4, type: 'User Story', state: 'Active' }, "Dev's")?.length, 2)
  assert.equal(movePatch(def, { rev: 4, type: 'Bug', state: 'New' }, "Dev's"), null)
  assert.equal(movePatch(def, { rev: 4, type: 'Bug', state: 'New' }, 'Nowhere'), null)
  const split = { ...def, doneField: 'WEF_1_Kanban.Column.Done' }
  assert.deepEqual(movePatch(split, { rev: 1, type: 'Bug', state: 'New' }, 'Closed')?.at(-1), { op: 'add', path: '/fields/WEF_1_Kanban.Column.Done', value: false })
})
