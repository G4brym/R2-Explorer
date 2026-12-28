import { env, createExecutionContext } from "cloudflare:test";
import { it, expect } from "vitest";
import { createTestApp, createTestRequest } from "./setup";
const bucket = "MY_TEST_BUCKET_1";
const app = createTestApp({
	basicAuth: ["owner", "writer", "reader"].map((username) => ({
		username,
		password: "test",
	})),
	permissions: [
		{ bucket, user: "owner", role: "admin" },
		{ bucket, user: "writer", role: "editor", prefix: "group/" },
		{ bucket, user: "reader", role: "reader" },
		{ bucket, public: true, role: "reader", prefix: "open/" },
	],
});
function call(user: string, path: string, body?: unknown) {
	return app.fetch(
		createTestRequest(
			`/api/buckets/${bucket}${path}`,
			body ? "POST" : "GET",
			body,
			user ? { Authorization: `Basic ${btoa(`${user}:test`)}` } : {},
		),
		env,
		createExecutionContext(),
	);
}
it("limits listings, search and direct object reads", async () => {
	for (const name of [
		"open/a",
		"private",
		"group/a",
		".r2-explorer/trash/hidden",
	])
		await env.MY_TEST_BUCKET_1.put(name, "test");
	for (const path of ["", "/search/files?recursive=true"]) {
		const result = await (await call("", path)).json<{
			objects: { key: string }[];
		}>();
		expect(result.objects.map((o) => o.key)).toEqual(["open/a"]);
	}
	expect((await call("", `/${btoa("private")}`)).status).toBe(403);
	expect(
		(await call("reader", `/${btoa(".r2-explorer/trash/hidden")}/head`)).status,
	).toBe(403);
	expect((await call("writer", "/shares")).status).toBe(403);
	expect((await call("owner", "/shares")).status).toBe(200);
});
it("enforces both transfer endpoints and every multipart stage", async () => {
	const key = btoa("private");
	const home = btoa("group/a");
	expect((await call("", "/delete", { key: home })).status).toBe(401);
	expect((await call("reader", "/delete", { key })).status).toBe(403);
	expect((await call("writer", "/folder", { key: home })).status).toBe(200);
	expect(
		(await call("writer", "/copy", { sourceKey: key, destinationKey: home }))
			.status,
	).toBe(403);
	expect(
		(await call("writer", "/move", { oldKey: home, newKey: key })).status,
	).toBe(403);
	expect(
		(await call("writer", `/multipart/create?key=${key}`, {})).status,
	).toBe(403);
	for (const action of ["abort", "complete"])
		expect(
			(
				await call("writer", `/multipart/${action}`, {
					key,
					uploadId: "id",
					...(action === "complete" ? { parts: [] } : {}),
				})
			).status,
		).toBe(403);
	expect((await call("writer", `/${home}/share`, {})).status).toBe(403);
});
it("requires an application audience for Access grants", () => {
	expect(() =>
		createTestApp({ cfAccessTeamName: "example", permissions: [] }),
	).toThrow("cfAccessAudience");
});
