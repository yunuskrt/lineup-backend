import type { Prisma } from '@/generated/prisma/client.js';

// Stands in for what a deleted player typed
export const ERASED_TEXT = '-';

// Who still exists; none can be deleted until tx ends
export async function lockLiveUsers(
  tx: Prisma.TransactionClient,
  ids: readonly string[],
): Promise<Set<string>> {
  // Id order: two saves never lock in reverse
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM users WHERE id = ANY(${ids}::uuid[])
    ORDER BY id FOR KEY SHARE`;
  return new Set(rows.map((row) => row.id));
}
