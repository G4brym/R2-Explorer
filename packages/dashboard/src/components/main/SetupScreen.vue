<script setup lang="ts">
import { Box, LockKeyhole } from "lucide-vue-next";
import { useMainStore } from "stores/main-store";
import { computed } from "vue";
import { Button } from "../ui/button";
const main = useMainStore();
// Settings are between backticks
const parts = computed(() => main.setupProblem.split("`"));
function reload() {
	window.location.reload();
}
</script>
<template>
  <main class="min-h-dvh grid place-items-center bg-muted p-4">
    <article class="card auth-panel setup">
      <div class="brand"><span><Box/></span>R2-Explorer</div>
      <h1 class="flex items-center gap-2"><LockKeyhole/>Finish the setup</h1>
      <p><template v-for="(part,i) in parts" :key="i"><code v-if="i%2">{{part}}</code><template v-else>{{part}}</template></template></p>
      <p class="muted">Change <code>src/index.ts</code> or <code>wrangler.toml</code>, deploy again and reload this page.</p>
      <Button @click="reload">Reload</Button>
    </article>
  </main>
</template>
<style scoped>
.setup { width: min(520px, calc(100vw - 32px)); display: grid; gap: 16px; overflow-wrap: anywhere; }
.setup .brand { margin-bottom: 12px; }
.setup h1 { font-size: 22px; }
</style>
