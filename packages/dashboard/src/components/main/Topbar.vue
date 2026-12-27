<template>
  <q-btn dense flat round icon="menu" @click="$emit('toggle')" />

  <q-toolbar-title  class="text-bold">
    <q-avatar>
      <img src="/logo-white.svg">
    </q-avatar>
    R2-Explorer
  </q-toolbar-title>

  <div v-if="mainStore.buckets.length > 1">
    <bucket-picker/>
  </div>
  <q-btn v-if="mainStore.canSignIn" flat label="Sign in" :to="{name:'login'}" />
  <q-btn round flat aria-label="Appearance" :icon="theme==='auto'?'brightness_auto':theme+'_mode'">
    <q-menu><q-list style="min-width:160px">
      <q-item v-for="(label,value) in {auto:'System',light:'Light',dark:'Dark'}" :key="value" clickable v-close-popup :active="theme===value" @click="choose(value)">
        <q-item-section>{{label}}</q-item-section><q-item-section side v-if="theme===value"><q-icon name="check" /></q-item-section>
      </q-item>
    </q-list></q-menu>
  </q-btn>
</template>

<script>
import BucketPicker from "components/main/BucketPicker.vue";
import { Dark } from "quasar";
import { useMainStore } from "stores/main-store";
import { defineComponent, ref } from "vue";

export default defineComponent({
	name: "TopBar",
	emits: ["toggle"],
	components: { BucketPicker },
	setup() {
		const mainStore = useMainStore();
		const theme = ref("auto");
		const choose = (value) => {
			theme.value = value;
			Dark.set(value === "auto" ? "auto" : value === "dark");
			try {
				localStorage.setItem("r2:theme", value);
			} catch {}
		};
		let stored;
		try {
			stored = localStorage.getItem("r2:theme");
		} catch {}
		choose(["dark", "light"].includes(stored) ? stored : "auto");
		return { mainStore, theme, choose };
	},
});
</script>
