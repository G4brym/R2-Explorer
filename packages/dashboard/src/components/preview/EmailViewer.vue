<template>
  <div v-if="failed" role="alert">Cannot read this email.</div>
  <div v-else-if="!emailData" class="skeleton"/>
  <div v-else class="space-y-4 break-words">
    <h2>{{ emailData.subject }}</h2>
    <div class="muted">
      <div>From: {{ emailData.from?.name }} &lt;{{ emailData.from?.address }}&gt;</div>
      <div>To: {{ (emailData.to || []).map((to) => `${to.name} <${to.address}>`.trim()).join(", ") }}</div>
      <div v-if="emailData.date">{{ new Date(emailData.date).toLocaleString() }}</div>
    </div>
    <hr/>
    <p v-if="!emailData.html && !emailData.text">This email has no HTML or text content</p>
    <div v-if="emailData.html" class="whitespace-pre-wrap" v-text="emailData.htmlAsText"></div>
    <details v-if="emailData.text" :open="!emailData.html">
      <summary>Text</summary>
      <div class="mt-3 whitespace-pre-wrap" v-text="emailData.text"></div>
    </details>
    <template v-if="emailData.attachments?.length">
      <h3>This email has {{ emailData.attachments.length }} attachment(s):</h3>
      <div v-for="(attachment,index) of emailData.attachments" :key="index" class="muted">{{ attachment.filename }}</div>
    </template>
  </div>
</template>

<script lang="ts">
import { convert } from "html-to-text";
import PostalMime, { type Email } from "postal-mime";
import { defineComponent } from "vue";

export default defineComponent({
	props: { filedata: { type: String, required: true } },
	data: () => ({
		emailData: null as (Email & { htmlAsText?: string }) | null,
		failed: false,
	}),
	methods: {
		async parseEmail() {
			try {
				const parser = new PostalMime();
				const parsedEmail: Email & { htmlAsText?: string } = await parser.parse(
					this.filedata,
				);

				if (parsedEmail.html)
					parsedEmail.htmlAsText = convert(parsedEmail.html, {});
				this.emailData = parsedEmail;
			} catch (error) {
				console.error("Error parsing email data:", error);
				this.failed = true;
			}
		},
	},
	async mounted() {
		await this.parseEmail();
	},
});
</script>
