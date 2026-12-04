# Changelog

## 0.5.1

First version on the Visual Studio Marketplace.

- The extension no longer reads `GH_TOKEN` / `GITHUB_TOKEN` from the environment.
  VS Code's GitHub sign-in is the only source of the token.
- Release pipeline hardened: actions pinned to commit SHAs, publishing tools
  pinned to exact versions, publish jobs limited to release tags.

## 0.5.0

The board is now the main screen; the sidebar leads to it.

- The sidebar has three sections:
  - **Project**: project switcher, a big **Open board** button and the
    project's views (board views open in the board tab, others on GitHub).
  - **My tasks**: open items assigned to you, grouped by status.
  - **All items**: the full project tree, groups collapsed by default.
- First run is guided: sign in with GitHub, choose a project, and the board
  opens by itself.
- The board also opens by itself the first time you open the sidebar in a
  window, and after you switch projects.
- The status bar shows the current project; click it to open the board.

## 0.4.0

First public release.

- New name: **Projects Board for GitHub** (extension id `tommass.projects-board-for-github`).
- No setup on first start: the extension uses your GitHub account and asks you
  to pick a project. The list shows your projects and the projects of every
  organization you belong to.
- `ghProjects.owner` is now optional. Set it only to limit the list to one owner.
- The sign-in asks for `read:org` as well, so private organization memberships
  appear in the list.
- New icon.
- Release builds attach a ready-to-install `.vsix`.

## 0.3.1

- The board waits until GitHub returns a change before showing reloaded data.
  New drafts appear 1–4 s after creation; earlier reads no longer make the new
  card disappear.

## 0.3.0

- GitHub-style board in an editor tab: columns, swimlanes, drag and drop,
  filter, item panel, field editors, quick add.

## 0.2.x

- Sidebar tree: grouping by any field, inline badges, project switcher, detail
  panel, new issue from selection.
