<script setup lang="ts">
import type { RouteLocationRaw } from "vue-router";
import Icon from "./Icon.vue";
import { Button } from "./button";
const props = defineProps<{
	label?: string;
	icon?: string;
	disable?: boolean;
	loading?: boolean;
	round?: boolean;
	color?: string;
	size?: string;
	flat?: boolean;
	dense?: boolean;
	type?: "submit" | "button";
	to?: RouteLocationRaw;
}>();
</script>
<template><Button :type="type||'button'" :aria-label="($attrs['aria-label'] as string)||label||icon" :disabled="disable||loading" :size="round?'icon':'default'" :class="{'icon-action':round}" :variant="color==='red'?'destructive':round || ['Cancel','Close'].includes(label||'')?'ghost':'default'" @click="props.to && $router.push(props.to)"><span v-if="loading" class="spinner"/><Icon v-else-if="icon" :name="icon"/>{{label}}<slot/></Button></template>
