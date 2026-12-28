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
import { checkClaude } from '../browser/claude-cli.ts';
import { AppError, ok } from '../errors.ts';

export function browserRoutes(
  app: FastifyInstance,
  browser: BrowserManager,
  claudeBin: string,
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
    const page = await browser.open();
    // Not awaited: the window is open, and it shows any loading error itself.
    page
      .goto(policy.login_url, { waitUntil: 'commit' })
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
      claude: await checkClaude(claudeBin),
    }),
  );
}
