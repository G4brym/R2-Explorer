<script setup lang="ts">
defineOptions({ inheritAttrs: false });
const model = defineModel<string | number | null>();
defineProps<{
	label?: string;
	hint?: string;
	type?: string;
	rules?: unknown;
}>();
</script>
<template><label class="field" :class="$attrs.class"><span v-if="label">{{label}}</span><textarea v-if="type==='textarea'" v-model="model" v-bind="{...$attrs,class:undefined}"/><input v-else v-bind="{...$attrs,class:undefined}" :type="type||'text'" :aria-label="label" :required="!!rules" v-model="model"/><small v-if="hint">{{hint}}</small></label></template>
