import { build } from "esbuild";
import { mkdirSync, cpSync, copyFileSync } from "node:fs";
mkdirSync("dist", { recursive: true });
cpSync("node_modules/@electric-sql/pglite/dist", "dist/pg", {
  recursive: true,
  filter: (s) =>
    !s.endsWith(".map") && !s.endsWith(".gz") && !s.endsWith(".ts"),
});
for (const f of ["index.html", "style.css"]) copyFileSync(f, "dist/" + f);
copyFileSync(
  "node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2",
  "dist/inter.woff2",
);
await build({
  entryPoints: ["src/ui.tsx"],
  outfile: "dist/app.js",
  bundle: true,
  format: "esm",
  minify: true,
  external: ["@electric-sql/pglite"],
  define: { "process.env.NODE_ENV": '"production"' },
});
