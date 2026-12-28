import { config } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { beforeEach, vi } from "vitest";

// Mock boot/axios — prevents real HTTP and window.location access at import time
vi.mock("boot/axios", () => {
	const defaults = { headers: { common: {} } };
	return {
		api: {
			get: vi.fn(),
			post: vi.fn(),
			put: vi.fn(),
			delete: vi.fn(),
			defaults,
		},
	};
});

import UiAction from "components/ui/Action.vue";
import UiField from "components/ui/Field.vue";
import UiIcon from "components/ui/Icon.vue";
import UiModal from "components/ui/Modal.vue";
config.global.components = { UiAction, UiField, UiModal, UiIcon };
config.global.provide = { bus: { emit: vi.fn() } };
// Provide a mock $bus (EventBus) for components that use this.$bus
config.global.mocks = {
	$bus: {
		emit: vi.fn(),
		on: vi.fn(),
		off: vi.fn(),
	},
};

// Initialize Pinia immediately so top-level store imports work during collection
setActivePinia(createPinia());

// Reset Pinia before each test so stores start clean
beforeEach(() => {
	setActivePinia(createPinia());
});
