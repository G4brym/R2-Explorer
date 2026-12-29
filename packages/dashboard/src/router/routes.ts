import MainLayout from "layouts/MainLayout.vue";
import HomePage from "pages/HomePage.vue";
import FilesFolderPage from "pages/files/FilesFolderPage.vue";
import type { RouteLocation, RouteRecordRaw } from "vue-router";

const routes: RouteRecordRaw[] = [
	{
		path: "/auth",
		component: () => import("layouts/AuthLayout.vue"),
		children: [
			{
				path: "login",
				name: "login",
				component: () => import("pages/auth/LoginPage.vue"),
			},
		],
	},
	{
		path: "/",
		component: MainLayout,
		children: [
			{
				path: "/",
				name: "home",
				component: HomePage,
			},
			{
				path: "/:bucket/files",
				name: "files-home",
				component: FilesFolderPage,
			},
			{
				path: "/:bucket/files/:folder",
				name: "files-folder",
				component: FilesFolderPage,
			},
			{
				path: "/:bucket/files/:folder/:file",
				name: "files-file",
				component: FilesFolderPage,
			},

			{
				path: "/:bucket/notes",
				name: "notes-home",
				component: () => import("pages/notes/NotesPage.vue"),
			},
			{
				path: "/:bucket/notes/:note",
				name: "notes-file",
				component: () => import("pages/notes/NotesPage.vue"),
			},
			{
				path: "/:bucket/photos",
				name: "photos-home",
				component: () => import("pages/photos/PhotosPage.vue"),
			},

			// backwards compatibility
			{
				path: "/storage/:bucket",
				redirect: (to: RouteLocation) => {
					return {
						name: "files-home",
						params: {
							bucket: to.params.bucket,
						},
					};
				},
			},
			{
				path: "/storage/:bucket/:folder",
				redirect: (to: RouteLocation) => {
					return {
						name: "files-folder",
						params: {
							bucket: to.params.bucket,
							folder: to.params.folder,
						},
					};
				},
			},
			{
				path: "/storage/:bucket/:folder/:file",
				redirect: (to: RouteLocation) => {
					return {
						name: "files-file",
						params: {
							bucket: to.params.bucket,
							folder: to.params.folder,
							file: to.params.file,
						},
					};
				},
			},
		],
	},

	// Always leave this as last one,
	// but you can also remove it
	{
		path: "/:catchAll(.*)*",
		component: () => import("pages/ErrorNotFound.vue"),
	},
];

export default routes;
