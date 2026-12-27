<script setup lang="ts">
import {
	DialogContent,
	DialogOverlay,
	DialogPortal,
	DialogRoot,
	DialogTitle,
} from "reka-ui";
import { watch } from "vue";
const open = defineModel<boolean>();
defineProps<{ title?: string; side?: boolean }>();
const emit = defineEmits<{ hide: [] }>();
watch(open, (value) => {
	if (!value) emit("hide");
});
</script>
<template><DialogRoot v-model:open="open"><DialogPortal><DialogOverlay class="veil"/><DialogContent class="dialog" :class="{sheet:side}" :aria-describedby="undefined" @click="($event.target as Element).closest('[data-dismiss]') && (open=false)"><DialogTitle class="sr-only">{{title || 'R2-Explorer'}}</DialogTitle><slot/></DialogContent></DialogPortal></DialogRoot></template>
