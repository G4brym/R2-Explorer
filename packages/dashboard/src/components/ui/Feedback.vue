<script setup lang="ts">
import { ref, watch } from "vue";
import { notices, question } from "../../lib/feedback";
import Modal from "./Modal.vue";
import { Button } from "./button";
const answer = ref("");
watch(question, (q) => {
	answer.value = q?.options?.model ?? q?.prompt?.model ?? "";
});
</script>
<template>
<div class="notices" aria-live="polite"><div v-for="[id,n] of notices" :key="id" class="notice" :class="n.type"><span v-if="n.spinner" class="spinner"/><div>{{n.message}}<small v-if="n.caption">{{n.caption}}</small></div><button v-for="action in n.actions" :key="action.label" @click="action.handler">{{action.label}}</button><button aria-label="Dismiss" @click="notices.delete(id)">×</button></div></div>
<Modal v-if="question" :key="question.id" :model-value="true" title="Confirm action" @update:model-value="question?.finish()"><form class="card p-5 space-y-4" @submit.prevent="question?.finish(answer)"><h2>{{question.title}}</h2><p>{{question.message}}</p><input v-if="question.prompt" v-model="answer" autofocus aria-label="Destination folder"/><label v-for="item in question.options?.items" :key="item.value" class="flex gap-2"><input type="radio" v-model="answer" :value="item.value"/>{{item.label}}</label><footer class="actions"><Button type="button" variant="outline" @click="question?.finish()">Cancel</Button><Button type="submit">OK</Button></footer></form></Modal>
</template>
