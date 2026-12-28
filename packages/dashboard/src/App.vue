<script setup lang="ts">
import Feedback from "./components/ui/Feedback.vue";
import { initTheme } from "./lib/theme";
initTheme();
</script>
<template><RouterView/><Feedback/></template>
