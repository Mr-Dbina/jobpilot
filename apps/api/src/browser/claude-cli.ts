import { execFile } from 'node:child_process';
import { tmpdir } from 'node:os';
import { promisify } from 'node:util';
import type { ClaudeStatus } from '@jobpilot/shared';

/** Reads the version only: no model call, and no isolation check yet. */
export async function checkClaude(bin: string): Promise<ClaudeStatus> {
  const result = (
    status: ClaudeStatus['status'],
    version: string | null,
    message: string | null,
  ): ClaudeStatus => ({ status, version, message, isolation: 'not_checked' });

  try {
    const { stdout } = await promisify(execFile)(bin, ['--version'], {
      cwd: tmpdir(),
      timeout: 5000,
      windowsHide: true,
    });
    const version = /^(\d+\.\d+\.\d+) \(Claude Code\)/.exec(stdout)?.[1];
    if (version) return result('ok', version, null);
    return result('failed', null, 'CLAUDE_CLI_BIN is not the Claude Code CLI.');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return result(
        'missing',
        null,
        'Claude Code CLI not found. Install it, or set CLAUDE_CLI_BIN to the full path of claude.exe.',
      );
    }
    return result('failed', null, 'Claude Code CLI did not run.');
  }
}
