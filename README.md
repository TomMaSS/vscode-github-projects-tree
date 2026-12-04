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

<br><br>

<a href="https://github.com/TomMaSS/vscode-github-projects-tree/releases/latest/download/projects-board-for-github.vsix"><img src="https://img.shields.io/badge/Download-latest%20version-2ea043?style=for-the-badge&logo=github" alt="Download the latest version"></a>

<sub>Then follow the <a href="#how-to-install">3 install steps</a> below. No technical skills needed.</sub>

</div>

---

## How to install

You need **VS Code** (free, [download here](https://code.visualstudio.com/download))
and a **GitHub account** with access to your team's project. Cursor and Windsurf
work the same way.

**1. Download the extension**

Click **[Download](https://github.com/TomMaSS/vscode-github-projects-tree/releases/latest/download/projects-board-for-github.vsix)**.
Your browser saves a file named `projects-board-for-github.vsix`, usually to the
*Downloads* folder.

**2. Drag it into VS Code**

1. Open VS Code.
2. Open the **Extensions** panel: click the icon with four squares on the left
   edge, or press <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>X</kbd>
   (<kbd>⌘</kbd>+<kbd>Shift</kbd>+<kbd>X</kbd> on a Mac).
3. Drag the downloaded file from *Downloads* into that panel and drop it.

If dragging does not work: in the Extensions panel click **`···`** at the top →
**Install from VSIX…** → pick the downloaded file.

When VS Code says the extension is installed, the **GH Projects** icon (three
columns) appears on the left edge.

**3. Sign in and open your board**

1. Click the **GH Projects** icon on the left edge, then **Sign in with GitHub**.
   VS Code asks for permission: click **Allow**, then **Continue** in the
   browser that opens, and return to VS Code.
2. Click **Choose project** and pick your project. The list shows your own
   projects and the projects of your organizations.
3. The board opens in a tab by itself.

That's it. VS Code remembers the project. Next time click the icon, or the big
**Open board** button in the panel.

**Updating:** download the file again from the same link and drag it in the
same way. Your project choice is kept.

**Something went wrong?**

| What you see | What to do |
|---|---|
| Your project is not in the list | Ask a project admin to give your GitHub account access to it. If the project belongs to an organization, the organization may need to approve the "Visual Studio Code" app: ask your GitHub admin. |
| "Sign in" keeps coming back | Close VS Code completely, open it again and sign in once more. |
| The file opens as text instead of installing | Use **Install from VSIX…** from step 2. |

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
| 🧭 **Sidebar** | Project switcher with a big **Open board** button and the project's views, **My tasks** (open items assigned to you, by status), and **All items** grouped by any field. |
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
git clone https://github.com/TomMaSS/vscode-github-projects-tree.git
cd vscode-github-projects-tree
npm install
npm run compile          # generates the Octicons bundle, then compiles the TypeScript
npx @vscode/vsce package # builds projects-board-for-github-<version>.vsix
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
- [x] Sidebar home: Open board button, My tasks, guided first run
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
