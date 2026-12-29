import { feedback, question } from "src/lib/feedback";
import { expect, it, vi } from "vitest";

it("shows overlapping dialogs one after the other", () => {
	const first = vi.fn();
	const second = vi.fn();
	feedback.dialog({ title: "1", message: "" }).onOk(first);
	feedback.dialog({ title: "2", message: "" }).onOk(second);
	expect(question.value?.title).toBe("1");
	question.value?.finish("a");
	expect(first).toHaveBeenCalledWith("a", false);
	expect(second).not.toHaveBeenCalled();
	expect(question.value?.title).toBe("2");
	question.value?.finish("b");
	expect(second).toHaveBeenCalledWith("b", false);
	expect(question.value).toBeNull();
});
