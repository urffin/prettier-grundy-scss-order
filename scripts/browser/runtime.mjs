// Shared by the actual browser bundle and the independent Node.js reference.
// Only this test wrapper observes internals; published production code is unchanged.
export function createBrowserRuntime({ prettier, native, plugin, postcss, scss, resolveConfiguration, grundyPropSorter }) {
    function processorParser(parser, syntax) {
        return {
            ...plugin.parsers[parser],
            async parse(text, options) {
                const sorter = grundyPropSorter(await resolveConfiguration(options));
                const root = syntax.parse(text, { from: undefined });
                const result = await postcss([sorter]).process(root, { from: undefined, syntax });
                options.originalText = result.css;
                return native.parsers[parser].parse(result.css, options);
            }
        };
    }
    const processor = {
        ...plugin,
        parsers: { css: processorParser("css", postcss), scss: processorParser("scss", scss) }
    };
    async function probe(source, options, implementation) {
        const syntax = options.parser === "css" ? postcss : scss;
        const originalProcess = postcss.Processor.prototype.process;
        const originalParse = syntax.parse;
        const calls = { parses: 0, processes: 0 };
        postcss.Processor.prototype.process = function (...args) {
            calls.processes++;
            return originalProcess.apply(this, args);
        };
        syntax.parse = function (...args) {
            calls.parses++;
            return originalParse.apply(this, args);
        };
        try {
            const output = await prettier.format(source, { parser: "scss", ...options, plugins: [native, implementation] });
            return { output, calls };
        } catch (error) {
            return {
                error: Object.fromEntries(
                    ["name", "message", "reason", "line", "column", "endLine", "endColumn"]
                        .filter(key => error[key] !== undefined)
                        .map(key => [key, error[key]])
                ),
                calls
            };
        } finally {
            postcss.Processor.prototype.process = originalProcess;
            syntax.parse = originalParse;
        }
    }
    return {
        prettierVersion: prettier.version,
        async run(test) {
            const first = await probe(test.source, test.options, plugin);
            const reference = await probe(test.source, test.options, processor);
            const second = first.error ? null : await probe(first.output, test.options, plugin);
            return { id: test.id, first, reference, second };
        }
    };
}
