import { UsageError } from "@packages/kit/errors";

export type ConfigErrorCode =
	| "config_not_found"
	| "config_unreadable"
	| "config_invalid"
	| "config_unknown_key"
	| "config_url_not_local"
	| "config_env_missing"
	| "config_exists";

export class ConfigError extends UsageError {
	constructor(
		readonly code: ConfigErrorCode,
		message: string,
	) {
		super(`${code}: ${message}`);
	}
}
