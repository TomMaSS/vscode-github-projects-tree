<div align="center">

<img src="media/icon.png" width="96" alt="">

# Projects Board for GitHub

**Your GitHub Projects v2 board, inside the editor.**
Drag cards, edit fields, read issues and add drafts without switching to the browser.

![VS Code](https://img.shields.io/badge/VS%20Code-1.85%2B-007ACC?logo=visualstudiocode&logoColor=white)
![GitHub Projects v2](https://img.shields.io/badge/GitHub-Projects%20v2-24292f?logo=github)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![License: MIT](https://img.shields.io/badge/license-MIT-green)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/board-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/images/board-light.png">
  <img src="docs/images/board-dark.png" alt="Board view in a VS Code editor tab: five status columns with issue cards, labels, estimates, linked pull requests and sub-issue progress">
</picture>

<sub>A demo project with sample data. The board follows your VS Code theme, light or dark.</sub>

</div>

---

## Why

The plan lives in GitHub Projects, and the work happens in the editor.
Switching between them dozens of times a day costs focus. This extension brings the
board into VS Code, and you can edit it there. Every change goes straight back to
GitHub through the GraphQL API, so the project on github.com stays the single
source of truth.

## Highlights

|  |  |
|---|---|
| 🗂 **Looks like GitHub** | Primer colors, Octicons, and the same cards, column headers and tabs. Light and dark follow the VS Code theme. |
| ✋ **Drag and drop** | Move cards between columns and swimlanes, or reorder inside a column. The column field, lane field and card position are saved to GitHub. |
| 🏊 **Swimlanes** | Board views grouped by a field (`Group by` on GitHub) show as collapsible lanes with counts and sums. |
| 🔎 **GitHub filter syntax** | `assignee:jon -status:done`, `no:size`, `is:draft`, `repo:api`, `priority:p0,p1`, free text. |
| 📝 **Item panel** | The issue body and comments, rendered as GitHub markdown, plus editors for single-select, number and date fields. |
| ➕ **Quick add** | `+ Add item` creates a draft issue right in the column and lane you clicked. |
| 🌲 **Sidebar tree** | A compact tree in the activity bar: group by any field, see field badges on each item, switch projects, filter. |
| ✂️ **Issue from code** | Select lines and run *New Issue from Selection*. A draft issue with the file, line range and branch is added to the project. |

## A closer look

<table>
<tr>
<td width="50%" valign="top">

**Swimlanes**

A board view grouped by Priority. Each lane shows its own count and
estimate total. Drag a card to another lane to change that field.

<img src="docs/images/swimlanes.png" alt="Board with P0, P1 and P2 swimlanes">

</td>
<td width="50%" valign="top">

**Item panel**

Click a card to read the issue and edit its fields without leaving
the board. Number and date fields have inline editors with a *Clear* button.

<img src="docs/images/item-panel.png" alt="Side panel with issue description, comment and field editors">

</td>
</tr>
<tr>
<td width="50%" valign="top">

**Filter**

The same query language as on GitHub. Column counts and sums update
as you type.

<img src="docs/images/filter.png" alt="Board filtered by assignee:jon -status:done in the light theme">

</td>
<td width="50%" valign="top">

**What a card shows**

- repository and `#number`, with an icon for open, closed, merged or not planned
- assignee avatars
- the fields visible in the view: single-select labels, numbers, dates
- linked pull requests
- sub-issue progress bar

Column headers show the item count and the total of every number field.

</td>
</tr>
</table>

## Install

**From a release (no build tools needed):**

1. Download `projects-board-for-github-<version>.vsix` from the
   [latest release](https://github.com/TomMaSS/vscode-github-projects-tree/releases/latest).
2. Drag the file into the VS Code window and confirm the install.
   (Or: Extensions view → `···` menu → **Install from VSIX…**)

Works the same in Cursor, Windsurf and VSCodium.

A Visual Studio Marketplace listing, with one-click install and automatic updates, is coming.

**From source:**

```bash
git clone https://github.com/TomMaSS/vscode-github-projects-tree.git
cd vscode-github-projects-tree
npm install
npx @vscode/vsce package            # compiles and builds projects-board-for-github-<version>.vsix
code --install-extension projects-board-for-github-*.vsix
```

## Getting started

No setup is needed.

1. Click the **GH Projects** icon in the activity bar. VS Code asks you to sign
   in to GitHub; approve the request.
2. Pick a project. The list shows your own projects and the projects of every
   organization you belong to.
3. Click the project icon in the view title bar, or run
   **GH Projects: Open Board**, to open the board.

## Configuration

| Setting | Default | Meaning |
|---|---|---|
| `ghProjects.owner` | *(empty)* | Limit the project list to one user or organization. Empty: your account and all your organizations. |
| `ghProjects.ownerType` | `user` | `user` or `org`, for `ghProjects.owner` |
| `ghProjects.projectNumber` | `0` | Project to open on first start: the `N` in `/projects/N`. `0`: pick from the list. |

The project you pick in the switcher is remembered.

**Authentication.** The extension uses VS Code's built-in GitHub sign-in with the
`repo`, `project` and `read:org` scopes (`read:org` lets it list the projects of
your organizations). If
`GH_TOKEN` or `GITHUB_TOKEN` is set, it uses that token instead, which is how
headless runs and tests sign in. The token goes only to `api.github.com`. The
extension sends no telemetry and makes no other network requests.

## Commands

| Command | What it does |
|---|---|
| **GH Projects: Open Board** | Open the active project as a board in an editor tab |
| **GH Projects: Switch Project** | Pick another open project of the owner |
| **GH Projects: Group By…** | Group the sidebar tree by Status, Priority, Size, Assignee… |
| **GH Projects: Filter / Search** | Filter the tree by title, `#number` or `@assignee` |
| **GH Projects: Change Field…** / **Set Status** | Edit an item's fields from the tree |
| **GH Projects: Open Details** | Open the item panel |
| **GH Projects: New Issue from Selection** | Create a draft issue from the selected code (editor context menu) |
| **GH Projects: Open in Browser** | Open the item on github.com |
| **GH Projects: Refresh** | Reload the project from GitHub |

## How changes are saved

The board shows your change at once and saves it in the background. It checks
what GitHub actually stored:

- **One change at a time.** Changes are queued and sent in order, so two quick
  edits to the same card never overwrite each other.
- **Waits for GitHub to catch up.** GitHub Projects returns a new draft only
  1–4 seconds after it was created. After each change the board reads the
  project again until GitHub returns that change. An early read that misses it
  is ignored, so your card does not disappear.
- **Clear reports when part of a change fails.** One move can take several API
  calls: column, lane, position. If one fails, the board tells you exactly
  what was saved and reloads from GitHub. It does not claim to undo saved
  steps, and it never creates the same draft twice.
- **Locked-down webview.** The board runs under a Content Security Policy that
  allows only its own bundled scripts, with no inline styles and no code from
  other sites.

## Development

```bash
npm install
npm run compile          # generates the Octicons bundle, then compiles the TypeScript
```

Open the folder in VS Code and press **F5** to start an Extension Development Host.

### Tests

Tests run inside a real VS Code Extension Host. They use the VS Code already
installed on the machine, with a separate test profile:

```bash
GH_TOKEN="$(gh auth token)" npm test
```

The live read-only tests use the token owner's project #1. Set `GH_TEST_PROJECT`
(and `GH_TEST_OWNER` / `GH_TEST_OWNER_TYPE=org`) to use another one, and
`GH_TEST_PAGED_PROJECT` to a project with more than 100 items to check pagination.

The tests cover the data model, the filter and drop logic, the save logic
(against a fake API), loads that overlap, board rendering, a real theme switch,
and a read-only check against a real project.

The live write test runs only when `GH_LIVE_WRITE=1` is set. It creates a
temporary project on the token owner's account and makes drafts, moves and
field edits through the same code the board uses. It checks every step against
GitHub, then deletes the project:

```bash
GH_LIVE_WRITE=1 GH_TOKEN="$(gh auth token)" npm test
```

### Project layout

```
src/
  extension.ts        activation, commands, sidebar tree, project loading
  github.ts           GraphQL queries and mutations
  model.ts            raw API → BoardModel (pure)
  boardController.ts  validation, write queue, retries (no vscode import)
  boardPanel.ts       webview panel and HTML shell
media/board/
  board.js / .css     board UI
  logic.js            filter, grouping, drop position (shared with tests)
  octicons.js         generated from @primer/octicons
```

## Roadmap

- [x] Sidebar tree with grouping, badges and project switcher
- [x] Board view with drag and drop, swimlanes, filter and item panel
- [ ] Table and Roadmap layouts (for now these tabs open the view on GitHub)
- [ ] Edit the issue body and post comments from the panel
- [ ] Set assignees; convert a draft into a repository issue
- [x] Release builds with a ready-to-install VSIX
- [ ] Publish to the VS Code Marketplace and Open VSX

## Contributing

Issues and pull requests are welcome. Please run `npm test` before opening a pull request,
and keep screenshots and test data free of real project data.

## License

[MIT](LICENSE).

Icons: [Octicons](https://github.com/primer/octicons) by GitHub, MIT license.
This project is not affiliated with or endorsed by GitHub.
