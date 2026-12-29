import { reactive, shallowRef } from "vue";
type Notice = {
	message: string;
	caption?: string;
	type?: string;
	timeout?: number;
	spinner?: boolean;
	/** The notice closes when one is chosen. */
	actions?: { label: string; handler: () => void }[];
};
type Prompt = {
	title: string;
	message: string;
	prompt?: { model: string };
	options?: { model: string; items: { label: string; value: string }[] };
	/** Label of a checkbox, its value is the second argument of `onOk`. */
	checkbox?: string;
};
export const notices = reactive(new Map<number, Notice>());
export const question = shallowRef<
	| (Prompt & {
			id: number;
			finish: (value?: string, checked?: boolean) => void;
	  })
	| null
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
// Shown one at a time, in order
const pending: NonNullable<typeof question.value>[] = [];
function dialog(options: Prompt) {
	let ok: (val: string, checked: boolean) => void = () => {};
	let dismiss: () => void = () => {};
	const entry = {
		...options,
		id: ++id,
		finish(value?: string, checked = false) {
			if (pending[0] !== entry) return;
			pending.shift();
			question.value = pending[0] ?? null;
			if (value !== undefined) ok(value, checked);
			dismiss();
		},
	};
	pending.push(entry);
	question.value = pending[0];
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
