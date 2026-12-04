import { loadEnv } from "vite";

export function configuredSiteOrigin(mode = "production", envDir = process.cwd()) {
    return loadEnv(mode, envDir, "MAPPER_SITE_URL").MAPPER_SITE_URL;
}

export function siteOrigin(value) {
    if (!value) throw new Error("Set MAPPER_SITE_URL to the public frontend origin before building or checking the site.");
    const url = new URL(value);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password ||
        url.pathname !== "/" || url.search || url.hash || /[&<>"']/.test(url.host)) {
        throw new Error("MAPPER_SITE_URL must be an HTTP(S) origin with no credentials, path, query or fragment.");
    }
    return url.origin;
}
