import { prisma } from "@/lib/db";

/** The migrations applied to this database, in order; null when they cannot be read. */
export async function appliedMigrations(): Promise<string[] | null> {
  try {
    const rows = await prisma.$queryRaw<{ migration_name: string }[]>`
      SELECT migration_name FROM "_prisma_migrations"
      WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL
      ORDER BY migration_name`;
    return rows.map((r) => r.migration_name);
  } catch {
    return null;
  }
}
