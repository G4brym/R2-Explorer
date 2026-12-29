import { apiHandler } from "src/appUtils";

export async function saveFile(bucket: string, key: string) {
	const { data } = await apiHandler.downloadFile(bucket, key, {
		downloadType: "objectUrl",
	});
	const url = URL.createObjectURL(new Blob([data]));
	const link = document.createElement("a");
	link.download = key.split("/").pop() ?? "download";
	link.href = url;
	document.body.appendChild(link);
	link.click();
	document.body.removeChild(link);
	URL.revokeObjectURL(url);
}
