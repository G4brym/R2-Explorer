import { ref } from "vue";
export const theme = ref("auto");
export function choose(value: string) {
	theme.value = value;
	try {
		localStorage.setItem("r2:theme", value);
	} catch {}
	apply();
}
function apply() {
	const dark =
		theme.value === "dark" ||
		(theme.value === "auto" &&
			window.matchMedia?.("(prefers-color-scheme: dark)").matches);
	document.body.classList.toggle("body--dark", !!dark);
	document.body.classList.toggle("body--light", !dark);
}
export function initTheme() {
	try {
		theme.value = localStorage.getItem("r2:theme") || "auto";
	} catch {}
	apply();
	window
		.matchMedia?.("(prefers-color-scheme: dark)")
		.addEventListener("change", apply);
}
