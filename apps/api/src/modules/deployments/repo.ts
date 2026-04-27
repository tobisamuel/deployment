import { eq, and, desc, lt } from "drizzle-orm";

import { db } from "../../shared/db/client.js";
import { deployments } from "../../shared/db/schema.js";
import type { InsertDeployment, SelectDeployment } from "../../shared/db/model.js";
import type { DeploymentStatus } from "../deployments/types.js";

export const create = async (data: InsertDeployment): Promise<SelectDeployment> => {
  const [row] = await db.insert(deployments).values(data).returning();
  if (!row) {
    throw new Error("insert returned no rows");
  }
  return row;
};

export const getById = (id: string): Promise<SelectDeployment | undefined> =>
  db.query.deployments.findFirst({ where: eq(deployments.id, id) });

export const list = (cursor?: string, limit = 20): Promise<SelectDeployment[]> => {
  if (cursor) {
    return db.query.deployments.findMany({
      limit,
      orderBy: desc(deployments.createdAt),
      where: lt(deployments.createdAt, new Date(cursor)),
    });
  }

  return db.query.deployments.findMany({
    limit,
    orderBy: desc(deployments.createdAt),
  });
};

export const update = async (
  id: string,
  currentStatus: DeploymentStatus,
  data: Partial<InsertDeployment>,
): Promise<SelectDeployment | undefined> => {
  const [row] = await db
    .update(deployments)
    .set(data)
    .where(and(eq(deployments.id, id), eq(deployments.status, currentStatus)))
    .returning();

  return row;
};

export const remove = async (id: string): Promise<void> => {
  await db.delete(deployments).where(eq(deployments.id, id));
};
