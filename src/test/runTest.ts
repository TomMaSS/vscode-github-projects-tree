import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';
import { runTests } from '@vscode/test-electron';

// Prefer the VS Code already installed on this machine; never download.
function installedVSCode(): string | undefined {
  const candidates = [
    '/Applications/Visual Studio Code.app/Contents/MacOS/Code',
    '/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code'
  ];
  return candidates.find(p => fs.existsSync(p));
}

async function main() {
  try {
    const extensionDevelopmentPath = path.resolve(__dirname, '../../');
    const extensionTestsPath = path.resolve(__dirname, './suite/index');
    // Fresh, short profile path per run: macOS limits IPC socket paths to 103
    // chars, which a profile inside a deep checkout easily exceeds.
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'vsct-'));
    try {
    await runTests({
      vscodeExecutablePath: installedVSCode(),
      extensionDevelopmentPath,
      extensionTestsPath,
      launchArgs: [
      '--disable-extensions',
      // Isolated profile: tests must not share globalState with the installed extension.
      `--user-data-dir=${path.join(profile, 'ud')}`,
      `--extensions-dir=${path.join(profile, 'ext')}`
    ],
      extensionTestsEnv: {
        GH_TOKEN: process.env.GH_TOKEN || process.env.GITHUB_TOKEN || '',
        // Opt-in: live write test creates and deletes a throwaway project.
        GH_LIVE_WRITE: process.env.GH_LIVE_WRITE || '',
        // Which live project the read-only tests use (see extension.test.ts).
        GH_TEST_OWNER: process.env.GH_TEST_OWNER || '',
        GH_TEST_OWNER_TYPE: process.env.GH_TEST_OWNER_TYPE || '',
        GH_TEST_PROJECT: process.env.GH_TEST_PROJECT || '',
        GH_TEST_PAGED_PROJECT: process.env.GH_TEST_PAGED_PROJECT || ''
      }
    });
    } finally {
      fs.rmSync(profile, { recursive: true, force: true });
    }
  } catch (err) {
    console.error('Failed to run tests:', err);
    process.exit(1);
  }
}

main();
