/**
 * Runs `work`, then `close`, whatever happened. Contract: the error of `work` always wins, a failing
 * `close` after it is dropped; a failing `close` after a successful `work` is thrown, so a cleanup that
 * failed is never reported as a success.
 */
export async function closeAfter<T>(work: () => Promise<T>, close: () => Promise<void>): Promise<T> {
	let result: T;

	try {
		result = await work();
	} catch (error) {
		await close().catch(() => undefined);

		throw error;
	}

	await close();

	return result;
}
