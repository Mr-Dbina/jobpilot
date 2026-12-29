import { expect, test } from 'vitest';
import {
  cliArguments,
  isolationProblem,
  readAnswer,
  runProgram,
} from './claude-cli.ts';

const init = {
  type: 'system',
  subtype: 'init',
  tools: ['StructuredOutput'],
  mcp_servers: [] as unknown[],
};
const result = {
  type: 'result',
  subtype: 'success',
  is_error: false,
  structured_output: { step: { action: 'finish', reason: '' } },
};
const lines = (...events: object[]) =>
  events.map((event) => JSON.stringify(event)).join('\n');

test('the CLI gets no tools, no MCP servers and no customizations', () => {
  const args = cliArguments('sonnet');
  expect(args[args.indexOf('--tools') + 1]).toBe('');
  expect(args).toEqual(
    expect.arrayContaining(['--strict-mcp-config', '--safe-mode']),
  );
});

test('a cover note call is isolated in the same way', () => {
  const args = cliArguments('sonnet', 'kit');
  expect(args[args.indexOf('--tools') + 1]).toBe('');
  expect(args).toEqual(
    expect.arrayContaining(['--strict-mcp-config', '--safe-mode']),
  );
  expect(args[args.indexOf('--json-schema') + 1]).toContain('cover_note');
});

test('reads the answer of an isolated call', () => {
  expect(readAnswer(lines(init, result))).toEqual(result.structured_output);
});

test.each([
  ['a tool', [{ ...init, tools: ['StructuredOutput', 'Bash'] }]],
  ['an MCP server', [{ ...init, mcp_servers: [{ name: 'x' }] }]],
  ['a hook', [{ type: 'system', subtype: 'hook_started' }, init]],
  ['no tool report', [{ type: 'system', subtype: 'init' }]],
])('fails closed on %s', (_name, events) => {
  expect(isolationProblem(events)).toBeTruthy();
  expect(() => readAnswer(lines(...events, result))).toThrow(
    expect.objectContaining({ code: 'CLAUDE_NOT_ISOLATED' }),
  );
});

test.each([
  ['nothing', '', 'CLAUDE_FAILED'],
  ['broken output', '{"type":', 'CLAUDE_INVALID_JSON'],
  [
    'an answer that never matched the schema',
    lines(init, {
      type: 'result',
      subtype: 'error_max_structured_output_retries',
      is_error: true,
    }),
    'CLAUDE_INVALID_JSON',
  ],
  [
    'a usage limit',
    lines(init, { type: 'result', is_error: true, result: 'Limit reached' }),
    'CLAUDE_FAILED',
  ],
])('reports %s', (_name, output, code) => {
  expect(() => readAnswer(output)).toThrow(expect.objectContaining({ code }));
});

test('passes empty arguments and stdin to the program, with no shell', async () => {
  const script =
    "process.stdin.on('data', (d) => console.log(JSON.stringify([process.argv.slice(1), String(d)])))";
  const output = await runProgram(
    process.execPath,
    ['-e', script, '--', '', '"a b" & c'],
    'page text',
  );
  expect(JSON.parse(output)).toEqual([['', '"a b" & c'], 'page text']);
});

test('a stop ends the program at once', async () => {
  const stop = new AbortController();
  const startedAt = Date.now();
  const call = runProgram(
    process.execPath,
    ['-e', 'setTimeout(() => {}, 30_000)'],
    '',
    stop.signal,
  );
  setTimeout(() => stop.abort(), 200);
  await expect(call).rejects.toThrow('aborted');
  expect(Date.now() - startedAt).toBeLessThan(5000);
});
