import { afterEach, expect, it, vi } from "vitest";
import { R2Explorer } from "../../src";

afterEach(() => vi.restoreAllMocks());

it("warns once when no authentication is configured", () => {
	const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
	R2Explorer({ basicAuth: { username: "a", password: "b" } });
	R2Explorer({ cfAccessTeamName: "team" });
	expect(warn).not.toHaveBeenCalled();
	R2Explorer({ readonly: false });
	R2Explorer({ readonly: false });
	expect(warn).toHaveBeenCalledTimes(1);
	expect(warn.mock.calls[0][0]).toContain("read and change");
});
