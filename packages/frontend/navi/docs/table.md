# Table

What we want: **a spreadsheet, not a list with columns.** `Table` is for cells one walks with the
arrow keys, selects, edits in place, and for columns the user arranges. A collection that is only
read, searched or paged is a [`List`](./scroll.md).

## The table holds nothing

Selection, column order, sizes, sticky limits: each is a prop, and a callback says what the user
asked for. Without the callback the gesture does not exist: no `onColumnOrderChange`, no column
drag; no `onSelectionChange`, no selection. So there is nothing to disable, and what is worth
keeping (an order, a width) is kept where the app keeps the rest.

`useOrderedColumns` is the one state helper. It keeps the user's order over a source that has its
own, through columns added, removed and renamed. Do not sort the columns yourself beside it.

## Ids are the identity

- **Every `<Col>` and, with a selection, every `<Tr>` needs an `id`** that follows the data, never
  the position: a selected cell is its column's id and its row's id. An index would leave the
  selection on the same spot when rows are sorted.
- **Give rows and cells a `key` too**, the same id.
- There are as many `<Col>` as cells in each row, and the header row is a row like the others,
  with an `id` of its own.

## Columns as data

Rows come as objects, columns in the order the user gave them. There is nothing to convert, no grid
of cells to build: go through the same ordered columns in the `<Colgroup>`, in the header and in
each row, and read the row by the id of the column.

```jsx
const [orderedColumns, setColumnOrder] = useOrderedColumns(columns);

<Table onColumnOrderChange={setColumnOrder}>
  <Colgroup>
    {orderedColumns.map(({ id, width }) => (
      <Col key={id} id={id} width={width} />
    ))}
  </Colgroup>
  <Thead>
    <Tr id="head">
      {orderedColumns.map(({ id, label }) => (
        <TableCell key={id}>{label}</TableCell>
      ))}
    </Tr>
  </Thead>
  <Tbody rows={users}>
    {(user) => (
      <Tr>
        {orderedColumns.map(({ id }) => (
          <TableCell
            key={id}
            action={(value) => saveUser(user, { [id]: value })}
          >
            {user[id]}
          </TableCell>
        ))}
      </Tr>
    )}
  </Tbody>
</Table>;
```

A cell that is more than the value of the row (a date to format, a link) is a function on the
column: `render: (user) => <Time>{user.createdAt}</Time>`, called in place of `user[id]`.

## Reading a selection

The selection is an array of strings. Never build or split one by hand: write them with
`stringifyTableSelectionValue`, ask with `isCellSelected`, and use `filterTableSelection` to get
column and row ids back.

A header cell stands for its column, the first cell of a row for its row. Adding one to the
selection adds the cells it stands for, removing it removes them, and a cell can then be taken out
of a selected row on its own. The header's own value is in the array beside them: count the cells
you mean, not `selection.length`.

A value whose row is not there (a selection restored before the rows arrive) is allowed, and
stays until the app removes it. A row that was in the table and leaves it, a filter included,
takes its values out of the selection: keep a copy if it must survive the filter. A row merely
scrolled away keeps them, and so does a table leaving the page.

## Editing

An `action` on a `<TableCell>` makes it editable: double click, Enter, or typing a character. The
action receives the new value, and the cell shows its children again once it is done, so it must
lead to new data. Saving a value that did not change runs nothing. `value` is what the edition
starts from when the children are not plain text.

The field of a cell is mounted the first time it is edited. With a `name`, it is there from the
start: the form around the table counts on it.

## Only the rows on screen

Give the rows as data, and only those the screen shows are in the page, with some around them:

```jsx
<Tbody rows={users}>
  {(user) => (
    <Tr>
      <TableCell>{user.name}</TableCell>
      <TableCell action={(email) => saveEmail(user, email)}>
        {user.email}
      </TableCell>
    </Tr>
  )}
</Tbody>
```

This is the form to use, unless the table is always a few rows. What it asks for:

- **An `id` on each row of data.** The `<Tr>` takes it: no `id` nor `key` to write.
- **A `width` on every `<Col>`**, or a column changes width with the rows scrolling by.
- **One `<Tbody rows>` per table**, the last rows of it: a row written by hand goes in the `<Thead>`.

Rows may have different heights, there is nothing to declare. Selection and keyboard reach every
row, in the page or not. A row stays in the page while it holds the focus or is being edited.
Scrolling is the one of the table with a `maxHeight` and `overflow="auto"`, or of whatever
scrolls around it, the page included.

What is lost: the browser's own search (Ctrl+F) and a printed page only see the rows in the page.

## What it costs

With children in place of `rows`, every cell is in the page: beyond a few hundred rows of ten
columns it is felt.

Moving the selection renders the component holding it, so keep that component to the table. A cell
renders again only when what it shows changes. Text children, inline functions and an inline
`style` cost nothing here; JSX children are new at each render and do render their cell.
