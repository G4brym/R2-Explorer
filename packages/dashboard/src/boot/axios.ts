import axios from "axios";
const url = import.meta.env.DEV
	? import.meta.env.VUE_APP_SERVER_URL || "http://localhost:8787"
	: window.location.origin;
export const api = axios.create({ baseURL: `${url}/api` });
