import { z } from 'zod';
import { contractRegistry } from '@/contract/registry.js';

// The process answers; says nothing of the database
export const healthSchema = z
  .object({ status: z.literal('ok') })
  .register(contractRegistry, { id: 'Health' });
export type Health = z.infer<typeof healthSchema>;
