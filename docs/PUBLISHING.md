# Publishing

Releases are built by [`.github/workflows/release.yml`](../.github/workflows/release.yml).
Push a tag that matches `version` in `package.json`:

```bash
git tag v0.4.1 && git push origin v0.4.1
```

The workflow always builds the VSIX and creates a GitHub release with it.
Publishing to the stores is opt-in and uses OIDC Trusted Publishing, so no
store token is stored in the repository.

## Visual Studio Marketplace (one-time setup)

1. **Create the publisher.** Sign in at <https://marketplace.visualstudio.com/manage>
   with a Microsoft account and click **Create publisher**.
   - **ID** must be `tommass` (the `publisher` field in `package.json`).
     It cannot be changed later.
   - **Name** is the display name, for example `TomMaSS`.
2. **Add a Trusted Publishing policy.** Open the publisher → **Trusted Publishing** → **Create**:
   - Repository owner: `TomMaSS`
   - Repository: `vscode-github-projects-tree`
   - Workflow file: `release.yml`
   - Environment: `marketplace`
3. **Enable the job.** In the GitHub repository settings:
   - **Environments** → **New environment** → `marketplace`.
   - **Secrets and variables → Actions → Variables** → new repository variable
     `VSCE_PUBLISH` = `true`.
4. **Publish.** Re-run the latest release workflow, or push the next tag.

Notes:
- The workflow uses `@vscode/vsce@^4.1.0`; `--oidc` does not work in older versions.
- A Trusted Publishing policy covers every extension of the publisher.

## Open VSX (Cursor, VSCodium, Windsurf)

Trusted Publishing on Open VSX works only after the extension has one
published version, so the first upload needs a token once.

1. Create an account at <https://accounts.eclipse.org> with the same GitHub
   username, then sign in at <https://open-vsx.org> with GitHub.
2. In open-vsx.org settings, link the Eclipse account and sign the
   **Publisher Agreement**.
3. Create an access token in open-vsx.org settings, then run once:

   ```bash
   npx ovsx create-namespace tommass -p <token>
   npx ovsx publish projects-board-for-github-<version>.vsix -p <token>
   ```

   Delete the token afterwards.
4. In open-vsx.org settings → **Trusted Publishers**, add owner `TomMaSS`,
   repository `vscode-github-projects-tree`, workflow `release.yml`,
   environment `open-vsx`.
5. In the GitHub repository: create the environment `open-vsx` and the
   repository variable `OVSX_PUBLISH` = `true`.
