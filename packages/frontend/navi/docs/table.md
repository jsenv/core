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

## Reading a selection

The selection is an array of strings. Never build or split one by hand: write them with
`stringifyTableSelectionValue`, ask with `isCellSelected`, and use `filterTableSelection` to get
column and row ids back.

A header cell stands for its column, the first cell of a row for its row. Adding one to the
selection adds the cells it stands for, removing it removes them, and a cell can then be taken out
of a selected row on its own. The header's own value is in the array beside them: count the cells
you mean, not `selection.length`.

A value whose row is not there (a selection restored before the rows arrive) is allowed, and
stays until the app removes it. A row that was displayed and leaves, a filter included, takes its
values out of the selection: keep a copy if it must survive the filter.

## Editing

An `action` on a `<TableCell>` makes it editable: double click, Enter, or typing a character. The
action receives the new value, and the cell shows its children again once it is done, so it must
lead to new data. Saving a value that did not change runs nothing. `value` is what the edition
starts from when the children are not plain text.

The field of a cell is mounted the first time it is edited. With a `name`, it is there from the
start: the form around the table counts on it.

## What it costs

**Every cell is in the page**: there is no render window as in `List`. Beyond a few hundred rows
of ten columns, page or filter the rows.

Moving the selection renders the component holding it, so keep that component to the table. A cell
renders again only when what it shows changes. Text children, inline functions and an inline
`style` cost nothing here; JSX children are new at each render and do render their cell, so give a
plain text or number to the cells of a big table.
