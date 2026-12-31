import { execFile } from 'child_process';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

/**
 * Returns true only when Git reports that the path is ignored. A missing Git
 * executable, a directory outside a work tree, and other Git errors all mean
 * that no ignore warning can be produced.
 */
export const isPathGitIgnored = async (
  cwd: string,
  filePath: string
): Promise<boolean> => {
  try {
    await execFileAsync(
      'git',
      ['check-ignore', '-q', '--', filePath],
      { cwd }
    );
    return true;
  } catch {
    return false;
  }
};
