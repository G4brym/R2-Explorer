import DOMPurify from "dompurify";
import { marked } from "marked";

/** HTML of a note. Images inside the bucket get `data-src`, to load them later. */
export function renderNote(text: string) {
	const clean = DOMPurify.sanitize(
		marked.parse(text, { async: false, gfm: true, breaks: true }),
		{
			USE_PROFILES: { html: true },
			FORBID_TAGS: ["style", "form", "button", "textarea", "select"],
			FORBID_ATTR: ["style", "class"],
			SANITIZE_NAMED_PROPS: true,
			RETURN_DOM: true,
		},
	) as HTMLElement;
	for (const image of clean.querySelectorAll("img")) {
		const src = image.getAttribute("src") ?? "";
		image.removeAttribute("srcset");
		if (/^(https?:|data:image\/)/i.test(src)) continue;
		image.removeAttribute("src");
		image.setAttribute("data-src", src);
	}
	for (const link of clean.querySelectorAll("a")) {
		const href = link.getAttribute("href") ?? "";
		if (href && !/^([a-z][a-z\d+.-]*:|\/\/|#)/i.test(href)) {
			link.setAttribute("data-path", href.replace(/[?#].*$/, ""));
			continue;
		}
		link.setAttribute("target", "_blank");
		link.setAttribute("rel", "noopener noreferrer");
	}
	for (const input of clean.querySelectorAll("input")) {
		if (input.type === "checkbox") input.setAttribute("disabled", "");
		else input.remove();
	}
	return clean.innerHTML;
}

export const isNotePath = (key: string) => /[^/]\.md$/i.test(key);

/** Bucket key of a path written in a note, null when it leaves the bucket. */
export function resolvePath(noteKey: string, path: string) {
	let decoded = path;
	try {
		decoded = decodeURIComponent(path);
	} catch {}
	const parts = decoded.startsWith("/") ? [] : noteKey.split("/").slice(0, -1);
	for (const part of decoded.split("/")) {
		if (part === "..") {
			if (!parts.length) return null;
			parts.pop();
		} else if (part && part !== ".") parts.push(part);
	}
	return parts.join("/") || null;
}
