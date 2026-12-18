// advisor-prisma-already-indexed: a user by email through the Prisma client, users_email_idx already serves it.
export default async ({ prisma }) => {
	await prisma.user.findFirst({ where: { email: "User4242@Example.com" } });
};
