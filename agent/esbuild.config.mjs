import esbuild from "esbuild";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dir = path.dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
const mode = process.argv[2];
const isTest = mode === "test";
const version = pkg.version;

const requireShim =
	"import { createRequire as __bookmarkerCreateRequire } from \"node:module\";\n" +
	"const require = __bookmarkerCreateRequire(import.meta.url);";
const banner = `// bookmarker-agent ${version}\n${requireShim}`;
const common = {
	bundle: true,
	platform: "node",
	format: "esm",
	target: "node20",
	minify: !isTest,
	sourcemap: false,
	logLevel: "info",
	banner: { js: banner },
};

if (isTest) {
	await esbuild.build({
		...common,
		entryPoints: [path.join(dir, "test/**/*.test.ts")],
		outdir: path.join(dir, "test-dist/test"),
		outbase: path.join(dir, "test"),
		minify: false,
	});
} else {
	await esbuild.build({
		...common,
		entryPoints: [path.join(dir, "src/mcp.ts")],
		outfile: path.join(dir, "dist/mcp.mjs"),
	});
	await esbuild.build({
		...common,
		entryPoints: [path.join(dir, "src/cli.ts")],
		outfile: path.join(dir, "dist/cli.mjs"),
		banner: { js: `#!/usr/bin/env node\n${banner}` },
	});
}
