// A loop of findUnique (the N+1 shape) and a created user, all rolled back by khazad.
export default async ({ prisma }) => {
	for (const id of [1, 2, 3, 4, 5]) await prisma.user.findUnique({ where: { id } });

	await prisma.$transaction(async (tx) => {
		await tx.user.create({
			data: { id: 900001, email: "rolled@back.test", name: "rolled back", createdAt: new Date() },
		});
	});
};
