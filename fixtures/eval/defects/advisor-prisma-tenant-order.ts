// advisor-prisma-tenant-order: the latest events of one tenant through the Prisma client, a tenant field then a sort.
export default async ({ prisma }) => {
	await prisma.event.findMany({ where: { tenantId: 42 }, orderBy: { createdAt: "desc" }, take: 20 });
};
