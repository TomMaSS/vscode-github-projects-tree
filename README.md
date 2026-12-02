# GitHub Projects Tree (VS Code extension)

Native TreeView for a GitHub Projects v2 board. Items grouped by **Status**,
with inline actions to change status and open the item in the browser.

MVP — targets one project at a time (configurable).

## Features

- Activity-bar view **GH Projects** -> **Issue Tracker**.
- Items grouped under their Status column (Backlog, Ready, In progress, ...),
  plus a `No Status` bucket. Each column shows a count.
- Icons per item type: issue / closed issue / pull request / draft.
- Inline **Set Status** (quick-pick) -> writes back via GraphQL mutation.
- Inline **Open in Browser**; click a row to open it too.
- **Refresh** button in the view title.
- GitHub sign-in via VS Code's built-in auth (scopes `repo`, `project`).

## Configuration (Settings -> "GitHub Projects Tree")

| Setting | Default | Meaning |
|---|---|---|
| `ghProjects.owner` | `TomMaSS` | user/org login that owns the project |
| `ghProjects.projectNumber` | `1` | the N in `/projects/N` |
| `ghProjects.ownerType` | `user` | `user` or `org` |

Default points at https://github.com/users/TomMaSS/projects/1 (project "Homelab").

## Run it (dev)

```bash
npm install
npm run compile
```

Then open this folder in VS Code and press **F5** (Run Extension).
A second VS Code window opens; click the **GH Projects** icon in the activity bar.
On first load it asks to sign in to GitHub — approve the `project` scope.

## Package / install locally

```bash
npm install -g @vscode/vsce
vsce package            # produces gh-projects-tree-0.0.1.vsix
code --install-extension gh-projects-tree-0.0.1.vsix
```

## Roadmap (phase 2)

- Webview kanban with drag-and-drop between columns.
- Priority / assignee display and filters.
- Multiple projects at once.
- Create / archive items from the tree.
