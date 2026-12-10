/**
 * Cloudflare Worker environment bindings and secrets.
 */
export interface Env {
	/** Workers AI binding. */
	AI: Ai;

	/** Static assets binding. */
	ASSETS: { fetch: (request: Request) => Promise<Response> };

	/** GitHub personal access token stored as a Worker secret. */
	GITHUB_TOKEN: string;

	/** Cloudflare API token with Pages Read permission, stored as a Worker secret. */
	CLOUDFLARE_API_TOKEN?: string;

	/** Cloudflare account ID containing the Pages project. */
	CLOUDFLARE_ACCOUNT_ID?: string;
}

/** Represents a chat message. */
export interface ChatMessage {
	role: "system" | "user" | "assistant";
	content: string;
}
