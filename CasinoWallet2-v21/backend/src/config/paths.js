import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
export const backendRoot = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "../..",
);
dotenv.config({
    path: path.join(backendRoot, ".env"),
    quiet: true,
});
export function fromBackend(value) {
    return path.resolve(backendRoot, value);
}
export const frontendRoot = path.resolve(backendRoot, "../frontend");
