<script setup lang="ts">
import {
	Box,
	Check,
	Command,
	Monitor,
	Moon,
	PanelLeft,
	Sun,
} from "lucide-vue-next";
import {
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuPortal,
	DropdownMenuRoot,
	DropdownMenuTrigger,
} from "reka-ui";
import { useAuthStore } from "stores/auth-store";
import { useMainStore } from "stores/main-store";
import { choose, theme } from "../../lib/theme";
import BucketPicker from "./BucketPicker.vue";
defineOptions({ name: "TopBar" });
const mainStore = useMainStore();
defineEmits(["toggle", "commands"]);
</script>
<template>
  <button class="icon-btn" aria-label="Toggle sidebar" @click="$emit('toggle')"><PanelLeft/></button>
  <div class="brand"><span><Box/></span>R2-Explorer</div>
  <BucketPicker v-if="mainStore.buckets.length>1"/>
  <div class="grow"/>
  <button v-if="mainStore.auth?.type==='basic-auth'" @click="useAuthStore().LogOut($router)">Sign out</button>
  <RouterLink v-if="mainStore.canSignIn" :to="{name:'login'}">Sign in</RouterLink>
  <button class="commands" aria-label="Command palette" @click="$emit('commands')"><Command/><span>Commands</span><kbd>Ctrl K</kbd></button>
  <DropdownMenuRoot><DropdownMenuTrigger class="icon-btn" aria-label="Appearance"><component :is="theme==='light'?Sun:theme==='dark'?Moon:Monitor"/></DropdownMenuTrigger>
    <DropdownMenuPortal><DropdownMenuContent class="menu" align="end" :side-offset="6">
      <DropdownMenuItem v-for="(label,id) in {auto:'System',light:'Light',dark:'Dark'}" :key="id" @select="choose(id)">{{label}}<Check v-if="theme===id" class="ml-auto"/></DropdownMenuItem>
    </DropdownMenuContent></DropdownMenuPortal>
  </DropdownMenuRoot>
</template>
