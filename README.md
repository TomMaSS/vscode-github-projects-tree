# GitHub Projects Tree (VS Code extension)

Work your **GitHub Projects v2** board without leaving the editor. A native
tree view that groups items, shows field badges inline, and lets you read and
edit items in a side panel — no round-trip to the browser.

## Features

### Board (editor tab)

Run **GH Projects: Open Board** (or the project icon in the sidebar title) to
open the project as a board that looks like GitHub Projects (Primer design).
Light/dark follows your VS Code theme.

- **All project views as tabs.** Board views work, including swimlanes
  (`Group by` in the GitHub view). Table and Roadmap tabs are shown but open
  on GitHub for now.
- **Drag and drop** between columns and swimlanes, and reorder inside a column.
  Writes the column/lane field and the item position back to GitHub.
- **Cards** show repo `#number`, state icon, assignee avatars, linked PRs,
  sub-issue progress and the view's fields (single-select labels, numbers,
  dates). Column headers show the item count and number-field sums.
- **Filter** with GitHub syntax: `status:"In review"`, `-priority:p0`,
  `no:size`, `assignee:alice`, `is:draft`, `repo:name`, free text.
- **Item panel** — body and comments, and editors for every single-select,
  number and date field (with Clear).
- **+ Add item** creates a draft issue straight in the column (and lane).
- **Project dropdown** on the board title switches projects.
- Writes are optimistic and run one at a time. If a multi-step change only
  partly succeeds, the board says exactly what was saved and reloads from the
  server; it never pretends a rollback happened.

### Sidebar tree

- **Native TreeView** in its own activity-bar container.
- **Group by any field** — Status, Priority, Size, or Assignee. Switch live
  from the view title bar. Each column shows a count.
- **Inline badges** — every item row shows its other single-select values and
  assignees (e.g. `P1 · M · @tommass`) right in the tree.
- **Detail panel (no browser)** — click an item to open a side panel with its
  description and comments, and change **Status / Priority / Size / …** by
  clicking a chip. Writes straight back via the GraphQL API. The panel follows
  your VS Code theme.
- **Multi-project switcher** — pick the active project from all of the owner's
  open projects; the choice is remembered.
- **Filter / search** — by title, `#number`, or `@assignee`.
- **New issue from code** — select text in any file, run *New Issue from
  Selection*; a draft issue is created in the project with the file, line range,
  and current branch in the body.
- **Open in browser** still available as a secondary action.
- GitHub sign-in via VS Code's built-in auth (`repo` + `project` scopes), or a
  `GH_TOKEN` / `GITHUB_TOKEN` env var for headless / CI.

## Configuration (Settings → "GitHub Projects Tree")

| Setting | Default | Meaning |
|---|---|---|
| `ghProjects.owner` | `TomMaSS` | user/org login that owns the project |
| `ghProjects.projectNumber` | `1` | default project number (the N in `/projects/N`) |
| `ghProjects.ownerType` | `user` | `user` or `org` |

The active project (set via the switcher) overrides `projectNumber` and is
remembered per machine.

## Run it (dev)

```bash
npm install
npm run compile
```

Open this folder in VS Code and press **F5**. In the second window, click the
**GH Projects** icon in the activity bar. On first load it asks you to sign in
to GitHub — approve the `project` scope.

## Tests

Integration tests run inside a real VS Code Extension Host against the live
project, using the **VS Code already installed on this machine** (no download):

```bash
GH_TOKEN="$(gh auth token)" npm test
```

They assert activation, command registration, live load, grouping invariants,
tree rendering, and the mutation payload builder, plus the board: data model,
webview logic, controller (fake API), provider races, webview render and a real
VS Code theme switch.

Opt-in live write test (creates a throwaway project on the token owner's
account, runs drafts / moves / field edits through the real write path,
verifies each against the server, then deletes the project):

```bash
GH_LIVE_WRITE=1 GH_TOKEN="$(gh auth token)" npm test
```

GitHub Projects reads lag writes (new drafts take 1–4 s to appear), so after
every write the board re-reads until the server shows the change before
publishing; stale reads never revert the optimistic UI.

## Package / install locally

```bash
npx @vscode/vsce package          # produces gh-projects-tree-<version>.vsix
code --install-extension gh-projects-tree-<version>.vsix
```

`docs/` (design mockups with real issue text) is excluded from both git and the
VSIX; check with `npx @vscode/vsce ls` before publishing.

## Roadmap

- Table and Roadmap layouts in the board tab.
- Column limits (not exposed by the GitHub API yet).
- Edit issue body / add comments from the panel.
- Convert a draft issue into a repo issue; set assignees from the panel.
- Saved views and per-field filters.

## License

MIT.

Icons: [Octicons](https://github.com/primer/octicons) by GitHub, MIT license,
bundled into `media/board/octicons.js` by `scripts/build-octicons.js`.
