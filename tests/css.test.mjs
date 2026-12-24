import { test } from "uvu";
import assert from "node:assert/strict";
import prettier from "prettier";
import standalone from "prettier/standalone";
import native from "prettier/parser-postcss";
import postcss from "postcss";
import plugin from "../src/index.mjs";
import { createProcessorPlugin } from "../scripts/processor-reference.mjs";

const source = ".a{width:1px;color:red}";
const sorted = ".a {\n  color: red;\n  width: 1px;\n}\n";
const options = { parser: "css", plugins: [plugin], grundyScssSorterCss: true };
const format = (text, extra = {}) => prettier.format(text, { ...options, ...extra });

test("CSS is opt-in and bypasses sorter configuration when disabled", async () => {
    const text = source + "\n/*# sourceMappingURL=missing.map */";
    const expected = await prettier.format(text, { parser: "css" });
    for (const extra of [{}, { grundyScssSorterCss: false }]) {
        const output = await prettier.format(text, {
            filepath: "example.module.css",
            plugins: [plugin],
            grundyScssSorterPreset: "missing",
            ...extra
        });
        assert.equal(output, expected);
    }
    await assert.rejects(format(".a {", { grundyScssSorterPreset: "missing" }), /Unknown SCSS sorter preset/);
    await assert.rejects(format(".a {"), /Unclosed block/);
});

test("Prettier selects CSS by file extension, explicit parser or standalone integration", async () => {
    assert.equal(await format(source), sorted);
    for (const filepath of ["example.css", "example.module.css"])
        assert.equal(await prettier.format(source, { filepath, plugins: [plugin], grundyScssSorterCss: true }), sorted);
    assert.equal(await standalone.format(source, { ...options, plugins: [native, plugin] }), sorted);
    const scss = "$size:1px; .a{width:$size; // keep\n color:red}";
    const original = await prettier.format(scss, { parser: "scss", plugins: [plugin] });
    assert.equal(await format(scss, { parser: "scss" }), original);
    assert.match(original, /color: red;\s+width: \$size; \/\/ keep/);
});

test("CSS preserves rule, directive and nested block order even with custom priorities", async () => {
    const text = `@charset "UTF-8";
@layer reset, theme;
@import "theme.css" layer(theme);
@namespace svg url(http://www.w3.org/2000/svg);
@layer reset { .z { width:1px; color:red; } }
.z {
    width:1px; color:red;
    &:hover {width:2px; color:blue}
    padding:0; display:block;
    @media (width > 1px) { width:3px; color:green }
    @supports (display:grid) { width:4px; color:purple }
    @container (width > 2px) { width:5px; color:olive }
    z-index:1; background:white;
}
@layer theme { .z {color:black} }
.a { width:6px; color:white }
@keyframes fade { 100% {width:0; color:red} 0% {opacity:0} 100% {opacity:1} }`;
    for (const safety of ["strict", "loose"]) {
        const config = {
            grundyScssSorterSafety: safety,
            grundyScssSorterGroupsOrder: ["decl", "rule", "@media", "@supports"],
            grundyScssSorterGroups: JSON.stringify({ rule: { type: "rule", order: "alphabetical" } })
        };
        const output = await format(text, config);
        assert.equal(await format(output, config), output);
        const root = postcss.parse(output);
        const names = block => block.nodes.map(n => n.selector ?? n.prop ?? "@" + n.name);
        assert.deepEqual(names(root), [
            "@charset",
            "@layer",
            "@import",
            "@namespace",
            "@layer",
            ".z",
            "@layer",
            ".a",
            "@keyframes"
        ]);
        assert.deepEqual(names(root.nodes[5]), [
            "color",
            "width",
            "&:hover",
            "display",
            "padding",
            "@media",
            "@supports",
            "@container",
            "background",
            "z-index"
        ]);
        for (const child of root.nodes[5].nodes.filter(n => n.nodes)) assert.deepEqual(names(child), ["color", "width"]);
        assert.deepEqual(names(root.last), ["100%", "0%", "100%"]);
        assert.deepEqual(names(root.last.first), ["color", "width"]);
    }
});

test("CSS respects strict conflicts, loose ordering, variables and presets", async () => {
    const text = ".a {margin-top:1px;margin:0;--Token:red;--token:blue;color:var(--Token);display:block;position:relative}";
    const strict = await format(text);
    assert.match(strict, /--Token: red;\s+--token: blue;\s+color: var\(--Token\);/);
    assert.match(strict, /margin-top: 1px;\s+margin: 0;/);
    assert.match(await format(text, { grundyScssSorterSafety: "loose" }), /margin: 0;\s+margin-top: 1px;/);
    const preset = await format(text, { grundyScssSorterPreset: "pepelsbey" });
    assert.ok(preset.indexOf("position:") < preset.indexOf("display:"));
    const custom = await format(source, {
        grundyScssSorterGroups: JSON.stringify({ size: { oneOf: ["width"] } }),
        grundyScssSorterGroupsOrder: ["size", "decl"]
    });
    assert.match(custom, /width: 1px;\s+color: red;/);
});

test("CSS keeps comments, ignored subtrees, descriptors and source-map behavior", async () => {
    const text = `/* prettier-ignore */
.ignored{width:1px;color:red}
@font-face {src:url(a.woff); font-family:Test; src:url(b.woff)}
@property --size {syntax:"<length>"; inherits:false; initial-value:0px}
.a {
    /* width */
    width: 1px; /* tail */
    color: red;
}`;
    const output = await format(text);
    assert.equal(await format(output), output);
    assert.ok(output.includes(".ignored{width:1px;color:red}"));
    assert.match(output, /color: red;\s+\/\* width \*\/\s+width: 1px; \/\* tail \*\//);
    const root = postcss.parse(output);
    assert.deepEqual(
        root.nodes[2].nodes.filter(n => n.prop === "src").map(n => n.value),
        ["url(a.woff)", "url(b.woff)"]
    );
    assert.deepEqual(
        root.nodes[3].nodes.map(n => n.prop),
        ["inherits", "initial-value", "syntax"]
    );
    const mapped = source + "\n/*# sourceMappingURL=missing.css.map */";
    assert.equal(await format(mapped), await format(mapped, { plugins: [createProcessorPlugin()] }));
});

test.run();
