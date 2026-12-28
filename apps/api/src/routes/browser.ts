import {
  launchSchema,
  PORTAL_POLICY,
  type BrowserStatus,
} from '@jobpilot/shared';
import type { FastifyInstance } from 'fastify';
import {
  installCommand,
  isChromiumInstalled,
  type BrowserManager,
} from '../browser/browser-manager.ts';
import type { ClaudeCli } from '../browser/claude-cli.ts';
import { AppError, ok } from '../errors.ts';
import type { RunOrchestrator } from '../services/run-orchestrator.ts';

export function browserRoutes(
  app: FastifyInstance,
  browser: BrowserManager,
  claude: Pick<ClaudeCli, 'status'>,
  runs: RunOrchestrator,
  testPortal: string | undefined,
) {
  app.post('/browser/launch', async (request) => {
    const policy = PORTAL_POLICY[launchSchema.parse(request.body).portal];
    if (policy.automation !== 'enabled') {
      throw new AppError(
        400,
        'PORTAL_NOT_AUTOMATED',
        `${policy.name} is manual add only.`,
      );
    }
    // Opening the browser for the user also opens the write gate.
    if (runs.isAgentActing()) {
      throw new AppError(
        409,
        'RUN_ACTIVE',
        'The agent is using the browser. Stop the run first.',
      );
    }
    const page = await browser.open();
    // Not awaited: the window is open, and it shows any loading error itself.
    page
      // The test portal stands in for the real one, which is never opened then.
      .goto(testPortal ?? policy.login_url, { waitUntil: 'commit' })
      .catch((error: unknown) =>
        request.log.warn(error, 'Portal page did not load'),
      );
    return ok({ browser: browser.state() });
  });

  app.get('/browser/status', async () =>
    ok<BrowserStatus>({
      browser: browser.state(),
      chromium: {
        installed: isChromiumInstalled(),
        install_command: installCommand,
      },
      claude: await claude.status(),
      test_portal: testPortal !== undefined,
    }),
  );
}
