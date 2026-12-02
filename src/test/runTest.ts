import * as path from 'path';
import * as fs from 'fs';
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
    await runTests({
      vscodeExecutablePath: installedVSCode(),
      extensionDevelopmentPath,
      extensionTestsPath,
      launchArgs: [
      '--disable-extensions',
      // Isolated profile: tests must not share globalState with the installed extension.
      `--user-data-dir=${path.join(extensionDevelopmentPath, '.vscode-test', 'user-data')}`,
      `--extensions-dir=${path.join(extensionDevelopmentPath, '.vscode-test', 'extensions')}`
    ],
      extensionTestsEnv: {
        GH_TOKEN: process.env.GH_TOKEN || process.env.GITHUB_TOKEN || '',
        // Opt-in: live write test creates and deletes a throwaway project.
        GH_LIVE_WRITE: process.env.GH_LIVE_WRITE || ''
      }
    });
  } catch (err) {
    console.error('Failed to run tests:', err);
    process.exit(1);
  }
}

main();
