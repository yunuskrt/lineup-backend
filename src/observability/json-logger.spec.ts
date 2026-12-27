import { jsonLogger } from '@/observability/json-logger.js';

describe('jsonLogger', () => {
  it('writes one JSON line, with the fields at the top', () => {
    const write = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    const logger = jsonLogger();

    logger.log('Request', { route: '/profile', status: 500 }, 'Http');
    logger.log('two\nlines', 'Http');

    const lines = write.mock.calls.map(([line]) => String(line));
    write.mockRestore();
    expect(lines).toHaveLength(2);
    expect(lines.every((line) => line.trim().split('\n').length === 1)).toBe(
      true,
    );
    // The searches in observability.md rely on these names
    expect(JSON.parse(lines[0])).toMatchObject({
      level: 'log',
      context: 'Http',
      message: 'Request',
      route: '/profile',
      status: 500,
    });
  });
});
