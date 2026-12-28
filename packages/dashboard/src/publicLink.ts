export function publicLink(
	base: string,
	key: string,
	format?: "HTML" | "Markdown",
) {
	const value = base.trim().replace(/^\/\//, "");
	const url = new URL(/^[a-z]+:\/\//i.test(value) ? value : `https://${value}`);
	const parts = key.split("/");
	if (
		!["http:", "https:"].includes(url.protocol) ||
		url.username ||
		url.password ||
		url.search ||
		url.hash ||
		parts.some((part) => part === "." || part === "..")
	)
		throw new Error("Unsupported public URL or path");
	url.pathname = `${url.pathname.replace(/\/+$/, "")}/${parts.map(encodeURIComponent).join("/")}`;
	const label = parts.at(-1) ?? "";
	if (format === "HTML") {
		const link = document.createElement("a");
		link.href = url.href;
		link.textContent = label;
		return link.outerHTML;
	}
	if (format === "Markdown")
		return `[${label.replace(/[\\`*_{}[\]()<>!&]/g, "\\$&").replace(/[\r\n]/g, " ")}](<${url.href}>)`;
	return url.href;
}
