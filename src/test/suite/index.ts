import * as path from 'path';
import Mocha from 'mocha';
import { glob } from 'glob';
import { setTestToken } from '../../github';

export async function run(): Promise<void> {
  // Live tests authenticate with the token runTest.ts passes in; the extension never reads it itself.
  setTestToken(process.env.GH_TOKEN);
  const mocha = new Mocha({ ui: 'tdd', color: true, timeout: 60000 });
  const testsRoot = path.resolve(__dirname, '.');
  const files = await glob('**/*.test.js', { cwd: testsRoot });
  files.forEach(f => mocha.addFile(path.resolve(testsRoot, f)));
  await new Promise<void>((resolve, reject) => {
    mocha.run(failures => {
      if (failures > 0) {
        reject(new Error(`${failures} tests failed.`));
      } else {
        resolve();
      }
    });
  });
}
