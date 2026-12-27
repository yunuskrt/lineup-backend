import { ConsoleLogger } from '@nestjs/common';

// One JSON object per line, its fields at the top level
export function jsonLogger(): ConsoleLogger {
  return new ConsoleLogger({ json: true, flattenParams: true });
}
