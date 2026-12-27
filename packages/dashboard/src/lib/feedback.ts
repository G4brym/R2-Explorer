import { reactive, shallowRef } from "vue";
type Notice = {
	message: string;
	caption?: string;
	type?: string;
	timeout?: number;
	spinner?: boolean;
	actions?: { label: string; handler: () => void }[];
};
type Prompt = {
	title: string;
	message: string;
	prompt?: { model: string };
	options?: { model: string; items: { label: string; value: string }[] };
};
export const notices = reactive(new Map<number, Notice>());
export const question = shallowRef<
	(Prompt & { finish: (value?: string) => void }) | null
>(null);
let id = 0;
function notify(initial: Notice) {
	const key = ++id;
	let timer: number;
	function update(change: Partial<Notice>) {
		const entry = { ...initial, ...notices.get(key), ...change };
		notices.set(key, entry);
		window.clearTimeout(timer);
		const delay = entry.timeout ?? (entry.type === "ongoing" ? 0 : 3500);
		if (delay) timer = window.setTimeout(() => notices.delete(key), delay);
	}
	update(initial);
	return update;
}
function dialog(options: Prompt) {
	let ok: (val: string) => void = () => {};
	let dismiss: () => void = () => {};
	question.value = {
		...options,
		finish(value) {
			question.value = null;
			if (value !== undefined) ok(value);
			dismiss();
		},
	};
	return {
		onOk(callback: typeof ok) {
			ok = callback;
			return this;
		},
		onDismiss(callback: typeof dismiss) {
			dismiss = callback;
			return this;
		},
	};
}
export const feedback = { notify, dialog };
