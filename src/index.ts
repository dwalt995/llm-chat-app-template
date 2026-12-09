
/**
 * LLM Chat Application Template
 *
 * Chat application using Cloudflare Workers AI,
 * with restricted read-only access to the Walter & Co website repository.
 */

import { Env, ChatMessage } from "./types";

const MODEL_ID = "@cf/google/gemma-4-26b-a4b-it";

const SYSTEM_PROMPT =
	"You are a helpful, friendly assistant. Provide concise and accurate responses.";

const GITHUB_OWNER = "dwalt995";
const GITHUB_REPO = "walter-and-co-website";

export default {
	async fetch(
		request: Request,
		env: Env,
		ctx: ExecutionContext,
	): Promise<Response> {
		const url = new URL(request.url);

		// Handle static assets
		if (url.pathname === "/" || !url.pathname.startsWith("/api/")) {
			return env.ASSETS.fetch(request);
		}

		// Temporary GitHub connection diagnostic
		if (url.pathname === "/api/github/status") {
			if (request.method !== "GET") {
				return new Response("Method not allowed", { status: 405 });
			}

			if (!env.GITHUB_TOKEN) {
				return jsonResponse({
					status: "TOKEN_MISSING",
					message: "The Worker cannot see GITHUB_TOKEN.",
				});
			}

			try {
				const response = await fetch(
					`https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}`,
					{
						headers: {
							Authorization: `Bearer ${env.GITHUB_TOKEN}`,
							Accept: "application/vnd.github+json",
							"X-GitHub-Api-Version": "2022-11-28",
							"User-Agent": "Walter-Co-Website-Agent",
						},
					},
				);

				if (response.ok) {
					return jsonResponse({
						status: "GITHUB_CONNECTED",
						repository: `${GITHUB_OWNER}/${GITHUB_REPO}`,
						message: "GitHub authentication and repository access are working.",
					});
				}

				return jsonResponse({
					status: "GITHUB_AUTH_FAILED",
					githubStatus: response.status,
					message:
						response.status === 401
							? "GitHub rejected the token."
							: response.status === 403
								? "GitHub denied access. Check token permissions."
								: response.status === 404
									? "Repository not found or token cannot access it."
									: "GitHub returned an unexpected response.",
				});
			} catch (error) {
				console.error("GitHub diagnostic failed:", error);

				return jsonResponse(
					{
						status: "CONNECTION_ERROR",
						message: "The Worker could not connect to GitHub.",
					},
					502,
				);
			}
		}

		// GitHub read-only API
		if (url.pathname === "/api/github/files") {
			if (request.method !== "GET") {
				return new Response("Method not allowed", { status: 405 });
			}

			return handleGitHubRequest(request, env);
		}

		// Chat API
		if (url.pathname === "/api/chat") {
			if (request.method === "POST") {
				return handleChatRequest(request, env);
			}

			return new Response("Method not allowed", { status: 405 });
		}

		return new Response("Not found", { status: 404 });
	},
} satisfies ExportedHandler<Env>;

/**
 * Retrieve files from the fixed Walter & Co GitHub repository.
 */
async function handleGitHubRequest(
	request: Request,
	env: Env,
): Promise<Response> {
	try {
		if (!env.GITHUB_TOKEN) {
			return jsonResponse(
				{ error: "GitHub access is not configured." },
				500,
			);
		}

		const url = new URL(request.url);
		const path = url.searchParams.get("path") || "";

		if (
			path.startsWith("/") ||
			path.includes("\\") ||
			path.split("/").some((part) => part === ".." || part === ".")
		) {
			return jsonResponse({ error: "Invalid file path." }, 400);
		}

		const encodedPath = path
			.split("/")
			.filter(Boolean)
			.map(encodeURIComponent)
			.join("/");

		const githubUrl =
			`https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/contents/${encodedPath}`;

		const response = await fetch(githubUrl, {
			headers: {
				Authorization: `Bearer ${env.GITHUB_TOKEN}`,
				Accept: "application/vnd.github+json",
				"X-GitHub-Api-Version": "2022-11-28",
				"User-Agent": "Walter-Co-Website-Agent",
			},
		});

		if (!response.ok) {
			console.error("GitHub API returned status:", response.status);

			return jsonResponse(
				{ error: "Unable to retrieve repository contents." },
				response.status === 404 ? 404 : 502,
			);
		}

		const data: any = await response.json();

		if (Array.isArray(data)) {
			const files = data.map((item: any) => ({
				name: item.name,
				path: item.path,
				type: item.type,
				size: item.size,
			}));

			return jsonResponse({ type: "directory", files });
		}

		if (data.type === "file" && typeof data.content === "string") {
			const binary = Uint8Array.from(
				atob(data.content.replace(/\s/g, "")),
				(char) => char.charCodeAt(0),
			);

			const content = new TextDecoder().decode(binary);

			return jsonResponse({
				type: "file",
				name: data.name,
				path: data.path,
				size: data.size,
				sha: data.sha,
				content,
			});
		}

		return jsonResponse(
			{ error: "Unsupported repository item." },
			400,
		);
	} catch (error) {
		console.error("GitHub request failed:", error);

		return jsonResponse(
			{ error: "Failed to retrieve repository contents." },
			500,
		);
	}
}

/**
 * Handles chat API requests
 */
async function handleChatRequest(
	request: Request,
	env: Env,
): Promise<Response> {
	try {
		const { messages = [] } = (await request.json()) as {
			messages: ChatMessage[];
		};

		if (!messages.some((msg) => msg.role === "system")) {
			messages.unshift({
				role: "system",
				content: SYSTEM_PROMPT,
			});
		}

		const inputs = {
			messages,
			max_tokens: 1024,
			stream: true,
		} satisfies AiTextGenerationInput & { stream: true };

		const stream = await env.AI.run<typeof MODEL_ID>(MODEL_ID, inputs);

		return new Response(stream, {
			headers: {
				"content-type": "text/event-stream; charset=utf-8",
				"cache-control": "no-cache",
				connection: "keep-alive",
			},
		});
	} catch (error) {
		console.error("Error processing chat request:", error);

		return jsonResponse(
			{ error: "Failed to process request." },
			500,
		);
	}
}

function jsonResponse(data: unknown, status = 200): Response {
	return new Response(JSON.stringify(data), {
		status,
		headers: {
			"content-type": "application/json; charset=utf-8",
			"cache-control": "no-store",
		},
	});
}
