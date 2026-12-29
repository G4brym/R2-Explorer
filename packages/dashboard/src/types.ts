import type { Emitter } from "mitt";

type Metadata = Record<string, unknown>;

/** A file or folder, as shown in the lists. */
export type Row = {
	key: string;
	name: string;
	hash: string;
	nameHash?: string;
	type: "file" | "folder";
	lastModified: string;
	timestamp: number;
	size: string;
	sizeRaw: number;
	icon: string;
	color: string;
	uploaded?: string;
	etag?: string;
	httpMetadata?: Metadata;
	customMetadata?: Metadata;
};

/** What the server answers about a file. */
export type StoredObject = {
	key: string;
	size: number;
	uploaded: string;
	etag?: string;
	httpMetadata?: Metadata;
	customMetadata?: Metadata;
};

export type Share = {
	shareId: string;
	shareUrl: string;
	key: string;
	expiresAt?: number;
	maxDownloads?: number;
	currentDownloads: number;
	createdBy: string;
	createdAt: number;
	isExpired: boolean;
	hasPassword: boolean;
	missing?: boolean;
};

export type Events = Record<string, unknown>;

declare module "vue" {
	interface ComponentCustomProperties {
		$bus: Emitter<Events>;
	}
}
