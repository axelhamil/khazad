// Orders of one user: user_id has no index, the advisor's winner is rendered on the userId field.
export default async ({ prisma }) => {
	await prisma.order.findMany({ where: { userId: 42 } });
};
