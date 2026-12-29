<script setup lang="ts">
import SetupScreen from "./components/main/SetupScreen.vue";
import Feedback from "./components/ui/Feedback.vue";
import { initTheme } from "./lib/theme";
import { useMainStore } from "./stores/main-store";
initTheme();
const main = useMainStore();
</script>
<template><SetupScreen v-if="main.setupProblem"/><RouterView v-else/><Feedback/></template>
