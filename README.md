# GitHub Projects Tree (VS Code extension)

Work your **GitHub Projects v2** board without leaving the editor. A native
tree view that groups items, shows field badges inline, and lets you read and
edit items in a side panel — no round-trip to the browser.

## Features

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
tree rendering, and the mutation payload builder.

## Package / install locally

```bash
npx @vscode/vsce package          # produces gh-projects-tree-0.2.0.vsix
code --install-extension gh-projects-tree-0.2.0.vsix
```

## Roadmap

- Webview **kanban** with drag-and-drop between columns.
- Edit issue body / add comments from the panel.
- Convert a draft issue into a repo issue; set assignees from the panel.
- Saved views and per-field filters.

## License

MIT.
