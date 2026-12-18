// The newest orders of one user since a date: one findMany, the SQL the Prisma client sends.
export default async ({ prisma }) => {
	await prisma.order.findMany({
		where: { userId: 3, createdAt: { gte: new Date("2026-01-01T00:00:00Z") } },
		orderBy: { createdAt: "desc" },
		take: 2,
	});
};
