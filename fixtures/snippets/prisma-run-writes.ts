// An update and a delete filtered on a column without index, and a created row, all rolled back by khazad.
export default async ({ prisma }) => {
	await prisma.order.updateMany({ where: { userId: 3 }, data: { status: "late" } });
	await prisma.order.deleteMany({ where: { userId: 3 } });
	await prisma.user.create({ data: { id: 900001, email: "a@example.com", name: "a", createdAt: new Date(0) } });
};
