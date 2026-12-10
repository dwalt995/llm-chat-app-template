
async function handleEditorPreview(
	request: Request,
	env: PagesEnv,
): Promise<Response> {
	try {
		const url = new URL(request.url);
		const branch = url.searchParams.get("branch") || "";
		const commitSha = url.searchParams.get("commitSha") || "";

		if (!BRANCH_PATTERN.test(branch)) {
			return jsonResponse({ error: "Invalid editing branch." }, 400);
		}

		if (!/^[0-9a-f]{40}$/i.test(commitSha)) {
			return jsonResponse({ error: "Invalid commit SHA." }, 400);
		}

		if (!env.CLOUDFLARE_API_TOKEN || !env.CLOUDFLARE_ACCOUNT_ID) {
			return jsonResponse({
				status: "CONFIGURATION_REQUIRED",
				error: "Cloudflare API credentials are missing.",
			}, 503);
		}

		const baseUrl =
			`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(env.CLOUDFLARE_ACCOUNT_ID)}`;

		const headers = {
			Authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}`,
			Accept: "application/json",
		};

		// 1. Find the actual Cloudflare Worker tag.
		const workersResponse = await fetch(
			`${baseUrl}/workers/scripts?per_page=100`,
			{ headers },
		);

		if (!workersResponse.ok) {
			const detail = await workersResponse.text();
			console.error("Worker lookup failed:", workersResponse.status, detail);

			return jsonResponse({
				status: "CLOUDFLARE_API_ERROR",
				error: `Could not retrieve Workers. Cloudflare returned HTTP ${workersResponse.status}. Check API token permissions.`,
			}, 502);
		}

		const workersPayload: any = await workersResponse.json();

		const worker = workersPayload.result?.find(
			(item: any) => item.id === "dthrobbing-bar-905",
		);

		if (!workersPayload.success || !worker?.tag) {
			return jsonResponse({
				status: "WORKER_NOT_FOUND",
				error: "Could not find the dthrobbing-bar-905 Worker or its tag.",
			}, 502);
		}

		const workerTag = worker.tag;

		// 2. Find the preview tracking this exact GitHub branch.
		const previewsResponse = await fetch(
			`${baseUrl}/builds/workers/${encodeURIComponent(workerTag)}/previews?per_page=100`,
			{ headers },
		);

		if (!previewsResponse.ok) {
			const detail = await previewsResponse.text();
			console.error("Preview lookup failed:", previewsResponse.status, detail);

			return jsonResponse({
				status: "CLOUDFLARE_API_ERROR",
				error: `Could not retrieve Worker previews. Cloudflare returned HTTP ${previewsResponse.status}.`,
			}, 502);
		}

		const previewsPayload: any = await previewsResponse.json();

		if (!previewsPayload.success || !Array.isArray(previewsPayload.result)) {
			return jsonResponse({
				status: "PREVIEW_LOOKUP_ERROR",
				error: "Cloudflare returned an invalid preview list.",
			}, 502);
		}

		const preview = previewsPayload.result.find(
			(item: any) => item.branch === branch,
		);

		if (!preview) {
			return jsonResponse({
				status: "PENDING",
				branch,
				commitSha,
				message: "Cloudflare has not created a preview for this branch yet.",
			});
		}

		// 3. Find the build for the exact commit.
		const buildsResponse = await fetch(
			`${baseUrl}/builds/workers/${encodeURIComponent(workerTag)}/previews/${encodeURIComponent(preview.preview_id)}/builds?per_page=100`,
			{ headers },
		);

		if (!buildsResponse.ok) {
			const detail = await buildsResponse.text();
			console.error("Build lookup failed:", buildsResponse.status, detail);

			return jsonResponse({
				status: "CLOUDFLARE_API_ERROR",
				error: `Could not retrieve preview builds. Cloudflare returned HTTP ${buildsResponse.status}.`,
			}, 502);
		}

		const buildsPayload: any = await buildsResponse.json();

		if (!buildsPayload.success || !Array.isArray(buildsPayload.result)) {
			return jsonResponse({
				status: "BUILD_LOOKUP_ERROR",
				error: "Cloudflare returned an invalid build list.",
			}, 502);
		}

		const build = buildsPayload.result.find((item: any) =>
			item.build_trigger_metadata?.branch === branch &&
			String(item.build_trigger_metadata?.commit_hash || "").toLowerCase() === commitSha.toLowerCase()
		);

		if (!build) {
			return jsonResponse({
				status: "PENDING",
				branch,
				commitSha,
				message: "Cloudflare has not started a build for this commit yet.",
			});
		}

		if (
			["fail", "skipped", "cancelled", "terminated"].includes(
				build.build_outcome,
			)
		) {
			return jsonResponse({
				status: "FAILED",
				branch,
				commitSha,
				buildOutcome: build.build_outcome,
				message: "Cloudflare's preview build did not complete successfully.",
			});
		}

		// 4. Retrieve the individual build to obtain its preview URL.
		const buildResponse = await fetch(
			`${baseUrl}/builds/builds/${encodeURIComponent(build.build_uuid)}`,
			{ headers },
		);

		if (!buildResponse.ok) {
			const detail = await buildResponse.text();
			console.error("Build details lookup failed:", buildResponse.status, detail);

			return jsonResponse({
				status: "CLOUDFLARE_API_ERROR",
				error: `Could not retrieve build details. Cloudflare returned HTTP ${buildResponse.status}.`,
			}, 502);
		}

		const buildPayload: any = await buildResponse.json();
		const completedBuild = buildPayload.result;

		if (!buildPayload.success || !completedBuild) {
			return jsonResponse({
				status: "BUILD_LOOKUP_ERROR",
				error: "Cloudflare did not return the requested build details.",
			}, 502);
		}

		if (
			completedBuild.build_trigger_metadata?.branch !== branch ||
			String(completedBuild.build_trigger_metadata?.commit_hash || "").toLowerCase() !== commitSha.toLowerCase()
		) {
			return jsonResponse({
				status: "BUILD_MISMATCH",
				error: "The returned build does not match the requested commit.",
			}, 502);
		}

		if (
			completedBuild.build_outcome === "success" &&
			typeof completedBuild.preview_url === "string" &&
			completedBuild.preview_url.startsWith("https://")
		) {
			return jsonResponse({
				status: "READY",
				branch,
				commitSha,
				url: completedBuild.preview_url,
				buildUuid: completedBuild.build_uuid,
				message: "The website preview is ready.",
			});
		}

		return jsonResponse({
			status: "BUILDING",
			branch,
			commitSha,
			buildStatus: completedBuild.status || "unknown",
			buildOutcome: completedBuild.build_outcome || null,
			message: "Cloudflare is still preparing the website preview.",
		});
	} catch (error) {
		console.error("Worker preview lookup failed:", error);

		return jsonResponse({
			status: "PREVIEW_LOOKUP_ERROR",
			error: "An unexpected error occurred while checking the website preview.",
		}, 500);
	}
}
